// What a merged fix can still need in the code: a backport to an older branch, a correction when it made CI red, or to
// be taken out again. Each one is prepared, checked, then sent as a pull request of its own once the operator agrees.
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { diffTrees } from "./patches.mjs";
import { NEEDS_ACCESS, list, object, text } from "./schema.mjs";
import { asData, brief, stageRules } from "./writing.mjs";

export const FOLLOW_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "cannot"] },
  problem: brief,
  change: brief,
  effect: brief,
  watchOut: { ...list(brief), maxItems: 3 },
  functionalTests: list(object({ module: text, select: text })),
  commit: text,
  body: text,
  needsAccess: NEEDS_ACCESS,
  guards: list(object({ test: text, why: text })),
  replies: list(object({ number: { type: "integer" }, reply: text, needsYou: text })),
});

const NAME = ["-c", "user.name=XWiki software factory", "-c", "user.email=factory@localhost"];
/** What is at work, waits for the operator, or for a merge. */
export const isOpen = ({ state }) => !["merged", "closed", "dropped"].includes(state);

/** What the operator reads of one, in a few words. `wanted` are the changes that they agreed to after the merge. */
export const nameOf = ({ kind, branch, wanted }) => ({ backport: `the backport to ${branch}`,
  correction: wanted ? `the change of ${branch} that you asked for` : `the correction of ${branch}`,
  revert: `the revert on ${branch}` })[kind];

/**
 * The branch of its pull request: the one of a backport is named as the `xwiki-backport` skill does, and one that comes
 * `again` on the same branch has a name of its own.
 */
export const headOf = ({ kind, branch, number, again }, key) =>
  kind === "backport" ? `backport/${branch}/${key}${again ? `-${number}` : ""}` : `${key}-${kind}-${number}`;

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
  return { patch: await diffTrees(checkout, "HEAD", mine, runner), files: [...files], said: said.join("\n\n") };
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
  return `${await stageRules("follow")}\n${asData(facts)}`;
}

/** Whether two lists of changes give the same files. */
export const sameFiles = (some, others) => {
  const [a, b] = [some, others].map((list) => list.map(({ path, status, id }) => `${status} ${id} ${path}`).sort());
  return a.join("\n") === b.join("\n");
};

/** What of the `checks` is not simply right. */
export const doubtsOf = (checks) => checks.filter((one) => DOUBT.test(one));
const DOUBT = /^To look at|\bfails?\b|could not|not checked|second try/i;
/**
 * Whether a backport that is ready goes out without asking: the operator agreed to it in `text`, that of the pull
 * request of the fix, it is that very change, all its checks pass, and nothing was said of the fix since the merge.
 */
export function isAgreed(of, { text, talk }) {
  const { kind, branch, commits, again, asked, asMerged, answer, checks } = of;
  const [, listed = ""] = /^\* Backport on branches:(.*(?:\n[ \t]+.*)*)/m.exec(text ?? "") ?? [];
  const named = listed.split("\n").map((line) => line.replace(/^\s*\*/, "").replaceAll("`", "").trim());
  return kind === "backport" && named.includes(branch) && Boolean(asMerged) && !again && !asked?.length
    && commits.length === 1 && answer.watchOut.length === 0 && checks.length > 0
    && doubtsOf(checks).length === 0 && !talk?.said.some(({ merged }) => merged);
}

const CREDIT = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";

/** The texts of a revert that git did alone. `undone` names the pull request that it takes out. */
export const revertTexts = ({ first, noIssue, branch, undone, commits, build }) => ({
  outcome: "done", problem: "", needsAccess: [], watchOut: [], functionalTests: [],
  change: `Takes "${first}" out of ${branch} again, with its tests.`,
  effect: noIssue ? "The branch is as it was before." : "The reported bug is back. The issue must be opened again.",
  commit: `Revert "${first}"\n\n${commits.map((one) => `This reverts commit ${one}.`).join("\n")}\n`,
  body: `Reverts ${undone}: ${branch} is red since its merge${build ? ` (${build})` : ""}.\n\n${CREDIT}\n`,
});

const FUNCTIONAL = /^Functional test (\S+?)(:| passes| could not run)(.*)$/;
const NOT_RUN = /(?:^[*-] | )?\b(?:The f|[Ff])unctional tests? (?:was|were) not run\b.*?\.(?=\s+[^a-z\s]|\s*$)/gm;
const EXECUTED = /^(#+ Executed Tests) *\n+([^]*?)(?=\n\n#+ [A-Z]|$(?![^]))/m;

/**
 * `body` with what the factory's functional tests gave, from its `checks`: the session wrote it before they ran. The
 * same when it has them already.
 */
export function withTestsRun(body, checks) {
  const lines = checks.map((one) => FUNCTIONAL.exec(one)).filter(Boolean).map(([, select, verb, rest]) =>
    `* \`${select}\`${verb}${verb === " could not run" ? " locally." : rest}`);
  if (lines.length === 0 || body.includes(lines[0])) return body;
  return body.replace(EXECUTED, (all, heading, told) => [heading, "Functional tests, on this branch:", lines.join("\n"),
    told.replace(NOT_RUN, "").replace(/\n{3,}/g, "\n\n").trim()].filter(Boolean).join("\n\n"));
}

/** What is wrong with the commit message: git and the factory find what a commit is about from these words. */
export function problemWithFollow({ commit }, { kind, start, commits }) {
  if (kind === "revert" && !commit.startsWith(`Revert "${start}`)) {
    return `The commit message must start with \`Revert "${start}\`.`;
  }
  const needed = { backport: (one) => `(cherry picked from commit ${one})`,
    revert: (one) => `This reverts commit ${one}` }[kind];
  const missing = needed && commits.map(needed).find((line) => !commit.includes(line));
  return missing && `The commit message must have the line "${missing}".`;
}

/** Asks what to do with the answer to the comments on its pull request, that a person reads because of `why`. */
export function askAnswer({ term, key, of, why }) {
  const { number, corrected, answer: { replies } } = of;
  const what = [corrected && "the correction", replies.some(({ reply }) => reply.trim()) && "the replies"]
    .filter(Boolean).join(" and ");
  return term.ask(what ? `${key}: send ${what} on ${nameOf(of)}?`
    : `${key}: Claude would do nothing about the comments on ${nameOf(of)}. Is that right?`, {
    ...what ? { m: "send, then merge it once its checks pass", p: "send, and leave the merge to me" }
      : { m: "yes, merge it once its checks pass", p: "yes, and leave the merge to me" },
    s: "say what to change", x: "leave its comments to me", q: "decide later" },
  { view: "after", about: number, why: why.join(" "), what: {
    m: "It goes out under your name, and the factory merges the pull request when it is green.",
    p: "It goes out under your name, and the pull request stays open until you merge it.",
    s: "Claude prepares it again with what you say. Nothing goes out before you agree.",
    x: "Nothing goes out, and the factory does not merge it. You answer there, and merge it yourself." } });
}

/** Asks what to do with one that is ready. `take` gets the message to Claude, if any. Resolves to the choice. */
export function askFollow({ term, key, of, take, direct = false }) {
  return term.ask(`${key}: send ${nameOf(of)}?`, {
    ...direct ? { p: `put it on ${of.branch}` } : { m: "merge it once its checks pass", p: "leave the merge to me" },
    s: "say what to change", x: "drop it", d: "ask Claude",
    q: "decide later" },
  { view: "after", about: of.number, write: { choice: "d", take }, what: {
    d: "You ask or suggest something about the merged fix. This waits meanwhile.",
    m: "A pull request opens under your name, and the factory merges it when it is green.",
    p: direct ? `It is one commit on ${of.branch}, under your name, which everyone can read. No CI built it before.`
      : "A pull request opens under your name, and stays open until you merge it.",
    s: "Claude prepares it again with what you say. Nothing goes out before you agree.",
    x: "It is not made. You can still make it yourself." } });
}
