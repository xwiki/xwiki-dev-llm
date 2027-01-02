// The pull requests that the operator talks about with Claude, followed until they are merged or closed. It is a
// question to GitHub, one for many of them, and no session: Claude only reads one again once something changed there.
import { partsOf } from "./entry.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";

/** How many pull requests one request asks for. */
const AT_ONCE = 20;
const STATE = `fragment about on PullRequest { title state isDraft url headRefOid mergeable
  author { login } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  comments(last: 50) { nodes { author { login __typename } createdAt } }
  reviews(last: 50) { nodes { author { login __typename } submittedAt } }
  decided: latestOpinionatedReviews(last: 50, writersOnly: true) {
    nodes { author { login } state commit { oid } } } }`;
const COMMITS = `commits(last: 100) { nodes { commit { message authors(first: 10) { nodes { name email
  user { login } } } } } }`;
const CHECKS = { SUCCESS: "green", FAILURE: "red", ERROR: "red" };

function toPull({ viewerPermission, pullRequest: pull }, me) {
  const { nodes: [last] } = pull.commits;
  const isTheirs = ({ author }) => author && author.login !== me && author.__typename !== "Bot";
  // The last word of each one who commits to the repository. GitHub's own verdict says nothing where the branch does
  // not require a review, nor of which commit it is about.
  const decided = pull.decided.nodes.map(({ author, state, commit }) =>
    ({ by: author?.login, state, on: commit?.oid }));
  const refusedBy = decided.filter(({ state }) => state === "CHANGES_REQUESTED").map(({ by }) => by);
  const approvedBy = (some) => decided.some(({ by, state, on }) => state === "APPROVED" && on === pull.headRefOid
    && some(by));
  const said = [...pull.comments.nodes.filter(isTheirs).map(({ author, createdAt: at }) => ({ by: author.login, at })),
    ...pull.reviews.nodes.filter((one) => isTheirs(one) && one.submittedAt)
      .map(({ author, submittedAt: at }) => ({ by: author.login, at }))];
  return { state: pull.state.toLowerCase(), title: pull.title, url: pull.url, draft: pull.isDraft,
    head: pull.headRefOid, author: pull.author?.login, own: pull.author?.login === me,
    conflict: pull.mergeable === "CONFLICTING", refused: refusedBy.length > 0, refusedByYou: refusedBy.includes(me),
    // Whether the last commit is approved, on GitHub or from here: by someone else, and by the operator.
    accepted: approvedBy((by) => by !== me), approved: approvedBy((by) => by === me),
    checks: last?.commit.statusCheckRollup ? CHECKS[last.commit.statusCheckRollup.state] ?? "running" : "none",
    mayPush: ["ADMIN", "MAINTAIN", "WRITE"].includes(viewerPermission),
    said: said.sort((one, other) => one.at.localeCompare(other.at)).slice(-20) };
}

/** Whether the author of `pull` can merge it: they then do, once it is approved. */
async function authorMerges(id, { author }, runner) {
  if (!author) return false;
  // Without an answer, the merge is for the operator: nothing else that was read is lost for it.
  const { permission } = await gh([`repos/${partsOf(id).repository}/collaborators/${encodeURIComponent(author)}`
    + "/permission"], {}, runner).catch(() => ({}));
  return ["admin", "write"].includes(permission);
}

/** Where the pull requests `ids` are now, by id. One that GitHub does not give is not there. */
export async function readPulls(ids, runner = run) {
  const found = {};
  for (let at = 0; at < ids.length; at += AT_ONCE) {
    const some = ids.slice(at, at + AT_ONCE);
    const asked = some.map((id, i) => {
      const { repository, number } = partsOf(id);
      const [owner, name] = repository.split("/");
      return `p${i}: repository(owner: "${owner}", name: "${name}") { viewerPermission
        pullRequest(number: ${number}) { ...about } }`;
    });
    const { stdout, stderr } = await runner("gh", ["api", "graphql", "-f",
      `query=query { viewer { login } ${asked.join("\n")} } ${STATE}`], {});
    // One that is gone makes `gh` fail, and the others are in the answer.
    let data;
    try {
      ({ data } = JSON.parse(stdout.toString()));
    } catch {
      // The error of `gh` says more.
    }
    if (!data?.viewer) throw new Error(`GitHub does not say where the pull requests are: ${String(stderr).trim()}`);
    some.forEach((id, i) => {
      if (data[`p${i}`]?.pullRequest) found[id] = toPull(data[`p${i}`], data.viewer.login);
    });
  }
  // It only matters once the operator has nothing else to do there.
  for (const [id, pull] of Object.entries(found)) {
    if (pull.state === "open" && pull.approved && !pull.own) pull.authorMerges = await authorMerges(id, pull, runner);
  }
  return found;
}

/**
 * The lines that credit, in the one commit of the merge, everyone who wrote the commits of the pull request `id`:
 * GitHub adds them only to its own message.
 */
export async function readCredits(id, runner = run) {
  const { repository, number } = partsOf(id);
  const [owner, name] = repository.split("/");
  const { code, stdout, stderr } = await runner("gh", ["api", "graphql", "-f", `query=query {
    repository(owner: "${owner}", name: "${name}") {
      pullRequest(number: ${number}) { author { login } ${COMMITS} } } }`], {});
  if (code !== 0) throw new Error(`GitHub does not say who wrote the commits: ${String(stderr).trim()}`);
  const { author, commits } = JSON.parse(stdout.toString()).data.repository.pullRequest;
  const people = commits.nodes.flatMap(({ commit: { message, authors } }) => [
    // GitHub makes the author of the pull request that of the commit.
    ...authors.nodes.filter(({ user }) => !user || user.login !== author?.login),
    ...[...message.matchAll(/^co-authored-by: *(.+?) *<(.+?)>/gim)].map(([, one, email]) => ({ name: one, email }))]);
  const own = new Set(commits.nodes.flatMap(({ commit: { authors } }) => authors.nodes)
    .filter(({ user }) => user && user.login === author?.login).map(({ email }) => email));
  const known = new Map(people.filter(({ email }) => !own.has(email)).map((one) => [one.email.toLowerCase(), one]));
  return [...known.values()].map((one) => `Co-authored-by: ${one.name} <${one.email}>`);
}

/** The commits that the operator and Claude know of: what it read, and what they sent since. */
const knownHeads = ({ code }, read) => [read?.head, code?.sent?.split("/").at(-1)].filter(Boolean);

/** What others did on `pull` since Claude `read` it; undefined when they did nothing. */
export function newsOf(work, pull, read) {
  const since = work.readAt ?? work.rounds.at(-1).at;
  const words = pull.said.filter(({ at }) => Date.parse(at) > Date.parse(since));
  const heads = knownHeads(work, read);
  const commits = heads.length > 0 && !heads.includes(pull.head);
  // The author has to correct the others.
  const broken = pull.checks === "red" && pull.head === work.code?.sent?.split("/").at(-1) && work.broken !== pull.head;
  if (words.length === 0 && !commits && !broken) return undefined;
  const people = [...new Set(words.map(({ by }) => by))].join(" and ");
  return { key: [pull.head, words.at(-1)?.at, broken && "red"].filter(Boolean).join(" "),
    says: [commits && "new commits", people && `${people} wrote there`,
      broken && "its checks fail since your change"].filter(Boolean).join(", ") };
}

const DAY = 24 * 3_600_000;

/** Why the operator cannot merge `pull` from here now; undefined when they can. */
export function whyNotMerge(pull, isApproved) {
  if (pull.state !== "open") return `it is ${pull.state}`;
  if (!pull.mayPush) return "you do not commit to its repository";
  if (pull.draft) return "it is a draft";
  if (pull.conflict) return "it has conflicts";
  if (pull.checks === "red") return "its checks fail";
  if (pull.checks === "running") return "its checks are under way";
  if (pull.refusedByYou) return "you asked for changes in your last review";
  if (pull.refused) return "a reviewer asks for changes";
  if (!isApproved) return pull.own ? "nobody approved it as it is now" : "you did not approve it as it is now";
  return undefined;
}

/** Whether the operator approved `pull` as it is, or someone else when it is their own. */
export const isAccepted = ({ approved }, pull) => pull.own ? pull.accepted
  : pull.approved || approved?.head === pull.head;

/** What the page and the card say of the pull request of `work`; undefined before the factory looked at it. */
export function watchOf({ id, at, watch, approved, rounds }, { remindDays }, now) {
  if (!watch?.pull) return undefined;
  const { pull, news, waits, declined } = watch;
  const last = Math.max(Date.parse(at), ...pull.said.map((one) => Date.parse(one.at)));
  const days = Math.floor((now - last) / DAY);
  const accepted = isAccepted({ approved }, pull);
  const why = whyNotMerge(pull, accepted);
  const { squash } = rounds.findLast(({ answer }) => answer?.squash?.title)?.answer ?? {};
  const { number } = partsOf(id);
  const title = squash?.title || pull.title;
  // The operator can ask something more once it is over.
  const goesOn = pull.state !== "open" && rounds.at(-1).at > (watch.over ?? watch.at);
  return { state: pull.state, goesOn, url: pull.url, author: pull.author, own: pull.own, checks: pull.checks,
    conflict: pull.conflict, draft: pull.draft, accepted, at: watch.at, news: news?.says, waits,
    since: approved?.head === pull.head && approved.from
      ? `${pull.url.replace(/\/pull\/.*/, "")}/compare/${approved.from}...${pull.head}` : undefined,
    whyNot: why, canMerge: !why, authorMerges: pull.authorMerges, declined: declined === pull.head,
    silent: days >= remindDays ? days : undefined,
    commit: { title: title.includes(`#${number}`) ? title : `${title} (#${number})`, body: squash?.body ?? "" } };
}
