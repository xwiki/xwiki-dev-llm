// The files that a session shows with a reply in a discussion: pictures, pages and anything else it made. It can have
// read texts that anyone wrote, so the page shows its files without letting them do anything.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { execIn } from "./sbx.mjs";

const NAME = /^[A-Za-z0-9][\w .-]{0,79}$/;
const MAX_FILES = 20;
const MAX_FILE = 5 * 1024 * 1024;
/** What the browser shows. It downloads the rest. */
const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8" };

/** What a session is told of the files that it can show. */
export const HOW_TO_SHOW = [
  "You can show the operator more than text: each file that you put in `~/files` is shown with your answer, a picture "
    + "or an HTML page as it looks, any other to download. When something is better seen, such as a mockup, a diagram "
    + "or a comparison, make it and show it, rather than describe it in text.",
  "- An HTML page is shown without its scripts and loads nothing from elsewhere: put its styles in it, and its "
    + "pictures as `data:` addresses.",
  "- After `. ~/env.sh`, `agent-browser` opens a page (`file://` too) and takes a PNG picture of it: `agent-browser "
    + "skills get core` explains it. Look at the picture of what you made, and correct it, before you answer.",
  "- `bash ~/start-xwiki.sh <version> [port]` starts a real XWiki in a minute or two, in any version, to try something "
    + "in it or to show what it does.",
  "- A mockup of XWiki looks like XWiki, with realistic content, and shows what they must choose between. Give the "
    + "picture when they may post it elsewhere. Say that it is a drawing, and not a running XWiki.",
  `- At most ${MAX_FILES} files, without folders, of less than ${MAX_FILE / 1024 / 1024} MB each, whose names have `
    + "only letters without accents, digits, spaces, `.`, `_` and `-`. Name each after what it shows, and refer to it "
    + "by its name in your answer.",
  "- What you showed earlier in this discussion is still there. Only new or changed files are shown again.",
].join("\n");

/** What the session of a discussion is told of how it can answer. */
export const HOW_TO_REPLY = "`reply` is Markdown, shown as such: lists, tables, code blocks. Keep it short, unless the "
  + `question needs more.\n\n${HOW_TO_SHOW}`;

/** Where the files of the reply `at` of the discussion `of` are kept, in the folder of the run. */
export const folderOf = (of, at) => `made-${of}-${at}`;

/** The files of the discussion `said`, each as it was last shown. */
export async function earlierFiles(record, of, said) {
  const files = {};
  for (const [at, { files: names = [] }] of said.entries()) {
    for (const name of names) {
      const content = await readFile(record.path(folderOf(of, at), name)).catch(() => undefined);
      if (content) files[name] = content;
    }
  }
  return files;
}

/** Keeps the files of the reply `at`. Resolves to their names. */
export async function keepFiles(record, of, at, files) {
  const folder = record.path(folderOf(of, at));
  await rm(folder, { recursive: true, force: true });
  const names = Object.keys(files);
  if (names.length > 0) await mkdir(folder, { recursive: true });
  for (const name of names) await writeFile(join(folder, name), files[name]);
  return names;
}

/** Makes `~/files` in the sandbox `name`, with `files` in it. */
export async function sendFiles(name, files, runner) {
  const send = async (script, options) => {
    const { code, stderr } = await execIn(name, script, options, runner);
    if (code !== 0) throw new Error(`The files could not be sent to ${name}: ${stderr.trim()}`);
  };
  await send('mkdir -p "$HOME/files"', {});
  for (const [file, input] of Object.entries(files)) await send('cat > "$HOME/files/$1"', { args: [file], input });
}

/** The new or changed `files` of the sandbox `name`, by name, and why others are `left` out. */
export async function takeFiles(name, earlier, runner) {
  const listed = await execIn(name, `
    cd "$HOME/files" && find . -mindepth 1 -maxdepth 1 -printf '%y %s %f\\0' | sort -z -k 3`, {}, runner);
  if (listed.code !== 0) throw new Error(`The files could not be listed: ${listed.stderr.trim()}`);
  const files = {};
  const left = [];
  for (const line of listed.stdout.toString().split("\0").filter(Boolean)) {
    const [, type, size, file] = /^(\S) (\d+) ([^]*)$/.exec(line);
    const why = type !== "f" && "it is not a file" || !NAME.test(file) && "its name is not accepted"
      || Number(size) > MAX_FILE && "it is too large" || undefined;
    if (why) {
      left.push(`${file}: ${why}`);
      continue;
    }
    const { code, stdout } = await execIn(name, 'head -c "$2" "$HOME/files/$1"',
      { args: [file, String(MAX_FILE)] }, runner);
    if (code !== 0) left.push(`${file}: it could not be read`);
    else if (Object.hasOwn(earlier, file) && earlier[file].equals(stdout)) continue;
    else if (Object.keys(files).length === MAX_FILES) left.push(`${file}: there are too many files`);
    else files[file] = stdout;
  }
  return { files, left };
}

/**
 * What the browser gets for `name`, a file of the reply `at` of the discussion `of`: `{ content, headers }`, or
 * undefined when that reply has no such file.
 */
export async function madeFile(record, { of, at, name }) {
  const { triageTalk, planTalk, stopTalk, talk, stages } = record.data;
  // What the plan draws has the first place, and its discussion those after.
  const said = new Map([["triage", triageTalk?.said], ["decision", talk?.said], ["stop", stopTalk?.said],
    ["plan", [undefined, stages?.plan?.result?.drawn, ...planTalk?.said ?? []]]]).get(of);
  const reply = said?.[at];
  if (!reply?.files?.includes(name)) return undefined;
  const content = await readFile(record.path(folderOf(of, at), name)).catch(() => undefined);
  return served(name, content);
}

/** `content` as the browser gets it, `{ content, headers }`, under this `name`; undefined without it. */
export function served(name, content) {
  const type = TYPES[extname(name).toLowerCase()];
  return content && { content, headers: {
    "Content-Type": type ?? "application/octet-stream",
    "Content-Disposition": `${type ? "inline" : "attachment"}; filename="${name}"`,
    // `sandbox`: no script, and a page of its own that cannot reach the one of the factory, in another tab too.
    "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; "
      + "font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    "Referrer-Policy": "no-referrer",
  } };
}
