// What a merged fix can still need in the code: a backport to an older branch, a correction when it made CI red, or to
// be taken out again. Each one is prepared, checked, then sent as a pull request of its own once the operator agrees.
import { randomUUID } from "node:crypto";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";
import { brief, stageRules } from "./writing.mjs";

const text = { type: "string" };
const list = (items) => ({ type: "array", items });
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const FOLLOW_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "cannot"] },
  problem: brief,
  change: brief,
  effect: brief,
  watchOut: { ...list(brief), maxItems: 3 },
  functionalTests: list(object({ module: text, select: text })),
  commit: text,
  body: text,
  needsAccess: list(object({ site: text, why: text })),
  guards: list(object({ test: text, why: text })),
});

const NAME = ["-c", "user.name=XWiki software factory", "-c", "user.email=factory@localhost"];
/** What is at work, waits for the operator, or for a merge. */
export const isOpen = ({ state }) => !["merged", "closed", "dropped"].includes(state);

/** What the operator reads of one, in a few words. */
export const nameOf = ({ kind, branch }) => ({ backport: `the backport to ${branch}`,
  correction: `the correction of ${branch}`, revert: `the revert on ${branch}` })[kind];

/** The branch of its pull request: the one of a backport is named as the `xwiki-backport` skill does. */
export const headOf = ({ kind, branch, number }, key) =>
  kind === "backport" ? `backport/${branch}/${key}` : `${key}-${kind}-${number}`;

/** The title of its pull request, from its commit message. */
export const titleOf = ({ kind, branch }, commit) =>
  `${kind === "backport" ? `[${branch}] ` : ""}${commit.split("\n")[0].trim()}`;

/**
 * The patch that applies `commits`, the oldest first, to the commit checked out in `checkout`, or that takes them out
 * of it with `revert`. Nothing changes in the checkout. Resolves to `{ patch, files, said }`: the files that hold
 * conflicts between markers, and what git says of them.
 */
export async function pickCommits({ checkout, commits, revert = false }, runner = run) {
  const text = async (args) => (await git(checkout, args, {}, runner)).toString().trim();
  let mine = await text(["rev-parse", "HEAD"]);
  const files = new Set();
  const said = [];
  for (const commit of revert ? commits.toReversed() : commits) {
    const [from, to] = revert ? [commit, `${commit}^`] : [`${commit}^`, commit];
    const { code, stdout, stderr } = await runner("git",
      ["merge-tree", "--write-tree", "--name-only", `--merge-base=${from}`, mine, to], { cwd: checkout });
    if (code > 1) throw new Error(`git could not apply ${commit}: ${stderr.trim()}`);
    const [names, ...more] = stdout.toString().trim().split("\n\n");
    const [tree, ...conflicts] = names.split("\n");
    if (code === 1) {
      for (const file of conflicts) files.add(file);
      said.push(...more);
    }
    mine = await text([...NAME, "commit-tree", "-p", mine, "-m", "Picked", tree]);
  }
  const patch = await git(checkout, ["diff-tree", "-r", "--patch", "--binary", "--no-renames", "--no-ext-diff",
    "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "HEAD", mine], {}, runner);
  return { patch, files: [...files], said: said.join("\n\n") };
}

/** Puts the tip of `branch` in `folder`, or keeps what is there. `clone` is a checkout of the same clone. */
export async function openBranch({ clone, folder, branch, keep = false }, runner = run) {
  if (keep) return;
  await git(clone, ["fetch", "--quiet", "origin"], { timeout: 600_000 }, runner);
  await git(clone, ["worktree", "prune"], {}, runner);
  const { code } = await runner("git", ["-C", folder, "rev-parse", "--show-toplevel"], {});
  // Left by a run that was stopped: the branch may have moved since.
  if (code === 0) await git(folder, ["checkout", "--quiet", "--force", "--detach", `origin/${branch}`], {}, runner);
  else await git(clone, ["worktree", "add", "--quiet", "--detach", folder, `origin/${branch}`], {}, runner);
}

/** What the session of the Follow stage is asked. The facts and what git says are data. */
export async function followPrompt(facts) {
  const marker = `DATA-${randomUUID()}`;
  return `${await stageRules("follow")}\n${marker}\n${JSON.stringify(facts, null, 2)}\n${marker}\n`;
}

const CREDIT = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";

/** The texts of a revert that git did alone. `undone` names the pull request that it takes out. */
export const revertTexts = ({ key, title, branch, undone, commits, build }) => ({
  outcome: "done", problem: "", needsAccess: [], watchOut: [], functionalTests: [],
  change: `Takes the fix of ${key} out of ${branch} again, with its tests.`,
  effect: "The reported bug is back. The issue must be opened again.",
  commit: `Revert "${key}: ${oneLine(title)}"\n\n${commits.map((one) => `This reverts commit ${one}.`).join("\n")}\n`,
  body: `Reverts ${undone}: ${branch} is red since its merge${build ? ` (${build})` : ""}.\n\n${CREDIT}\n`,
});

/** What is wrong with the commit message: git and the factory find what a commit is about from these words. */
export function problemWithFollow({ commit }, { kind, key, commits }) {
  const [first] = commit.split("\n");
  if (kind === "revert" && !first.startsWith(`Revert "${key}: `)) {
    return `The commit message must start with \`Revert "${key}: \`.`;
  }
  const needed = { backport: (one) => `(cherry picked from commit ${one})`,
    revert: (one) => `This reverts commit ${one}` }[kind];
  const missing = needed && commits.map(needed).find((line) => !commit.includes(line));
  return missing && `The commit message must have the line "${missing}".`;
}

/** Shows one that is ready in the terminal, and asks. The page has its own way. Resolves to the choice. */
export async function askFollow({ term, key, of, patch }) {
  const { answer, checks } = of;
  if (!term.page) {
    term.say();
    term.title(`${key}  ${nameOf(of)}`);
    if (of.why) term.block(of.why);
    term.block(answer.change);
    term.block(answer.effect);
    for (const one of [...answer.watchOut, ...checks]) term.item(one);
    term.say(`\n${answer.commit}\n${answer.body}\n  The change: ${patch}\n`);
  }
  return term.ask(`${key}: send ${nameOf(of)}?`, { m: "send it, and merge it once its checks pass",
    p: "send it, and leave the merge to me", s: "say what to change", x: "drop it", q: "decide later" },
  { view: "after" });
}
