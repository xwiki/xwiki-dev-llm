// A fix that no longer merges into the main branch: it moves there, with the conflicts marked in its files, and the
// Fix stage solves them as it takes care of anything else that is asked of it.
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";

const NAME = ["-c", "user.name=XWiki software factory", "-c", "user.email=factory@localhost"];

/**
 * Merges each of `patches`, which apply to the commit checked out in `checkout`, into the main branch as it is now.
 * Nothing changes in the checkout. Resolves to the commit `onto` which they now apply, the new `patches`, and the
 * `files` that hold conflicts, with what git says of them, for the first one.
 */
export async function mergeIntoMain({ checkout, patches }, runner = run) {
  await git(checkout, ["fetch", "--quiet", "origin"], { timeout: 600_000 }, runner);
  const text = async (args, options = {}) => (await git(checkout, args, options, runner)).toString().trim();
  const onto = await text(["rev-parse", "refs/remotes/origin/HEAD"]);
  const temporary = await mkdtemp(join(tmpdir(), "factory-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, "index") };
    const merged = [];
    for (const patch of patches) {
      if (patch.length === 0) {
        merged.push({ patch, files: [], said: "" });
        continue;
      }
      await git(checkout, ["read-tree", "HEAD"], { env }, runner);
      await git(checkout, ["apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patch }, runner);
      const mine = await text([...NAME, "commit-tree", "-p", "HEAD", "-m", "The fix",
        await text(["write-tree"], { env })]);
      const { code, stdout, stderr } = await runner("git", ["merge-tree", "--write-tree", "--name-only", onto, mine],
        { cwd: checkout });
      if (code > 1) throw new Error(`git could not merge the fix: ${stderr.trim()}`);
      const [names, ...said] = stdout.toString().trim().split("\n\n");
      const [tree, ...files] = names.split("\n");
      merged.push({ files: code === 1 ? files : [], said: code === 1 ? said.join("\n\n") : "",
        patch: await git(checkout, ["diff-tree", "-r", "--patch", "--binary", "--no-renames", "--no-ext-diff",
          "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", onto, tree], {}, runner) });
    }
    return { onto, patches: merged.map(({ patch }) => patch), files: merged[0].files, said: merged[0].said };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Puts the commit `onto` in the checkout, and the proof of the bug for it, `from`, in its place. Twice is fine. */
export async function moveOnto({ checkout, onto, from, proof }, runner = run) {
  await git(checkout, ["checkout", "--quiet", "--detach", onto], {}, runner);
  await copyFile(from, proof);
}

/** The item of a conflict, for the Fix stage and for the operator. */
export const conflictItem = ({ id, base }) => ({ kind: "conflict", id, title: `The fix conflicts with ${base}`,
  decision: "fix", evidence: "", reply: "",
  why: `${base} changed since the work started, and the fix no longer merges into it.` });

/** What the Fix stage is told of it: what to do in the factory's words, and those of git. */
export const conflictText = ({ files, said }) => ({ summary: said,
  todo: "The main branch changed since. Your files are now those of its tip, with the fix merged into them. "
    + (files.length === 0 ? "git found no conflict: check that the fix still holds there."
      : `These files hold conflicts between markers, the main branch first: ${files.join(", ")}. Read in \`git log\` `
        + "what changed there, and keep what both sides mean to do. When the main branch solves a part of the issue "
        + "already, leave that part to it.") });

/** The first file where a conflict is still marked. */
export const stillMarked = (changes) => changes.find(({ added }) => added.some((line) => line.startsWith("<<<<<<< "))
  && added.some((line) => line.startsWith(">>>>>>> ")))?.path;
