// A stage's sandbox: a virtual machine with no folder shared with this one. Commits go in as a git bundle,
// and a patch comes out.
import { policyCommands } from "./policy.mjs";
import { execIn, run, sbx } from "./sbx.mjs";

/** Where the checkout is in the sandbox. */
export const CHECKOUT = "/home/agent/src/project";

const NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/**
 * Creates the sandbox `name` and locks it. A sandbox that could not be locked completely is removed: it
 * must never be mistaken for a safe one.
 */
export async function createSandbox(name, { template, cpus = 6, memory = "10g" } = {}, runner = run) {
  if (!NAME.test(name)) throw new Error(`Not a sandbox name: ${name}`);
  const existing = JSON.parse(await sbx(["ls", "--json"], {}, runner));
  if (existing.some((sandbox) => sandbox.name === name)) throw new Error(`The sandbox ${name} already exists`);
  // `--static-mcp none`: by default the agent can add tool servers by itself, and they run outside.
  const args = ["create", "--name", name, "--cpus", String(cpus), "-m", memory, "--skills", "off",
    "--static-mcp", "none", "--no-progress"];
  if (template) args.push("-t", template, "--pull", "never");
  try {
    await sbx([...args, "claude"], { timeout: 600_000 }, runner);
    for (const command of policyCommands(name)) await sbx(command, {}, runner);
  } catch (error) {
    await removeSandbox(name, runner).catch(() => {});
    throw error;
  }
}

export async function removeSandbox(name, runner = run) {
  await sbx(["rm", "--force", name], {}, runner);
}

async function git(cwd, args, options, runner) {
  // A hook of the checkout must not run on this machine: a stage may have written what it calls.
  const { code, stdout, stderr } =
    await runner("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, ...options });
  if (code !== 0) throw new Error(`git ${args[0]} failed (${code}): ${stderr.trim()}`);
  return stdout;
}

async function script(name, text, options, runner) {
  const { code, stdout, stderr } = await execIn(name, `set -euo pipefail\n${text}`, options, runner);
  if (code !== 0) throw new Error(`A command failed in ${name} (${code}): ${stderr.trim()}`);
  return stdout;
}

/**
 * Puts the commit checked out in `checkout` in the sandbox, with its history, and resolves to its id.
 * Only commits go: untracked files, which can hold secrets, stay. `origin` becomes the project's URL, which
 * the xwiki plugin reads to know that its rules apply.
 */
export async function sendCommits(name, checkout, originUrl, runner = run) {
  const head = (await git(checkout, ["rev-parse", "HEAD"], {}, runner)).toString().trim();
  const bundle = await git(checkout, ["bundle", "create", "--quiet", "-", "HEAD"], {}, runner);
  await script(name, `
    bundle="$(mktemp)"
    cat > "$bundle"
    mkdir -p "$(dirname "$1")"
    git clone --quiet --no-checkout "$bundle" "$1"
    rm "$bundle"
    cd "$1"
    git remote set-url origin "$2"
    git checkout --quiet -B factory "$3"`,
  { input: bundle, args: [CHECKOUT, originUrl, head] }, runner);
  return head;
}

/**
 * The difference between the commit `base` and the files now in the sandbox, as a Buffer; empty when nothing
 * changed. It holds new files, except the ignored ones, and what the stage may have committed.
 */
export async function takePatch(name, base, runner = run) {
  const patch = await script(name, `
    cd "$1"
    export GIT_INDEX_FILE="$(mktemp -u)"
    git read-tree "$2"
    git add --all
    git diff --cached --binary --no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ "$2"
    rm -f "$GIT_INDEX_FILE"`,
  { args: [CHECKOUT, base] }, runner);
  checkPatch(patch);
  return patch;
}

/**
 * Refuses a patch that adds or changes a symbolic link or a submodule. A link can point at any file of this machine,
 * and whatever later reads the checkout here would follow it.
 */
export function checkPatch(patch) {
  const found = /^(?:new file mode|new mode|index \S+) (120000|160000)$/m.exec(patch.toString("latin1"));
  if (found) throw new Error(`The patch adds or changes a ${found[1] === "120000" ? "symbolic link" : "submodule"}`);
}

/** Applies a patch to the checkout of another sandbox, such as the one that runs the checks. */
export async function sendPatch(name, patch, runner = run) {
  checkPatch(patch);
  await script(name, 'cd "$1"\ngit apply --index --whitespace=nowarn -', { input: patch, args: [CHECKOUT] }, runner);
}

/** Applies a patch to a checkout on this machine. git itself refuses paths outside it or in `.git`. */
export async function applyPatch(checkout, patch, runner = run) {
  checkPatch(patch);
  await git(checkout, ["apply", "--index", "--whitespace=nowarn", "-"], { input: patch }, runner);
}
