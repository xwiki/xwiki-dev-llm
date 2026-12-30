// The merge of a private fix: one commit on a public branch, as GitHub's own merge would tell of the vulnerability.
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { oneLine } from "./text.mjs";

const TRIES = 3;

/**
 * Puts what `commit` changes on `branch` of the repository as one commit with this `message`, over what is there now.
 * Nothing that others pushed is ever replaced. `from` is the `{ remote, branch }` that must still have `commit`, as it
 * is what the operator read. Resolves to `{ commit, base, at }`, also when an earlier try put it there, or to
 * `{ conflict: true }`.
 */
export async function land({ checkout, branch, commit, message, from }, runner = run) {
  const text = async (args, options = {}) => (await git(checkout, args, options, runner)).toString().trim();
  if (from) {
    const there = (await text(["ls-remote", from.remote, `refs/heads/${from.branch}`])).split(/\s/)[0];
    if (there !== commit) throw new Error("Someone changed the pull request since you read it: nothing was merged");
  }
  const signed = await text(["config", "--type=bool", "--default=false", "commit.gpgsign"]);
  const landed = async (id) => ({ commit: id, base: branch, at: await text(["log", "-1", "--format=%cI", id]) });
  const [title] = message.trim().split("\n");
  for (let left = TRIES; ; left--) {
    await git(checkout, ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`],
      { timeout: 600_000 }, runner);
    const tip = await text(["rev-parse", `refs/remotes/origin/${branch}`]);
    const { code, stdout } = await runner("git", ["merge-tree", "--write-tree", tip, commit], { cwd: checkout });
    if (code > 1) throw new Error("git could not try the merge");
    if (code === 1) return { conflict: true };
    const tree = stdout.toString().trim().split("\n")[0];
    if (tree === await text(["rev-parse", `${tip}^{tree}`])) {
      // It is there already: a run can be stopped once it sent it, and a person can have merged it.
      const known = await text(["log", "--format=%H", "--fixed-strings", `--grep=${title}`, "-1",
        `${await text(["merge-base", tip, commit])}..${tip}`]);
      if (known) return landed(known);
      throw new Error(`${branch} has the change already, in a commit that is not named "${title}"`);
    }
    const made = await text(["commit-tree", ...signed === "true" ? ["-S"] : [], "-p", tip, "-F", "-", tree],
      { input: message });
    const { code: failed, stderr } = await runner("git", ["push", "--quiet", "origin", `${made}:refs/heads/${branch}`],
      { cwd: checkout, timeout: 300_000 });
    if (failed === 0) return landed(made);
    // Someone pushed in between.
    if (left === 1 || !/fetch first|non-fast-forward|cannot lock ref/.test(stderr.toString())) {
      throw new Error(`git push failed: ${oneLine(stderr.toString())}`);
    }
  }
}
