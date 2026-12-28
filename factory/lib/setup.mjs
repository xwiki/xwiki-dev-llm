// What the factory needs on a machine, and how to get what is missing. It only looks: it changes nothing.
import { statfs } from "node:fs/promises";
import { homedir, totalmem } from "node:os";
import { globalAllows, wrongSettings } from "./policy.mjs";
import { run, sbx } from "./sbx.mjs";
import { hasTemplate, templateName } from "./template.mjs";
import { oneLine } from "./terminal.mjs";

const INSTALL = "https://docs.docker.com/ai/sandboxes/install/";
/** The version of `gh` that can add pictures to a pull request. */
const GH = [2, 99];
/** What two sandboxes of a stage take, with what the machine needs beside them. */
const MEMORY_GB = 24;
/** The disk space that a stage which builds or tests needs to start: with a large repository, it takes ten or more. */
export const DISK_GB = 15;

/** How many gigabytes are free where the sandboxes are. */
export async function freeGigabytes() {
  const { bavail, bsize } = await statfs(homedir());
  return Math.floor(bavail * bsize / 1024 ** 3);
}

/** Runs a program and resolves to its output, or to undefined when it is missing or fails. */
async function ask(runner, program, args) {
  try {
    const { code, stdout } = await runner(program, args, { timeout: 60_000 });
    return code === 0 ? stdout.toString() : undefined;
  } catch {
    return undefined;
  }
}

const askSbx = (runner, args) => sbx(args, { timeout: 60_000 }, runner).catch(() => undefined);
/** The same, read by `parse`; undefined too for an output of another form than the one expected. */
const read = (runner, args, parse) =>
  sbx([...args, "--json"], { timeout: 60_000 }, runner).then((output) => parse(JSON.parse(output)))
    .catch(() => undefined);

/** What is wrong with `sbx` itself, by its own word. */
async function sandboxes(runner) {
  const name = "Docker Sandboxes";
  if (!await askSbx(runner, ["version"])) {
    return [{ name, ok: false, detail: "`sbx` is missing", todo: [`Install it: ${INSTALL}`, "sbx login"] }];
  }
  let failed;
  try {
    // It exits with an error when one of its checks fails.
    const { stdout } = await runner("sbx", ["--no-input", "diagnose", "--json"], { timeout: 60_000 });
    failed = JSON.parse(stdout).checks.filter(({ status }) => status === "fail" || status === "error");
  } catch {
    return [{ name, ok: false, detail: "`sbx diagnose` gives no report", todo: ["sbx login", "sbx diagnose"] }];
  }
  if (failed.length === 0) return [{ name, ok: true }];
  return failed.map(({ name: what, message, hint }) => ({ name: `${name}: ${what}`, ok: false,
    detail: oneLine(message), todo: hint ? [oneLine(hint, 300)] : ["sbx diagnose"] }));
}

/** What `sbx` lets through, on this machine, that would be open to a session too. */
async function closed(runner) {
  const wrong = await read(runner, ["settings", "ls"], wrongSettings);
  const open = await read(runner, ["policy", "ls"], globalAllows);
  return [
    { name: "Settings of the sandboxes", ok: wrong?.length === 0,
      detail: wrong ? `open today: ${wrong.map(({ key }) => key).join(", ")}` : "they could not be read",
      todo: wrong ? [...wrong.map(({ key, wanted }) => `sbx settings set ${key} ${wanted}`), "sbx daemon restart"]
        : ["See why: sbx settings ls"] },
    { name: "Network closed by default", ok: open?.length === 0,
      detail: open ? `every sandbox can reach ${open.slice(0, 5).join(", ")}` : "its rules could not be read",
      todo: !open ? ["See why: sbx policy ls", "When it has no rule yet: sbx policy init deny-all"]
        : ["Look at your rules, as other sandboxes may need them: sbx policy ls --wide",
          "Remove each one that is not needed: sbx policy rm network --id <RULE_ID>"] },
  ];
}

/** Whether Claude is logged in, for the sandboxes. Only the name of the secret is read. */
async function claude(runner) {
  const names = await askSbx(runner, ["secret", "ls", "--quiet"]);
  return { name: "Claude's login for the sandboxes", ok: Boolean(names?.split("\n").some((one) =>
    one.trim().toLowerCase().includes("anthropic"))),
  detail: "no sandbox can use Claude yet",
  todo: ["sbx run --name claude-login claude, then type /login in it and open the link in your browser. "
    + "The real token stays on this machine.", "sbx rm claude-login"] };
}

/** The session that looks for an issue that says the same is the only one on this machine: it has no tool. */
async function localClaude(runner) {
  return { name: "Claude on this machine", optional: true,
    ok: await ask(runner, "claude", ["auth", "status"]) !== undefined,
    detail: "`claude` is missing or not logged in, and the factory needs it to look for an issue that says the same "
      + "before you create one", todo: ["claude auth login"] };
}

async function github(runner) {
  const version = /gh version (\d+)\.(\d+)/.exec(await ask(runner, "gh", ["--version"]) ?? "")?.slice(1).map(Number);
  const recent = version && (version[0] > GH[0] || (version[0] === GH[0] && version[1] >= GH[1]));
  const found = Boolean(version) && await ask(runner, "gh", ["auth", "status"]) !== undefined;
  return [
    { name: "GitHub's command line", ok: found, detail: version ? "`gh` is not logged in" : "`gh` is missing",
      todo: [...version ? [] : ["Install it: https://cli.github.com/"], "gh auth login"] },
    ...version && !recent ? [{ name: "Screenshots on a pull request", ok: false, optional: true,
      detail: `\`gh\` is ${version.join(".")}, and they need ${GH.join(".")} or later`, todo: ["Update `gh`"] }] : [],
  ];
}

/**
 * What the factory needs, each as `{ name, ok, optional, detail, todo }`: `detail` says what is missing, `todo` how to
 * get it, and the factory works without what is `optional`.
 */
export async function checkSetup({ runner = run, env = process.env, memory = totalmem(), free = freeGigabytes } = {}) {
  const boxes = await sandboxes(runner);
  // Nothing can be asked to one that does not work: the rest of the list comes once it does.
  const works = boxes.every(({ ok }) => ok);
  const [open, login, local, git, docker] = await Promise.all([works ? closed(runner) : [],
    works ? claude(runner).then((one) => [one]) : [], localClaude(runner), github(runner),
    ask(runner, "docker", ["info", "--format", "{{.ServerVersion}}"])]);
  const template = await templateName();
  const saved = works && await hasTemplate(template, runner).catch(() => undefined);
  const gigabytes = Math.round(memory / 1024 ** 3);
  const disk = await free();
  return [
    ...boxes, ...open, ...login, local, ...git,
    { name: "Docker", ok: docker !== undefined, detail: "it does not answer, and the functional tests take their "
      + "images from it", todo: ["Start Docker, or install it: https://docs.docker.com/get-docker/"] },
    { name: "Memory", ok: gigabytes >= MEMORY_GB, optional: true,
      detail: `this machine has ${gigabytes} GB, and two sandboxes can take 20 GB`,
      todo: ["Give the factory one issue at a time, and close what you do not need"] },
    { name: "Disk", ok: disk >= DISK_GB, optional: true,
      detail: `${disk} GB are free, and the factory waits for ${DISK_GB} before it builds or tests`,
      todo: ["Free some space"] },
    { name: "Writing to JIRA", ok: Boolean(env.JIRA_API_TOKEN), optional: true,
      detail: "without a token, the factory tells you what to correct instead of doing it",
      todo: ["Create a token in your JIRA profile, and set JIRA_API_TOKEN where you start the factory"] },
    { name: "Writing to OpenProject", ok: Boolean(env.OPENPROJECT_API_TOKEN), optional: true,
      detail: "the same, for the few extensions whose issues are on op.xwiki.org",
      todo: ["Create a token in your account there, and set OPENPROJECT_API_TOKEN where you start the factory"] },
    ...works ? [{ name: "Template of the sandboxes", ok: Boolean(saved),
      detail: saved === undefined ? "`sbx template ls` does not answer" : `${template} is not built yet`,
      todo: ["node factory/factory.mjs template", `node factory/factory.mjs check --template ${template}`] }] : [],
  ];
}

/** A line for each of `needs`, `{ name, ok, optional, detail, todo }`, with what to do when it is not `ok`. */
export const describeNeeds = (needs) => needs.flatMap(({ name, ok, optional, detail, todo }) => ok ? [`✓ ${name}`]
  : [`${optional ? "–" : "✕"} ${name}: ${detail}${optional ? " (optional)" : ""}`,
    ...todo.map((one) => `    ${one}`)]);

/** The lines to print for `needs`, from checkSetup(). */
export function describeSetup(needs) {
  const missing = needs.filter(({ ok, optional }) => !ok && !optional).length;
  return [...describeNeeds(needs), "", missing === 0 ? "The factory can start: node factory/factory.mjs"
    : `${missing} to do, from the top. Then run this again.`];
}
