// How the opencode plugins (xwiki/opencode/plugins/) read an opencode 2.x tool event and write into its
// result. Their 1.x hooks read the call the 1.x way — the `bash` tool, `filePath`, an absolute `workdir`, a
// skill's `name`, the call id in `callID` — while opencode 2.x (recorded on 2.5.1) names the shell tool `shell`,
// gives a file as `path` and a shell's `workdir` relative to the session's directory, a skill as `id` and the
// call id as `id`. toolCall() turns a 2.x event into the 1.x form, so each plugin keeps one reading of a call.
//
// The model reads a tool result's `content`; opencode falls back to `output` (stringified: a shell's is an
// object) only when `content` is empty. appendToResult() adds advice there, as opencode would show it.
//
// A GPT-5 model edits files only through the patch tool (`patch` on 2.x, `apply_patch` on 1.x), whose one
// input is `patchText`. fileWrites() turns a call of it, or of write/edit, on either version, into the
// write/edit args of each file it writes.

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

const PATCH_TOOLS = new Set(["patch", "apply_patch"]);

/**
 * The files a patch tool's `patchText` writes, as [{ filePath, added }]: the path after a move, absolute
 * against `directory`, and the lines it adds. A deleted file is left out, a malformed patch gives [].
 */
export function patchFiles(patchText, directory) {
  if (typeof patchText !== "string") return [];
  // As opencode reads it: the first line begins the patch and the last ends it, so a context line quoting
  // either marker (` *** End Patch`) is body text.
  const lines = patchText.trim().split("\n").map((line) => line.replace(/\r$/, ""));
  if (lines[0].trim() !== "*** Begin Patch" || lines.length < 2 || lines.at(-1).trim() !== "*** End Patch") return [];
  const files = [];
  let file = null;
  for (const line of lines.slice(1, -1)) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    const move = /^\*\*\* Move to: (.+)$/.exec(line);
    if (header) {
      file = header[1] === "Delete" ? null : { path: header[2].trim(), added: [] };
      if (file) files.push(file);
    } else if (file && move) file.path = move[1].trim();
    else if (file && line.startsWith("+")) file.added.push(line.slice(1));
  }
  return files.map(({ path, added }) => ({ filePath: resolve(directory ?? process.cwd(), path),
    added: added.join("\n") }));
}

/**
 * The 1.x-form args ({ filePath, oldString, newString } or { filePath, content }) of each file a `tool`
 * call writes: the call's own for write/edit, one per written file of a patch, none for another tool.
 */
export function fileWrites(tool, args, directory) {
  if (tool === "write" || tool === "edit") return [args ?? {}];
  if (!PATCH_TOOLS.has(tool)) return [];
  return patchFiles(args?.patchText, directory).map(({ filePath, added }) => ({ filePath, content: added }));
}
