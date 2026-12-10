// opencode plugin: XWiki line-ending guard.
//
// Ports the Claude Code / Kimi Code PostToolUse hook (xwiki/scripts/check-line-endings.mjs) to
// opencode: after a write/edit, verify the file's line endings match the repo's .gitattributes
// `eol`. On a mismatch it throws so the model rewrites the file with the right endings, avoiding a
// spurious whole-file diff.
//
// Install it by symlinking (or copying) this file into one of opencode's plugin directories:
//   ~/.config/opencode/plugins/   (global)   or   <repo>/.opencode/plugins/   (per project)
// See README.md.
//
// The shared check logic is imported by absolute path from the checkout (via XWIKI_LLM_HOME) so this
// plugin does not depend on its own — possibly symlinked — location. The plugin no-ops silently when
// XWIKI_LLM_HOME is unset or the shared script cannot be loaded.

import { pathToFileURL } from "node:url";

// Returns the shared check as (filePath) => message | undefined, or undefined when it cannot load.
const loadCheck = async () => {
  const home = process.env.XWIKI_LLM_HOME;
  if (!home) return undefined;
  try {
    const { checkLineEndings, formatLineEndingMessage } = await import(
      pathToFileURL(`${home}/xwiki/scripts/check-line-endings.mjs`).href
    );
    return (filePath) => {
      const result = checkLineEndings(filePath);
      return result ? formatLineEndingMessage(filePath, result) : undefined;
    };
  } catch {
    return undefined; // shared script not found — nothing to enforce
  }
};

const isFileWrite = (tool) => tool === "write" || tool === "edit";

// The opencode 2.x event reader (xwiki/scripts/opencode-events.mjs), from the checkout like the checks.
const loadEvents = () => import(pathToFileURL(`${process.env.XWIKI_LLM_HOME}/xwiki/scripts/opencode-events.mjs`).href)
  .catch(() => undefined);

// opencode 1.x plugin API.
const server = async () => {
  const check = await loadCheck();
  if (!check) return {};
  return {
    "tool.execute.after": async (input, output) => {
      if (!isFileWrite(input.tool)) return;
      // opencode 1.x passes the call's args on `input` after the call (on `output` before it).
      const message = check((input.args ?? output?.args)?.filePath);
      if (message) throw new Error(message);
    },
  };
};

// opencode 2.x plugin API. An `execute.after` hook cannot fail the call there, so the message is
// appended to the tool result instead, where the model reads it and rewrites the file.
const setup = async (ctx) => {
  const check = await loadCheck();
  const events = check && await loadEvents();
  if (!events) return;
  await ctx.tool.hook("execute.after", (event) => {
    if (event.status !== "completed") return;
    const { tool, args } = events.toolCall(event, ctx.location?.directory);
    const message = isFileWrite(tool) && check(args.filePath);
    if (message) events.appendToResult(event.result, message);
  });
};

export default { id: "xwiki-line-endings", server, setup };
