// A stage's sandbox: a virtual machine with no folder shared with this one. Commits go in as a git bundle,
// and a patch comes out.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isFunctional, isScriptTest, isTest } from "./paths.mjs";
import { policyCommands } from "./policy.mjs";
import { execIn, pipe, run, sbx } from "./sbx.mjs";

/** Where the checkout is in the sandbox. */
export const CHECKOUT = "/home/agent/src/project";

const NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/**
 * Creates the sandbox `name` and locks it. A sandbox that could not be locked completely is removed: it
 * must never be mistaken for a safe one. Without `web`, it only reaches the Maven sites and Claude.
 */
export async function createSandbox(name, { template, cpus = 6, memory = "10g", web = true } = {}, runner = run) {
  if (!NAME.test(name)) throw new Error(`Not a sandbox name: ${name}`);
  const existing = JSON.parse(await sbx(["ls", "--json"], {}, runner));
  if (existing.some((sandbox) => sandbox.name === name)) throw new Error(`The sandbox ${name} already exists`);
  // `--static-mcp none`: by default the agent can add tool servers by itself, and they run outside.
  const args = ["create", "--name", name, "--cpus", String(cpus), "-m", memory, "--skills", "off",
    "--static-mcp", "none", "--no-progress"];
  if (template) args.push("-t", template, "--pull", "never");
  try {
    await sbx([...args, "claude"], { timeout: 600_000 }, runner);
    for (const command of policyCommands(name, { web })) await sbx(command, {}, runner);
  } catch (error) {
    await removeSandbox(name, runner).catch(() => {});
    throw error;
  }
}

export async function removeSandbox(name, runner = run) {
  await sbx(["rm", "--force", name], {}, runner);
}

/** Removes those whose name starts with `start`, and so ends what runs there. */
export async function removeSandboxes(start, runner = run) {
  const all = JSON.parse(await sbx(["ls", "--json"], {}, runner));
  await Promise.all(all.filter(({ name }) => name.startsWith(start)).map(({ name }) => removeSandbox(name, runner)));
}

/** A hook of the checkout must not run on this machine: a stage may have written what it calls. */
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

/** Runs git in a checkout of this machine and resolves to its output, a Buffer. */
export async function git(cwd, args, options, runner) {
  const { code, stdout, stderr } = await runner("git", [...NO_HOOKS, ...args], { cwd, ...options });
  if (code !== 0) throw new Error(`git ${args[0]} failed (${code}): ${stderr.trim()}`);
  return stdout;
}

async function script(name, text, options, runner) {
  const { code, stdout, stderr } = await execIn(name, `set -euo pipefail\n${text}`, options, runner);
  if (code !== 0) throw new Error(`A command failed in ${name} (${code}): ${stderr.trim()}`);
  return stdout;
}

/** Puts the history of `checkout` in the sandbox when its template does not have it: it can be hundreds of MB. */
async function sendHistory(name, checkout, runner, send) {
  const there = await script(name, 'if [ -d "$HOME/history" ]; then echo yes; fi', {}, runner);
  if (there.length > 0) return;
  await send(["git", "-C", checkout, ...NO_HOOKS, "bundle", "create", "--quiet", "-", "HEAD", "--tags"],
    ["sbx", "exec", "-i", name, "bash", "-c", `set -euo pipefail
      cat > "$HOME/bundle"
      git clone --quiet --bare "$HOME/bundle" "$HOME/history"
      rm "$HOME/bundle"`]);
}

/** The commits and tags of `checkout` that the history in the sandbox `name` lacks, as a bundle. */
async function missingCommits(name, checkout, runner) {
  const there = (await script(name, `
    export GIT_DIR="$HOME/history"
    git rev-parse HEAD
    git for-each-ref --format='%(objectname)'`, {}, runner)).toString().trim();
  // A tag can have been moved or removed since.
  const known = (await git(checkout, ["cat-file", "--batch-check"], { input: there }, runner)).toString()
    .split("\n").filter((line) => line && !line.endsWith(" missing")).map((line) => `^${line.split(" ")[0]}`);
  const input = `${known.join("\n")}\n`;
  const more = await git(checkout, ["rev-list", "-n", "1", "HEAD", "--tags", "--stdin"], { input }, runner);
  // git makes no bundle of nothing.
  return more.length === 0 ? more
    : git(checkout, ["bundle", "create", "--quiet", "-", "HEAD", "--tags", "--stdin"], { input }, runner);
}

/**
 * Puts the commit checked out in `checkout` in the sandbox, with its history and the tags of the releases, and
 * resolves to its id.
 * Only commits go: untracked files, which can hold secrets, stay. `origin` becomes the project's URL, which
 * the xwiki plugin reads to know that its rules apply.
 */
export async function sendCommits(name, checkout, originUrl, runner = run, send = pipe) {
  const head = (await git(checkout, ["rev-parse", "HEAD"], {}, runner)).toString().trim();
  await sendHistory(name, checkout, runner, send);
  const bundle = await missingCommits(name, checkout, runner);
  await script(name, `
    bundle="$(mktemp)"
    cat > "$bundle"
    mkdir -p "$(dirname "$1")"
    git clone --quiet --no-checkout "$HOME/history" "$1"
    cd "$1"
    if [ -s "$bundle" ]; then
      git bundle unbundle "$bundle" | while read -r id ref; do
        case "$ref" in refs/tags/*) git update-ref "$ref" "$id" ;; esac
      done
    fi
    rm "$bundle"
    git remote set-url origin "$2"
    git checkout --quiet -B factory "$3"`,
  { input: bundle, args: [CHECKOUT, originUrl, head] }, runner);
  return head;
}

/**
 * The difference between the commit `base` and the files now in the sandbox, as a Buffer; empty when nothing
 * changed. It holds new files, except the ignored ones, and what the stage may have committed. `checkout` is
 * a checkout on this machine that has `base`: the patch is checked against it. Resolves to `{ patch, changes }`.
 */
export async function takePatch(name, base, checkout, runner = run) {
  const patch = await script(name, `
    cd "$1"
    export GIT_INDEX_FILE="$(mktemp -u)"
    git read-tree "$2"
    git add --all
    git -c core.quotePath=false diff --cached --binary --no-ext-diff --no-textconv --no-color \\
      --src-prefix=a/ --dst-prefix=b/ "$2"
    rm -f "$GIT_INDEX_FILE"`,
  { args: [CHECKOUT, base] }, runner);
  return { patch, changes: await readChanges(checkout, base, patch, runner) };
}

/** The methods of a Java class, each with what is right above it, as the code style of XWiki lays them out. */
function methodsIn(lines) {
  return lines.flatMap((line, open) => {
    if (line !== "    {") return [];
    const above = lines.slice(0, open).findLastIndex((one) => one.trim() === "" || /^ {0,4}[{}]$/.test(one));
    return [lines.slice(above + 1, lines.indexOf("    }", open) + 1).join("\n")];
  });
}
/**
 * What is new in a class and also counts for its older members: what runs around them, a constructor, an override, or
 * an annotation of the class.
 */
const FOR_THE_CLASS = new RegExp([/@(?:(?:Before|After)(?:Each|All|Class)?|(?:Class)?Rule|Override)\b/,
  /(?:(?:public|protected|private) )?[A-Z]\w*\(/, /static(?: \{)?$/]
  .map(({ source }) => `^\\+ {4}${source}`).concat("^\\+@").join("|"));

/**
 * Whether a diff with the whole file only adds to it: nothing is removed, each older method is there as it was, and no
 * new member runs around them. Not seen: a new field whose value comes from a call.
 */
function onlyAdds(lines) {
  const without = (sign) => lines.filter((line) => line[0] && line[0] !== sign).map((line) => line.slice(1));
  const [before, after] = [methodsIn(without("+")), methodsIn(without("-"))];
  return !lines.some((line) => line.startsWith("-") || FOR_THE_CLASS.test(line)) && before.length > 0
    && before.every((method) => after.includes(method));
}

/** The start of a JavaScript test, or of a group of them. One that runs alone would stop the older ones. */
const SCRIPT_TEST = /^( *)(?:describe|it|test)(?:\.each)?\(/;
/** What counts for a whole JavaScript test file, wherever it is written. */
const FOR_THE_FILE = new RegExp([/\b(?:describe|it|test)\.(?:\w+\.)*only\b/, /\b(?:fit|fdescribe)\(/,
  /\b(?:vi|jest)\.(?:mock|doMock|hoisted|useFakeTimers|setSystemTime|stubGlobal|stubEnv)\(/]
  .map(({ source }) => source).join("|"));

const COMMENT = /^\s*(\/\/|\/\*\*|\*)/;
/** What can keep the older checks under it from running, or from failing the test. */
const CAN_SKIP = /\b(?:return|break|continue|throw|if|while|for|try|else|switch)\b/;
/** What ends a statement, or opens a block of code. An object that opens does not count: a line in it is a value. */
const STATEMENT_ENDS = /[;}]$|^\s*\{$|(?:\)|=>|->|\bfunction)\s*\{$/;
/** Opens a function, or a method of a Java class. */
const OPENS_FUNCTION = /(?:=>|->)\s*\{$|\bfunction\b.*\{$|^ {4}\{$/;
const ONLY_CLOSES = /^[\s)\]}]+[;,]?$/;
const AROUND_TESTS = /\b(?:before|after)(?:Each|All)\(/;
const TEXTS = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g;
const count = (line, pattern) => (line.match(pattern) ?? []).length;

/**
 * Whether the lines `run`, added together between the older lines `before` and `next`, are whole statements that hold
 * nothing of the older code: what they open, they close.
 */
function addsStatements(run, before, next) {
  if (!STATEMENT_ENDS.test(before ?? ";") || (next && !STATEMENT_ENDS.test(run.at(-1)))) return false;
  const opened = [];
  let closesOlder = 0;
  for (const line of run) {
    if (FOR_THE_CLASS.test(`+${line}`) || FOR_THE_FILE.test(line) || AROUND_TESTS.test(line)) return false;
    const code = line.replace(TEXTS, "");
    if (/\/\*/.test(code) || (CAN_SKIP.test(code) && !opened.includes(true))) return false;
    for (const [sign] of code.matchAll(/[(){}[\]]/g)) {
      if ("({[".includes(sign)) opened.push(sign === "{" && OPENS_FUNCTION.test(code));
      else if (opened.length > 0) opened.pop();
      else closesOlder += 1;
    }
  }
  // git can show a new test as the end of the older one, then the new one without its end.
  return opened.length === closesOlder && (closesOlder === 0 || ONLY_CLOSES.test(next ?? ""));
}

/**
 * Whether a diff with the whole file only adds statements, also in older tests: each older line of code is there and
 * runs as before, but for what is set up above it. A line that is added in the middle of a statement changes it, such
 * as one more value in what a check expects.
 */
function onlyAddsStatements(lines) {
  const codeOf = (line) => line.slice(1).trimEnd();
  const isCode = (line) => codeOf(line) !== "" && !COMMENT.test(codeOf(line));
  if (lines.some((line) => line.startsWith("-")
    && (/\/\*|\*\//.test(line) || (isCode(line) && !/^-import .*;$/.test(line))))) return false;
  let before;
  let run = [];
  // A comment that is added holds nothing of the older code either.
  let comments = 0;
  let inText = false;
  let inImport = false;
  const endsWell = (next) => comments === 0 && (run.length === 0 || addsStatements(run, before, next));
  for (const line of lines.filter((one) => /^[ +]/.test(one))) {
    const code = codeOf(line);
    const isNew = line.startsWith("+");
    if (isNew) comments += count(code, /\/\*/g) - count(code, /\*\//g);
    else if (comments !== 0) return false;
    if (!isCode(line)) continue;
    if (/^import\b/.test(code)) inImport = true;
    if (isNew && !inImport) {
      if (inText) return false;
      run.push(code);
    } else if (!isNew) {
      if (!endsWell(code)) return false;
      run = [];
      before = inImport && !code.endsWith(";") ? undefined : code;
    }
    if (inImport && code.endsWith(";")) inImport = false;
    if (count(code, /`|"""/g) % 2 > 0) inText = !inText;
  }
  return endsWell();
}

/** The start of a function that the tests of a file share. */
const SHARED_FUNCTION = /^(?:async )?function (\w+)(?:\(|[(<][^;]*\{)$/;
/** The start of a TypeScript type, which is gone when the tests run. */
const TYPE = /^(?:export )?(?:type \w+ = |interface \w+ )\{$/;
const MEMBER = /^ +\w+\??: [^{};]+;$/;

/**
 * Whether a diff with the whole file only adds JavaScript tests, imports, comments, types, members of one, and
 * functions whose name is new in the file. Anything else that is new, such as a `beforeEach` in an older group, or a
 * mock, which counts for the whole file wherever it is, can change an older test. Not seen: an import or a new group
 * that changes a global object by itself.
 */
function onlyAddsScriptTests(lines) {
  if (lines.some((line) => line.startsWith("-"))) return false;
  const kept = (all) => all.map((line) => line.slice(1)).filter((line) => line.trim() !== "");
  const before = kept(lines.filter((line) => line.startsWith(" ")));
  const after = kept(lines.filter((line) => /^[ +]/.test(line)));
  let old = 0;
  for (let i = 0; i < after.length; i++) {
    if (after[i] === before[old]) {
      old++;
      continue;
    }
    if (/^import .* from .*;$|^ *\/\//.test(after[i])) continue;
    if (MEMBER.test(after[i]) && TYPE.test(after.slice(0, i).findLast((line) => !line.startsWith(" ")))) continue;
    const [, shared] = SHARED_FUNCTION.exec(after[i]) ?? [];
    if (shared && before.some((line) => line.split(/\W+/).includes(shared))) return false;
    const block = shared || TYPE.test(after[i]);
    const [, indent] = SCRIPT_TEST.exec(after[i]) ?? [];
    if (!block && indent === undefined) return false;
    const ends = (line) => block ? /^\};?$/.test(line)
      : line.startsWith(indent) && line[indent.length] !== " " && line.endsWith(");");
    const end = after.findIndex((line, j) => j >= i && ends(line));
    if (end < 0 || after.slice(i, end + 1).some((line) => FOR_THE_FILE.test(line))) return false;
    i = end;
  }
  return old === before.length;
}

/**
 * What a patch does to the tree `base` of `checkout`: `{ status, path, id, added, removed }` per file, a renamed one
 * being deleted and added, `id` its new content's and the last two its lines. A stage controls the patch's text, and
 * git accepts many ways to write one, so the answer comes from git, in a temporary index: no file is written.
 *
 * Refuses a patch that adds, changes or removes a symbolic link or a submodule. A link can point at any file of this
 * machine, and whatever later reads the checkout here would follow it.
 * `grows` tells that a Java test class, a page object or a file of JavaScript tests only got more methods or tests: no
 * older one changed. `adds` tells that a file of tests got more statements, in older ones too, and
 * that every older check is there and runs.
 */
export async function readChanges(checkout, base, patch, runner = run) {
  if (patch.length === 0) return [];
  const folder = await mkdtemp(join(tmpdir(), "factory-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(folder, "index") };
    await git(checkout, ["read-tree", base], { env }, runner);
    await git(checkout, ["apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patch }, runner);
    const diff = async (...format) =>
      (await git(checkout, ["diff-index", "--cached", "--no-renames", ...format, base], { env }, runner)).toString();
    const raw = await diff("--raw", "-z");
    const files = [...raw.matchAll(/:(\d+) (\d+) \w+ (\w+) (\w)\0([^\0]+)\0/gy)]
      .map(([, before, after, id, status, path]) => ({ modes: [before, after], id, status, path }));
    const texts = (await diff("--patch", "--unified=0", "--no-ext-diff", "--no-textconv", "--no-color"))
      .split(/^diff --git /m).slice(1);
    // Every file must have been read: one left out would escape the checks.
    if (files.length === 0 || files.length * 2 !== raw.split("\0").length - 1 || texts.length !== files.length) {
      throw new Error("The files of the patch could not be read");
    }
    const added = async ({ path, status }) => {
      const java = path.endsWith(".java") && (isTest(path) || isFunctional(path));
      const grows = java ? onlyAdds : isScriptTest(path) && onlyAddsScriptTests;
      if (status !== "M" || !grows) return {};
      const whole = await git(checkout, ["diff-index", "--cached", "--no-renames", "--patch", "--unified=1000000",
        "--no-ext-diff", "--no-textconv", "--no-color", base, "--", `:(top,literal)${path}`], { env }, runner);
      const lines = whole.toString().split(/^@@ .*\n/m).slice(1).join("").split("\n");
      return { ...grows(lines) && { grows: true }, ...isTest(path) && onlyAddsStatements(lines) && { adds: true } };
    };
    const more = await Promise.all(files.map(added));
    return files.map(({ modes, id, status, path }, i) => {
      if (modes.includes("120000")) throw new Error("The patch touches a symbolic link");
      if (modes.includes("160000")) throw new Error("The patch touches a submodule");
      const hunks = texts[i].slice(texts[i].search(/^@@ /m) >>> 0).split("\n");
      const lines = (sign) => hunks.filter((line) => line.startsWith(sign)).map((line) => line.slice(1));
      return { status, path, id, added: lines("+"), removed: lines("-"), ...more[i] };
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Applies a patch from takePatch() to the checkout of another sandbox, such as the one that runs the checks. */
export async function sendPatch(name, patch, runner = run) {
  await script(name, 'cd "$1"\ngit apply --index --whitespace=nowarn -', { input: patch, args: [CHECKOUT] }, runner);
}

/** Applies a patch to a checkout on this machine. git itself refuses paths outside it or in `.git`. */
export async function applyPatch(checkout, patch, runner = run) {
  const base = (await git(checkout, ["write-tree"], {}, runner)).toString().trim();
  await readChanges(checkout, base, patch, runner);
  await git(checkout, ["apply", "--index", "--whitespace=nowarn", "-"], { input: patch }, runner);
}

/** The images to use on a machine whose processor is `arch`: some are only for one kind of processor. */
export const imagesFor = (images, arch = process.arch) =>
  images.map((image) => typeof image === "string" ? image : image[arch]).filter(Boolean);

/**
 * Loads Docker images of this machine in the sandbox, which cannot download any. One that is missing here is
 * downloaded first.
 */
export async function sendImages(name, all, runner = run) {
  const images = imagesFor(all);
  for (const image of images) {
    const { code } = await runner("docker", ["image", "inspect", image], {});
    if (code === 0) continue;
    const pull = await runner("docker", ["pull", "--quiet", image], { timeout: 900_000 });
    if (pull.code !== 0) throw new Error(`docker could not download ${image}: ${pull.stderr.trim()}`);
  }
  await pipe(["docker", "save", ...images], ["sbx", "exec", "-i", name, "docker", "load"]);
}
