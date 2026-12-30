// Work on patches with an index of its own, so that neither the files nor the index of a checkout change.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";

/** What makes a patch that git can apply again, whatever the operator's own git settings are. */
const EXACT = ["--patch", "--binary", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color",
  "--src-prefix=a/", "--dst-prefix=b/"];

/** Has git write the names of the files as they are, for those who read them in a patch. */
const NAMES = ["-c", "core.quotePath=false"];

/**
 * Runs `action` with an index of its own on `checkout`, and resolves to what it does. `action` gets `git(args)`, which
 * uses that index, `put(base, patch)`, which fills it with the commit `base` and applies `patch` when it is given, and
 * `tree()`, which resolves to the id of what it holds. An empty patch is an error, as nothing should be sent for it.
 */
export async function withIndex(checkout, action, runner = run) {
  const temporary = await mkdtemp(join(tmpdir(), "factory-index-"));
  const env = { GIT_INDEX_FILE: join(temporary, "index") };
  const own = (args, options = {}) => git(checkout, args, { ...options, env }, runner);
  try {
    return await action({
      git: own,
      put: async (base, patch) => {
        await own(["read-tree", base]);
        if (patch) await own(["apply", "--cached", "--whitespace=nowarn", "-"], { input: patch });
      },
      tree: async () => (await own(["write-tree"])).toString().trim(),
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** The patch that goes from the text `before` to `after`, which it calls `name`. */
export async function diffTexts(before, after, name, runner = run) {
  const folder = await mkdtemp(join(tmpdir(), "factory-texts-"));
  try {
    for (const [side, text] of [["a", before], ["b", after]]) {
      await mkdir(join(folder, side));
      await writeFile(join(folder, side, name), `${text.replaceAll("\r\n", "\n").trim()}\n`);
    }
    // It ends with 1 when they differ.
    const { code, stdout, stderr } = await runner("git", ["diff", "--no-index", "--no-prefix", "--no-ext-diff",
      "--no-textconv", "--no-color", `a/${name}`, `b/${name}`], { cwd: folder });
    if (code > 1) throw new Error(`git could not compare the texts: ${stderr.toString().trim()}`);
    return stdout.toString();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** The patch that goes from one commit or tree to another. */
export const diffTrees = (checkout, from, to, runner = run) =>
  git(checkout, [...NAMES, "diff-tree", "-r", ...EXACT, from, to], {}, runner);

/** What changed between two patches of the commit `base`, as text, with the rest of these files when `whole`. */
export const comparePatches = (checkout, base, before, after, { whole, runner = run } = {}) =>
  withIndex(checkout, async ({ put, tree }) => {
    const trees = [];
    for (const patch of [before, after]) {
      await put(base, patch);
      trees.push(await tree());
    }
    const options = ["-r", "--patch", "--no-ext-diff", "--no-textconv", "--no-color",
      ...whole ? ["--unified=1000000"] : []];
    return (await git(checkout, [...NAMES, "diff-tree", ...options, ...trees], {}, runner)).toString();
  }, runner);

// Texts come first: what looks like a comment in one is not.
const PARTS = new RegExp([/"""(?:\\[^]|(?!""")[^])*"""/, /"(?:\\.|[^"\\\n])*"/, /'(?:\\.|[^'\\\n])*'/,
  /(?<silent>(?:\s|\/\/.*|\/\*[^]*?\*\/|@SuppressWarnings\s*\((?:"(?:\\.|[^"\\\n])*"|[^()"])*\))+)/]
  .map(({ source }) => source).join("|"), "g");
/** The code of a Java file, without what changes nothing in what runs: comments, silenced warnings and layout. */
const codeOf = (java) => java.replace(PARTS, (part, ...more) => more.at(-1).silent ? " " : part).trim();

/**
 * Whether what comparePatches() gave of the `whole` files changes nothing in what runs: only comments and silenced
 * warnings, in Java files that stay. An escape can hide the end of a comment, so a file that has one counts as changed.
 */
export function changesOnlyWords(difference) {
  const files = difference.split(/^diff --git /m).slice(1);
  return files.length > 0 && files.every((file) => {
    const [head, ...parts] = file.split(/^@@ .*\n/m);
    if (/\\u/.test(file) || !/^\+\+\+ .*\.java$/m.test(head) || /^(new|deleted|old) /m.test(head)) return false;
    const [older, newer] = ["-", "+"].map((sign) => codeOf(parts.join("").split("\n")
      .filter((line) => line.startsWith(" ") || line.startsWith(sign)).map((line) => line.slice(1)).join("\n")));
    return parts.length > 0 && older === newer;
  });
}

/** Whether a patch of the commit `base` changes nothing in what runs. */
export const isSilent = async (checkout, patch, compare = comparePatches, base = "HEAD") =>
  changesOnlyWords(await compare(checkout, base, undefined, patch, { whole: true }).catch(() => ""));

/** The part of `patch` that concerns `paths`. */
export const limitPatch = (checkout, base, patch, paths, runner = run) =>
  withIndex(checkout, async (index) => {
    await index.put(base, patch);
    return index.git([...NAMES, "diff-index", "--cached", ...EXACT, base, "--",
      ...paths.map((path) => `:(literal)${path}`)]);
  }, runner);
