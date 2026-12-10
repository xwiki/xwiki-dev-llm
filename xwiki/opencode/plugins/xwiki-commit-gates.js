// opencode plugin: XWiki commit gates.
//
// Ports the Claude Code / Kimi Code PreToolUse commit hook (xwiki/scripts/check-diff.mjs) to opencode:
// before a bash `git commit` runs, it throws — refusing the call — when the commit breaks a rule a diff
// shows exactly, or that touches files whose skill the session has not loaded (once per skill; it
// records the session's `skill` tool calls for that, through skill-gate.mjs); and before a Maven install or
// deploy on a feature-deploy-* branch still at the standard version (check-maven-install.mjs) — see the
// shared scripts' headers for the rules and the escape hatches. Its advice
// (heuristics that never refuse) is appended to the commit's tool result, since opencode cannot add
// context before a tool runs without refusing it.
//
// Install it by symlinking (or copying) this file into one of opencode's plugin directories:
//   ~/.config/opencode/plugins/   (global)   or   <repo>/.opencode/plugins/   (per project)
// See README.md.
//
// The shared logic is imported by absolute path from the checkout (via XWIKI_LLM_HOME). The plugin
// no-ops silently when XWIKI_LLM_HOME is unset or the shared script cannot be loaded, and a check that
// fails to run never refuses a commit.

import { pathToFileURL } from "node:url";

// Returns { check(command, cwd, sessionID) => { deny, context }, record(sessionID, args) }, or undefined
// when the shared scripts cannot load.
const loadCheck = async () => {
  const home = process.env.XWIKI_LLM_HOME;
  if (!home) return undefined;
  try {
    const { checkCommit } = await import(pathToFileURL(`${home}/xwiki/scripts/check-diff.mjs`).href);
    const { checkMavenInstall } = await import(pathToFileURL(`${home}/xwiki/scripts/check-maven-install.mjs`).href);
    const { loadedBy, recordLoaded } = await import(pathToFileURL(`${home}/xwiki/scripts/skill-gate.mjs`).href);
    return {
      check: (command, cwd, sessionID) => {
        let install = "";
        try {
          install = checkMavenInstall(command, { cwd });
        } catch { /* a check that cannot run never refuses */ }
        if (install) return { deny: install, context: "" };
        try {
          return checkCommit(command, { cwd, sessionId: sessionID });
        } catch {
          return { deny: "", context: "" };
        }
      },
      record: (sessionID, args) => recordLoaded(sessionID, loadedBy({ tool_input: { name: args?.name } })),
    };
  } catch {
    return undefined;
  }
};

// The opencode 2.x event reader (xwiki/scripts/opencode-events.mjs), from the checkout like the checks.
const loadEvents = () => import(pathToFileURL(`${process.env.XWIKI_LLM_HOME}/xwiki/scripts/opencode-events.mjs`).href)
  .catch(() => undefined);

// Advice waiting for its commit to finish, by tool call id.
const pending = new Map();

// opencode 1.x plugin API.
const server = async ({ directory }) => {
  const gates = await loadCheck();
  if (!gates) return {};
  const { check, record } = gates;
  return {
    "tool.execute.before": async (input, output) => {
      if (input.tool === "skill") record(input.sessionID, output?.args);
      if (input.tool !== "bash") return;
      const { deny, context } = check(output?.args?.command, output?.args?.workdir ?? directory, input.sessionID);
      if (deny) throw new Error(deny);
      if (context) pending.set(input.callID, context);
    },
    "tool.execute.after": async (input, output) => {
      const context = pending.get(input.callID);
      pending.delete(input.callID);
      if (context && typeof output?.output === "string") output.output += `\n\n${context}`;
    },
  };
};

// opencode 2.x plugin API: throwing from `execute.before` refuses the tool call.
const setup = async (ctx) => {
  const gates = await loadCheck();
  const events = gates && await loadEvents();
  if (!events) return;
  const { check, record } = gates;
  await ctx.tool.hook("execute.before", (event) => {
    const directory = ctx.location?.directory; // a 2.x session can move
    const { tool, id, sessionID, args } = events.toolCall(event, directory);
    if (tool === "skill") record(sessionID, args);
    if (tool !== "bash") return;
    const { deny, context } = check(args.command, args.workdir ?? directory, sessionID);
    if (deny) throw new Error(deny);
    if (context) pending.set(id, context);
  });
  await ctx.tool.hook("execute.after", (event) => {
    const { id } = events.toolCall(event);
    const context = pending.get(id);
    pending.delete(id);
    if (context && event.status === "completed") events.appendToResult(event.result, context);
  });
};

export default { id: "xwiki-commit-gates", server, setup };
