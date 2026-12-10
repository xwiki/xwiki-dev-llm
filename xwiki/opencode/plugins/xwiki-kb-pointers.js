// opencode plugin: XWiki knowledge-base pointers.
//
// Ports the Claude Code pointer hooks (xwiki/scripts/kb-hooks.mjs) to opencode, with the same scoping
// (git remote), threshold, caps and per-session dedupe — the shared runHook() does all of it:
//   - prompt pointers: opencode 1.x `chat.message` appends them to the user's message as a synthetic
//     text part; opencode 2.x's `prompt` session hook appends them to the prompt's text.
//   - edit pointers: after an edit/write or a patch (for each file it writes), appended to the tool result
//     (opencode has no way to add context *before* a tool runs without refusing it, and these are advice,
//     never a refusal).
//   - shell-edit pointers: after any bash command that may have changed files (`sed -i`, a heredoc),
//     the edit pointers for the lines it added, appended to the tool result.
//   - a skill the session loads (the `skill` tool) is recorded, so no pointer names it again.
//
// Install it by symlinking (or copying) this file into one of opencode's plugin directories:
//   ~/.config/opencode/plugins/   (global)   or   <repo>/.opencode/plugins/   (per project)
// See README.md.
//
// The shared logic is imported by absolute path from the checkout (via XWIKI_LLM_HOME) so this plugin
// does not depend on its own — possibly symlinked — location. It no-ops silently when XWIKI_LLM_HOME
// is unset or the shared script cannot be loaded, and never lets an error reach the prompt or the edit.

import { pathToFileURL } from "node:url";

// Returns (kind, payload) => text ("" for nothing), or undefined when the shared script cannot load.
const loadHook = async () => {
  const home = process.env.XWIKI_LLM_HOME;
  if (!home) return undefined;
  try {
    const { runHook } = await import(pathToFileURL(`${home}/xwiki/scripts/kb-hooks.mjs`).href);
    return (kind, payload) => {
      try {
        return runHook(kind, payload);
      } catch {
        return "";
      }
    };
  } catch {
    return undefined;
  }
};

// The opencode event reader (xwiki/scripts/opencode-events.mjs), from the checkout like the checks.
const loadEvents = () => import(pathToFileURL(`${process.env.XWIKI_LLM_HOME}/xwiki/scripts/opencode-events.mjs`).href)
  .catch(() => undefined);

const bashPayload = (sessionID, cwd, args) => ({ session_id: sessionID, cwd, tool_input: { command: args?.command } });

const skillPayload = (sessionID, cwd, args) => ({ session_id: sessionID, cwd, tool_input: { name: args?.name } });

// The Claude Code Edit/Write tool input the shared hook reads, built from opencode's edit/write args
// (edit: filePath, oldString, newString; write, and each file of a patch: filePath, content). Without
// `hook_event_name` the hook does not read the file a write replaced: it runs after the write, so the file
// is the new content already.
const editPayload = (sessionID, cwd, args) => ({
  session_id: sessionID,
  cwd,
  tool_input: { file_path: args?.filePath, old_string: args?.oldString, new_string: args?.newString,
    content: args?.content },
});

// The edit pointers of each file a call wrote, one text ("" for none).
const edits = (hook, events, sessionID, cwd, tool, args) => events.fileWrites(tool, args, cwd)
  .map((file) => hook("edit", editPayload(sessionID, cwd, file))).filter(Boolean).join("\n\n");

// opencode 1.x plugin API.
const server = async ({ directory }) => {
  const hook = await loadHook();
  const events = hook && await loadEvents();
  if (!events) return {};
  return {
    "chat.message": async (input, output) => {
      const prompt = (output.parts || []).filter((p) => p.type === "text" && !p.synthetic)
        .map((p) => p.text).join("\n");
      const text = prompt && hook("prompt", { session_id: input.sessionID, cwd: directory, prompt });
      if (!text) return;
      output.parts.push({
        id: `prt_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`,
        sessionID: input.sessionID,
        messageID: output.message?.id ?? input.messageID,
        type: "text",
        text,
        synthetic: true,
      });
    },
    "tool.execute.after": async (input, output) => {
      const args = input.args ?? output?.args;
      if (input.tool === "skill") hook("skill", skillPayload(input.sessionID, directory, args));
      if (typeof output?.output !== "string") return;
      const text = input.tool === "bash" ? hook("bash", bashPayload(input.sessionID, args?.workdir ?? directory, args))
        : edits(hook, events, input.sessionID, directory, input.tool, args);
      if (text) output.output += `\n\n${text}`;
    },
  };
};

// opencode 2.x plugin API: prompt, edit and shell-edit pointers and skill loads (see the header).
const setup = async (ctx) => {
  const hook = await loadHook();
  const events = hook && await loadEvents();
  if (!events) return;
  // A 2.x session can move, so its directory is read per event.
  const directory = () => ctx.location?.directory;
  // A host that refuses the `prompt` hook still gets the edit pointers.
  try {
    await ctx.session?.hook?.("prompt", (event) => {
      const prompt = event?.prompt;
      const text = typeof prompt?.text === "string" && prompt.text
        && hook("prompt", { session_id: event.sessionID, cwd: directory(), prompt: prompt.text });
      if (text) prompt.text += `\n\n${text}`;
    });
  } catch { /* no prompt pointers */ }
  await ctx.tool.hook("execute.after", (event) => {
    if (event.status !== "completed") return;
    const cwd = directory();
    const { tool, sessionID, args } = events.toolCall(event, cwd);
    if (tool === "skill") hook("skill", skillPayload(sessionID, cwd, args));
    const text = tool === "bash" ? hook("bash", bashPayload(sessionID, args.workdir ?? cwd, args))
      : edits(hook, events, sessionID, cwd, tool, args);
    events.appendToResult(event.result, text);
  });
};

export default { id: "xwiki-kb-pointers", server, setup };
