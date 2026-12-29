// A stage's Claude session, run headless in its sandbox with the xwiki plugin.
import { fileURLToPath } from "node:url";
import { describeSession, watcher } from "./live.mjs";
import { execIn, run } from "./sbx.mjs";
import { CHECKOUT } from "./sandbox.mjs";

/** What the session of a stage can use, when nothing it writes is kept, and when its patch is. */
export const READ_TOOLS = ["Bash", "Read", "Skill", "WebSearch"];
export const WRITE_TOOLS = [...READ_TOOLS, "Edit", "Write"];

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));

/** `timeout`'s exit code when it had to stop the command. */
const TIMED_OUT = 124;

/** Copies the plugin of this checkout into the sandbox. */
export async function sendPlugin(name, runner = run) {
  const env = { COPYFILE_DISABLE: "1" };
  const tar = await runner("tar", ["cf", "-", "-C", REPOSITORY, "xwiki"], { env });
  if (tar.code !== 0) throw new Error(`The plugin could not be packed: ${tar.stderr}`);
  const { code, stderr } = await execIn(name, 'tar xf - -C "$HOME"', { input: tar.stdout }, runner);
  if (code !== 0) throw new Error(`The plugin could not be unpacked in ${name}: ${stderr}`);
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
