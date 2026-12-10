// opencode plugin: XWiki line-ending guard.
//
// Ports the Claude Code / Kimi Code PostToolUse hook (xwiki/scripts/check-line-endings.mjs) to
// opencode: after a write/edit or a patch, verify that each file it wrote has the line endings of the
// repo's .gitattributes `eol`. On a mismatch it throws so the model rewrites the file with the right
// endings, avoiding a spurious whole-file diff.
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

// The opencode event reader (xwiki/scripts/opencode-events.mjs), from the checkout like the checks.
const loadEvents = () => import(pathToFileURL(`${process.env.XWIKI_LLM_HOME}/xwiki/scripts/opencode-events.mjs`).href)
  .catch(() => undefined);

// The line-ending messages of the files a call wrote, one text ("" for none).
const messages = (check, events, tool, args, directory) => events.fileWrites(tool, args, directory)
  .map((file) => check(file.filePath)).filter(Boolean).join("\n");

// opencode 1.x plugin API.
const server = async ({ directory }) => {
  const check = await loadCheck();
  const events = check && await loadEvents();
  if (!events) return {};
  return {
    "tool.execute.after": async (input, output) => {
      // opencode 1.x passes the call's args on `input` after the call (on `output` before it).
      const message = messages(check, events, input.tool, input.args ?? output?.args, directory);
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
    const directory = ctx.location?.directory;
    const { tool, args } = events.toolCall(event, directory);
    events.appendToResult(event.result, messages(check, events, tool, args, directory));
  });
};

export default { id: "xwiki-line-endings", server, setup };
