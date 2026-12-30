// An open pull request of the operator that the factory takes over: its change is where the fix starts, and what the
// factory adds goes out as a commit on it.
import { writeFile } from "node:fs/promises";
import { answerOf } from "./ask-reviewer.mjs";
import { partsOf } from "./entry.mjs";
import { NOTHING_TO_REPRODUCE } from "./feature.mjs";
import { diffTrees, withIndex } from "./patches.mjs";
import { isPom, isReleased } from "./paths.mjs";
import { MISC, keyWithout } from "./no-issue.mjs";
import { gh } from "./pull-request.mjs";
import { PROOF_TESTS } from "./reproduce.mjs";
import { keepHandled } from "./respond.mjs";
import { hash } from "./review.mjs";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { list, object, text } from "./schema.mjs";
import { TRIAGE_ANSWER } from "./triage.mjs";
import { silencedIn } from "./verify.mjs";
import { brief } from "./writing.mjs";

/** What the Triage says of the pull request too: with it, only builds are needed when nothing is to be corrected. */
export const TAKEN_ANSWER = object({ ...TRIAGE_ANSWER.properties, pull: object({
  change: brief, effect: brief, approach: text, proof: PROOF_TESTS, functionalTests: list(object({ module: text,
    select: text })), noFunctionalTest: text, missing: brief,
  mistake: object({ path: text, from: text, to: text, why: text }) }) });

/**
 * Why the factory cannot finish a pull request whose issue asks for `work`: an issue that only asks for tests has
 * nothing else to change, and any other needs more. Undefined when it can. `code` is whether it changes more than
 * tests, which a record without it did.
 */
export function problemWithTaken(work, { code = true, noIssue = false }) {
  if (work === "test") return code ? "The issue only asks for tests, and the pull request also changes other code: the "
    + "factory cannot prove both." : undefined;
  return code || noIssue ? undefined : "The pull request only has tests, and the issue asks for more than tests.";
}

/**
 * The pull request `id`, such as `gh:x/y#1`, that the operator wants on the board: `{ key, repository, number, url,
 * branch, head, author, code, body }`, where `key` is the issue that its title starts with, and `code` whether it
 * changes more than tests. One without an issue also has `noIssue`, and its `title`. Fails with why the factory cannot
 * take it.
 */
export async function readTaken(id, runner = run) {
  const { repository, number } = partsOf(id);
  if (!repository) throw new Error("It is not a pull request.");
  const [pull, me] = await Promise.all([gh([`repos/${repository}/pulls/${number}`], {}, runner),
    gh(["user"], {}, runner)]);
  const { title, body, html_url: url, user, base, head } = pull;
  const noIssue = MISC.test(title);
  const key = noIssue ? keyWithout(number) : /^([A-Z][A-Z0-9]*-\d+)\s*:/.exec(title)?.[1];
  const problem = [
    // What the factory does with it can be read by everyone.
    [base.repo.private !== false, "The factory does not take a private pull request."],
    [pull.state !== "open", "It is not open any more."],
    [pull.draft, "It is a draft: mark it as ready for review first."],
    [user?.login !== me.login, `It is the pull request of ${user?.login}: the factory only takes yours.`],
    [head.repo?.full_name !== repository, "Its branch is in a fork: the factory only sends to the repository itself."],
    [base.ref !== base.repo.default_branch, `It goes into ${base.ref}: the factory starts from ${
      base.repo.default_branch}, and makes the backports after the merge.`],
    [!key, "Its title starts with neither the key of an issue nor `[Misc]`."],
  ].find(([applies]) => applies);
  if (problem) throw new Error(problem[1]);
  const files = (await gh([`repos/${repository}/pulls/${number}/files?per_page=100`, "--paginate", "--slurp"], {},
    runner)).flat();
  return { key, repository, number, url, branch: head.ref, head: head.sha, author: me.login,
    code: files.some(({ filename }) => isReleased(filename) && !isPom(filename)), body: body ?? "",
    ...noIssue && { noIssue, title } };
}

/** Keeps in a new run that it takes over the pull request `taken`. Its text is what a reader of the fix is shown. */
export async function takeOver({ data, path, save }, { body, ...taken }) {
  data.taken = taken.noIssue ? { ...taken, body } : taken;
  await writeFile(path("pull-request.md"), `${body.trimEnd()}\n`);
  await save();
}

/**
 * The change of the commit `head` with the test `proof`, on `onto`, the commit checked out in `checkout`: `{ onto,
 * pull, start, files }`, the patch of the pull request there, the one with the test too, and the files that hold
 * conflicts.
 */
export async function joinPull({ checkout, head, proof }, runner = run) {
  await git(checkout, ["fetch", "--quiet", "--no-tags", "origin", head], { timeout: 600_000 }, runner);
  const text = async (args) => (await git(checkout, args, {}, runner)).toString().trim();
  const onto = await text(["rev-parse", "HEAD"]);
  const merge = async (one, other) => {
    const { code, stdout, stderr } = await runner("git", ["merge-tree", "--write-tree", "--name-only", one, other],
      { cwd: checkout });
    if (code > 1) throw new Error(`git could not merge the pull request: ${stderr.toString().trim()}`);
    const [tree, ...files] = stdout.toString().trim().split("\n\n")[0].split("\n");
    return { tree, files: code === 1 ? files : [] };
  };
  const commit = (tree) => text(["-c", "user.name=XWiki software factory", "-c", "user.email=factory@localhost",
    "commit-tree", "-p", onto, "-m", "Part", tree]);
  const pull = await merge(onto, head);
  const start = proof.length === 0 ? pull : await merge(await commit(pull.tree), await commit(
    await withIndex(checkout, async (index) => {
      await index.put(onto, proof);
      return index.tree();
    }, runner)));
  return { onto, pull: await diffTrees(checkout, onto, pull.tree, runner),
    start: await diffTrees(checkout, onto, start.tree, runner), files: [...new Set([...pull.files, ...start.files])] };
}

/** Has the first fix of the run start from the pull request. Resolves to what joinPull() gives. */
export async function startFromPull({ path, data }, proof, outside) {
  const joined = await outside.joinPull({ checkout: path("checkout"), head: data.taken.head, proof });
  if (joined.pull.length === 0) throw new Error("The main branch has all that the pull request changes already.");
  Object.assign(data.taken, { patch: hash(joined.pull), silences: silencedIn(joined.pull) });
  return joined;
}

/** Whether the fix with this id is the pull request that was taken over, unchanged: nothing is to send then. */
export const isAsItWas = ({ taken, publish }, fixId) => !publish?.sent && taken?.patch === fixId;

/** What the Reproduce stage gives without a session, when the `tests` of the pull request prove the bug. */
export const provenBy = ({ pull: { proof }, problem }, red) => ({ checked: red, answer: {
  ...NOTHING_TO_REPRODUCE.result.answer, tests: proof, scenario: "The tests of the pull request do it.",
  result: problem } });

/** What the Reproduce stage gives without a session, when the tests of the pull request catch the mistake. */
export const caughtIn = ({ pull: { proof, change, effect, mistake }, watchOut }, checked) => ({ checked, answer: {
  ...NOTHING_TO_REPRODUCE.result.answer, tests: proof, scenario: change, result: effect, why: mistake.why,
  watchOut } });

/** What the author of a fix would say of the pull request, from the answer of the Triage. */
export const asAuthor = ({ pull: { change, effect, approach, functionalTests, noFunctionalTest }, background, picture,
  tier, watchOut }) => ({ outcome: "done", problem: "", background, picture, change, effect, approach, functionalTests,
  noFunctionalTest, tier, watchOut, changedTests: [], guards: [], proof: [], otherDefects: "", affects: "", design: "",
  replies: [], needsAccess: [] });

/** Whether the operator `me` wrote `comment`, or something after it in the same place: it needs no answer then. */
const isAnswered = (me, all) => (comment, at) => {
  const placeOf = ({ id, thread }) => thread ?? id.split("-")[0];
  return all.slice(at).some((other) => other.author === me && placeOf(other) === placeOf(comment));
};

/** Who must still approve the pull request: the operator asked them before, or they asked for changes. */
function reviewersOf({ requested, reviews }, now) {
  const decided = new Map(reviews.filter(({ state }) => ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(state))
    .map((review) => [review.author, review]));
  return [...requested.map((login) => ({ login, at: new Date(now).toISOString(), before: true })),
    ...[...decided.values()].filter(({ author, state }) => state === "CHANGES_REQUESTED" && !requested.includes(author))
      .map(({ author, at }) => ({ login: author, at }))];
}

/** Why the pull request waits for someone besides the reviewer that the run asked; undefined when it does not. */
export function waitsForOthers({ taken }, pull) {
  if (!taken?.others) return undefined;
  // Only what they decided matters, whenever that was.
  const at = new Date(0).toISOString();
  const left = [...taken.others.filter((login) =>
    ["waiting", "changes", "comments", "older"].includes(answerOf({ login, at }, pull))),
  ...(pull.teams ?? []).map((name) => `the team ${name}`)];
  return left.length > 0 ? `${left.join(" and ")} must still approve its last commit` : undefined;
}

/**
 * Has the approved `fix`, whose id is `fixId`, go out on the pull request. Resolves to why it cannot, if so. Nothing is
 * to send when the factory changed nothing in it.
 */
export async function adopt(record, { fix, fixId }, outside) {
  const { data, path } = record;
  const { repository, number, url, branch, head, author } = data.taken;
  const now = await outside.readPullRequest({ repository, number });
  // The run can have stopped right after it sent its own, which someone then merged.
  const isIn = now.state !== "open" && now.head === data.publish?.commit && data.publish.of === fixId;
  if (now.state !== "open" && !isIn) return "over";
  if (now.head !== head && now.head !== data.publish?.commit) {
    return "The pull request got other commits since the factory took it. Take the issue off the board, then take the "
      + "pull request again.";
  }
  const checkout = path("checkout");
  const { pull } = await outside.joinPull({ checkout, head, proof: Buffer.alloc(0) });
  data.publish = { ...data.publish, url, branch, commits: isIn ? [head, now.head] : [head] };
  if (!data.respond) {
    data.respond = { rounds: {} };
    keepHandled(data.respond, now.comments.filter(isAnswered(author, now.comments)));
  }
  const reviewers = reviewersOf(now, outside.now());
  if (reviewers.length > 0) data.asked ??= { ...reviewers[0], commit: head };
  data.taken.others = reviewers.map(({ login }) => login).filter((login) => login !== data.asked.login);
  if (isIn || (await outside.comparePatches(checkout, "HEAD", pull, fix)).length === 0) {
    const { fix: { result }, sum, reproduce } = data.stages;
    Object.assign(data.publish, { fix: fixId, sent: fixId,
      about: structuredClone({ fix: result, sum, reproduce: reproduce?.result }) });
    if (data.asked?.merge) data.review.approved.merge = true;
  }
  await record.save();
  return undefined;
}
