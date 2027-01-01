// A stage's Claude session, run headless in its sandbox with the xwiki plugin.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { describeSession, watcher } from "./live.mjs";
import { boxLogin, isLoginRefused } from "./own-login.mjs";
import { execIn, run } from "./sbx.mjs";
import { CHECKOUT } from "./sandbox.mjs";

/** What the session of a stage can use, when nothing it writes is kept, and when its patch is. */
export const READ_TOOLS = ["Bash", "Read", "Skill", "WebSearch"];
export const WRITE_TOOLS = [...READ_TOOLS, "Edit", "Write"];

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));

/** `timeout`'s exit code when it had to stop the command. */
const TIMED_OUT = 124;

/** Copies the plugin of this checkout into the sandbox, or the one in `folder` as `to`. */
export async function sendPlugin(name, runner = run, { folder = join(REPOSITORY, "xwiki"), to = "xwiki" } = {}) {
  const env = { COPYFILE_DISABLE: "1" };
  const tar = await runner("tar", ["cf", "-", "-C", folder, "."], { env });
  if (tar.code !== 0) throw new Error(`The plugin could not be packed: ${tar.stderr}`);
  const { code, stderr } = await execIn(name, 'mkdir -p "$HOME/$1" && tar xf - -C "$HOME/$1"',
    { args: [to], input: tar.stdout }, runner);
  if (code !== 0) throw new Error(`The plugin could not be unpacked in ${name}: ${stderr}`);
}

/** The plugin of the security team, which only its members can install. */
export const SECURITY = "xwiki-security";

/** The folder of the security plugin that the operator installed; undefined when there is none. */
export async function securityPlugin(runner = run) {
  const { code, stdout } = await runner("claude", ["plugin", "list", "--json"], { timeout: 60_000 });
  if (code !== 0) return undefined;
  const own = JSON.parse(stdout.toString()).filter(({ id, enabled }) => enabled && id.startsWith(`${SECURITY}@`));
  // It can be there for a project too, in an older version.
  return own.sort((one, other) => other.version.localeCompare(one.version, "en", { numeric: true }))[0]?.installPath;
}

/** What the session `id` said and did, as an archive: it can then go on in another sandbox. Never unpacked here. */
export async function saveSession(name, id, runner = run) {
  const { code, stdout, stderr } = await execIn(name, `
    set -euo pipefail
    cd "$HOME/.claude/projects"
    find . -name "$1*" -prune -print0 | tar cf - --null --files-from=-`, { args: [id] }, runner);
  if (code !== 0) throw new Error(`The session could not be saved: ${stderr.trim()}`);
  return stdout;
}

/** Puts a session from saveSession() in the sandbox. */
export async function restoreSession(name, archive, runner = run) {
  const { code, stderr } = await execIn(name, `
    set -euo pipefail
    mkdir -p "$HOME/.claude/projects"
    tar xf - -C "$HOME/.claude/projects"`, { input: archive }, runner);
  if (code !== 0) throw new Error(`The session could not be restored: ${stderr.trim()}`);
}

/** What the session of a stage is also asked, as it alone knows it, and it often says nothing about it. */
const WORKED_AROUND = { type: "array", maxItems: 3, items: { type: "string", maxLength: 300 },
  description: "What did not work as you were told or expected, and what you did instead, one short sentence each: a "
    + "tool, a file or a skill that is missing or fails, an instruction that is wrong or unclear, a check you could "
    + "not make. It is read to improve the factory. Empty when there was nothing." };

/** The form of an answer, `schema`, with `workedAround` added. */
export const withWorkedAround = (schema) => ({ ...schema,
  properties: { ...schema.properties, workedAround: WORKED_AROUND },
  required: [...schema.required ?? [], "workedAround"] });

/**
 * Reads what a session ended with, from its event log. The session's own words are data: only `status` and the
 * costs come from Claude Code itself. A capped session exits with code 0, so the exit code is not enough.
 * `workedAround` is apart from the `answer`: it is not for the operator. The `detail` of a failure is Claude Code's
 * when it `isError`, and the session's own words otherwise. `tokens` is the length of the session, which Claude reads
 * again at each turn.
 */
export function readSession(log, code) {
  let result;
  let id;
  let tokens;
  for (const line of log.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line);
      if (event.type === "result") result = event;
      // One that is stopped has no result, and can go on all the same.
      id = event.session_id ?? id;
      const { usage } = event.message ?? {};
      if (event.type === "assistant" && usage) {
        tokens = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
          + (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0);
      }
    } catch {
      // A line cut by a stopped session.
    }
  }
  const { workedAround = [], ...answer } = result?.structured_output ?? {};
  const session = { id, tokens, costUsd: result?.total_cost_usd,
    answer: result?.structured_output && answer, workedAround };
  if (code === TIMED_OUT || code === 137) return { ...session, status: "time cap" };
  if (result?.subtype === "error_max_budget_usd") return { ...session, status: "cost cap" };
  if (code !== 0 || !result || result.is_error || !session.answer) {
    return { ...session, status: "failed", isError: code !== 0 || !result || result.is_error === true,
      detail: String(result?.result ?? "no result").slice(0, 500) };
  }
  return { ...session, status: "done" };
}

/**
 * Runs a session and resolves to readSession()'s result plus its `log`. `resume` continues that session, whose
 * cost and `budgetUsd` then count from its beginning. What a `quiet` one does is not shown.
 */
export async function runSession(name, asked, runner = run) {
  const { prompt, schema, model, budgetUsd, minutes, tools, resume, quiet } = asked;
  const options = ["-p", "--model", model, "--max-budget-usd", String(budgetUsd), "--json-schema",
    JSON.stringify(schema), "--tools", tools.join(","), "--output-format", "stream-json", "--verbose",
    "--strict-mcp-config", "--setting-sources", "", "--permission-mode", "bypassPermissions"];
  if (resume) options.push("--resume", resume);
  const script = `
    . "$HOME/env.sh"
    cd "$1"
    limit="$2"
    shift 2
    if [ -d "$HOME/${SECURITY}" ]; then
      set -- --plugin-dir "$HOME/${SECURITY}" --add-dir "$HOME/${SECURITY}" "$@"
    fi
    exec timeout --kill-after=10 "$limit" claude --plugin-dir "$HOME/xwiki" --add-dir "$HOME/xwiki" "$@"`;
  const seconds = Math.ceil(minutes * 60);
  const { code, stdout, stderr } = await execIn(name, script,
    { args: [CHECKOUT, String(seconds), ...options], input: prompt, timeout: (seconds + 60) * 1000,
      watch: quiet ? undefined : watcher(describeSession) }, runner);
  const log = stdout.toString();
  const session = readSession(log, code);
  if (session.status === "failed" && stderr) session.detail += ` ${stderr.slice(0, 500)}`;
  return { ...session, log };
}

/** How often a session that waits for the login looks whether it works again. A refused login costs nothing. */
const LOOK_MS = 30_000;

/**
 * Claude erases its tokens once they are refused, and then no longer asks. In a sandbox they are only what `sbx`
 * replaces with the real ones, and a new sign-in does not write them in those that exist.
 */
const GIVE_TOKENS = `
  file="$HOME/.claude/.credentials.json"
  given="$(sed -E 's/"accessToken": *""/"accessToken":"sk-ant-oat01-proxy-managed"/
    s/"refreshToken": *""/"refreshToken":"sk-ant-ort01-proxy-managed"/' "$file")" && printf "%s" "$given" > "$file"`;

/**
 * As runSession(), but when the login of the sandboxes is refused, it waits until Claude answers again, then goes on
 * where the session was: only the operator can sign in, and what was done is not lost. `waitedMs` says how long.
 */
export async function runSignedIn(name, asked,
  { runner = run, login = boxLogin, wait = () => sleep(LOOK_MS), now = Date.now } = {}) {
  const inside = (program, args, { input, timeout }) =>
    execIn(name, '. "$HOME/env.sh"; exec "$@"', { args: [program, ...args], input, timeout }, runner);
  const start = now();
  let session = await runSession(name, asked, runner);
  let { log } = session;
  let waitedMs = 0;
  for (;;) {
    login.heard(session);
    if (!isLoginRefused(session)) return { ...session, log, waitedMs };
    const since = now();
    do {
      await wait();
      // It throws once the sandbox is gone, as when the operator stops the run.
      await execIn(name, GIVE_TOKENS, { timeout: 60_000 }, runner);
    } while (await login.again(inside));
    waitedMs += now() - since;
    // What it worked before counts in its time cap.
    const minutes = Math.max(1, asked.minutes - (now() - start - waitedMs) / 60_000);
    // One that was refused at once has nothing to go on with.
    session = await runSession(name, { ...asked, minutes, ...session.id && session.costUsd > 0 && { resume: session.id,
      prompt: "You were stopped for a while. Go on where you were, then answer as you were asked." } }, runner);
    log += session.log;
  }
}
