// Work on patches with an index of its own, so that neither the files nor the index of a checkout change.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";

/** What makes a patch that git can apply again, whatever the operator's own git settings are. */
const EXACT = ["--patch", "--binary", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color",
  "--src-prefix=a/", "--dst-prefix=b/"];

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

/** The patch that goes from one commit or tree to another. */
export const diffTrees = (checkout, from, to, runner = run) =>
  git(checkout, ["diff-tree", "-r", ...EXACT, from, to], {}, runner);

/** What changed between two patches of the commit `base`, as text. */
export const comparePatches = (checkout, base, before, after, runner = run) =>
  withIndex(checkout, async ({ put, tree }) => {
    const trees = [];
    for (const patch of [before, after]) {
      await put(base, patch);
      trees.push(await tree());
    }
    const options = ["-r", "--patch", "--no-ext-diff", "--no-textconv", "--no-color"];
    return (await git(checkout, ["diff-tree", ...options, ...trees], {}, runner)).toString();
  }, runner);

/** The part of `patch` that concerns `paths`. */
export const limitPatch = (checkout, base, patch, paths, runner = run) =>
  withIndex(checkout, async (index) => {
    await index.put(base, patch);
    return index.git(["diff-index", "--cached", ...EXACT, base, "--", ...paths.map((path) => `:(literal)${path}`)]);
  }, runner);
