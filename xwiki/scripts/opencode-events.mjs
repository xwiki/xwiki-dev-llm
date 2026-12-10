// How the opencode plugins (xwiki/opencode/plugins/) read an opencode 2.x tool event and write into its
// result. Their 1.x hooks read the call the 1.x way — the `bash` tool, `filePath`, an absolute `workdir`, a
// skill's `name`, the call id in `callID` — while opencode 2.x (recorded on 2.5.1) names the shell tool `shell`,
// gives a file as `path` and a shell's `workdir` relative to the session's directory, a skill as `id` and the
// call id as `id`. toolCall() turns a 2.x event into the 1.x form, so each plugin keeps one reading of a call.
//
// The model reads a tool result's `content`; opencode falls back to `output` (stringified: a shell's is an
// object) only when `content` is empty. appendToResult() adds advice there, as opencode would show it.

import { resolve } from "node:path";

/**
 * The 2.x tool `event` as { tool, id, sessionID, args }, with `args` in the 1.x form: paths and workdir
 * absolute, resolved against the session's `directory` (the process's when it has none).
 */
export function toolCall(event, directory) {
  const input = event?.input ?? {};
  const args = { ...input };
  directory ??= process.cwd();
  const file = input.path ?? input.filePath;
  if (typeof file === "string") args.filePath = resolve(directory, file);
  if (typeof input.workdir === "string") args.workdir = resolve(directory, input.workdir);
  if (event?.tool === "skill" && args.name === undefined) args.name = input.id;
  return { tool: event?.tool === "shell" ? "bash" : event?.tool, id: event?.id ?? event?.callID,
    sessionID: event?.sessionID, args };
}

/** Appends `text` to a completed 2.x tool `result`, where the model reads it. */
export function appendToResult(result, text) {
  if (!text || !result) return;
  let content = result.content;
  if (typeof content === "string") content = [{ type: "text", text: content }];
  if (!Array.isArray(content) || !content.length) {
    const output = result.output;
    content = output === undefined ? []
      : [{ type: "text", text: typeof output === "string" ? output : JSON.stringify(output) }];
  }
  content.push({ type: "text", text });
  result.content = content;
}
