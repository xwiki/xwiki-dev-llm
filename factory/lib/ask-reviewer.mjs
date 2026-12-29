// The person that the operator asks to review the pull request before the factory merges it: who knows the code,
// whether GitHub can ask them, and what they answered.
import { gh } from "./pull-request.mjs";
import { isReleased } from "./paths.mjs";
import { run } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";

/** How many of the last changes of a file say who knows it, and how many files and people are looked at. */
const LAST = 20;
const MOST_FILES = 5;
const MOST_PEOPLE = 3;
const LOGIN = /^[a-z\d](?:-?[a-z\d]){0,38}$/i;

const same = (one, other) => one?.toLowerCase() === other?.toLowerCase();
export const day = (at) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** Why `login` cannot be asked to review a pull request of `repository`; undefined when they can. */
export async function whyNotAsk({ repository, login }, runner = run) {
  if (!LOGIN.test(login)) return `"${oneLine(login, 60)}" is not the name of a GitHub account.`;
  if (same(login, (await gh(["user"], {}, runner)).login)) return "The pull request is yours: ask someone else.";
  const { code, stderr } = await runner("gh", ["api", `repos/${repository}/collaborators/${login}`], {});
  if (code === 0) return undefined;
  if (!/HTTP 404/.test(stderr)) throw new Error(oneLine(stderr, 300));
  return `GitHub cannot ask ${login}: this account does not exist, or has no access to ${repository}.`;
}

/** A name as the trackers and git can both have it, whatever its accents and its case. */
const bare = (name) => name?.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

/**
 * Who wrote the last commits of the files that the `changes` modify, tests left out, as `{ login, why }`: those that
 * GitHub can ask. The `reporter` of the issue comes first, as they know what they expect, then who has the most
 * commits.
 */
export async function whoKnows({ repository, changes, reporter }, runner = run) {
  const paths = changes.filter((one) => one.status !== "A" && isReleased(one.path)).map(({ path }) => path)
    .slice(0, MOST_FILES);
  const commits = new Map();
  for (const path of paths) {
    const query = new URLSearchParams({ per_page: LAST, path });
    for (const one of await gh([`repos/${repository}/commits?${query}`], {}, runner)) commits.set(one.sha, one);
  }
  const people = new Map();
  for (const one of commits.values()) {
    const { login, type } = one.author ?? {};
    if (type === "User") people.set(login, [...people.get(login) ?? [], one]);
  }
  const what = paths.length === 1 ? paths[0].split("/").at(-1) : `the ${paths.length} changed files`;
  const found = [];
  const reported = (theirs) => Boolean(reporter)
    && theirs.some(({ commit }) => bare(commit.author.name) === bare(reporter));
  for (const [login, theirs] of [...people].sort(([, one], [, other]) =>
    reported(other) - reported(one) || other.length - one.length)) {
    if (found.length === MOST_PEOPLE) break;
    if (await whyNotAsk({ repository, login }, runner)) continue;
    const last = Math.max(...theirs.map(({ commit }) => Date.parse(commit.author.date)));
    found.push({ login, why: `${reported(theirs) ? "reported this issue, and made " : ""}${theirs.length} of the last ${
      commits.size} changes of ${what}, the last one on ${day(last)}` });
  }
  return found;
}

/** Asks `login` for a review: GitHub notifies them. Resolves to when it did, by its own clock. */
export async function askReview({ repository, number, login }, runner = run) {
  const pull = await gh([`repos/${repository}/pulls/${number}/requested_reviewers`, "--method", "POST", "--input", "-"],
    { input: JSON.stringify({ reviewers: [login] }) }, runner);
  if (!pull.requested_reviewers?.some((one) => same(one.login, login))) {
    throw new Error(`GitHub did not add ${login} to the reviewers`);
  }
  return pull.updated_at;
}

/**
 * Where the review that was `asked` of someone is: "approved", for the last commit of the pull request only, "waiting",
 * "changes" or "comments" once they answered something else, "older" when they approved another commit, "dismissed",
 * or "removed" when they are not asked any more.
 */
export function answerOf({ login, at }, { head, requested = [], reviews = [] }) {
  if (requested.some((one) => same(one, login))) return "waiting";
  const theirs = reviews.filter(({ author, state }) => same(author, login) && state !== "PENDING");
  // A comment changes nothing to what they decided before.
  const decided = theirs.findLast(({ state }) => state !== "COMMENTED");
  if (decided?.state === "APPROVED" && decided.commit === head) return "approved";
  if (!theirs.some((one) => at && Date.parse(one.at) >= Date.parse(at))) return "removed";
  return { APPROVED: "older", CHANGES_REQUESTED: "changes", DISMISSED: "dismissed" }[decided?.state] ?? "comments";
}

/** What the operator reads while the review is not an approval. */
export const ANSWERS = {
  // Asked `before` the factory took the pull request over, on a day that it does not know.
  waiting: ({ login, at, before }) => `waiting for the review of ${login}${before ? "" : `, asked on ${day(at)}`}`,
  changes: ({ login }) => `the review of ${login} asks for changes, and they have not approved it since`,
  comments: ({ login }) => `the review of ${login} has comments, and they have not approved it yet`,
  older: ({ login }) => `the approval of ${login} is for an older commit, not the last one`,
  dismissed: ({ login }) => `the review of ${login} was dismissed`,
  removed: ({ login }) => `the review of ${login} is not asked any more`,
};

/**
 * Has the operator choose who reviews the pull request, which is `open` already or not. Resolves to their login, or to
 * undefined when they ask nobody.
 */
export async function chooseReviewer({ term, key, repository, changes, open }, outside) {
  // Without it, the people are the same.
  const reporter = await outside.readReporter(key).catch(() => undefined);
  const known = await outside.whoKnows({ repository, changes, reporter }).catch(({ message }) => {
    term.say(`Who knows this code could not be read: ${oneLine(message)}`);
    return [];
  });
  for (;;) {
    for (const { login, why } of known) term.item(`${login}: ${why}`);
    term.block(`${open ? "" : "The pull request opens under your name. "}GitHub notifies the person that you choose, `
      + "in your name. Once they approved its last commit and its checks pass, the factory merges the pull request and "
      + "closes the issue. "
      + "What they write comes to you first, with a correction or a reply to agree to.");
    const choice = await term.ask(`${key}: who should review it?`,
      { ...Object.fromEntries(known.map(({ login }, i) => [i + 1, `ask ${login}`])), x: "someone else", b: "back" });
    if (choice !== "x" && !known[choice - 1]) return undefined;
    const login = known[choice - 1]?.login
      ?? (await term.line("\nTheir name on GitHub: ", { cancel: true }))?.trim().replace(/^@/, "");
    if (!login) continue;
    const refusal = await outside.whyNotAsk({ repository, login })
      .catch(({ message }) => `GitHub could not say whether ${login} can be asked: ${oneLine(message)}`);
    if (!refusal) return login;
    term.say(refusal);
  }
}
