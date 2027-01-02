// The pull request once it is open: its checks and comments, why a check is red, and what is sent there.
import { diagnose } from "../../xwiki/skills/xwiki-ci-check/tools/lib/logs.mjs";
import { CI, buildSummaries, outcomes, testResults } from "../../xwiki/scripts/jenkins.mjs";
import { git } from "./sandbox.mjs";
import { CREDIT } from "./writing.mjs";
import { run } from "./sbx.mjs";
import { plain } from "./text.mjs";

const MAX_TESTS = 20;

/** What the GitHub API answers. */
export async function gh(args, options, runner) {
  const { code, stdout, stderr } = await runner("gh", ["api", ...args], options ?? {});
  if (code !== 0) throw new Error(`gh api ${args[0]} failed: ${stderr.trim()}`);
  return JSON.parse(stdout.toString());
}

/** The number of the pull request at `url`. */
export const numberOf = (url) => Number(/\/pull\/(\d+)$/.exec(url)[1]);

/** The checks of a commit. `state` is "pending", "green" or "red", and `url` changes with each try of a check. */
export function readChecks({ statuses = [] }, { check_runs: runs = [] }) {
  const ofStatus = { success: "green", pending: "pending" };
  return [
    ...statuses.map(({ context, state, target_url: url, description }) =>
      ({ name: context, state: ofStatus[state] ?? "red", url, detail: description ?? "" })),
    ...runs.map(({ name, status, conclusion, html_url: url, output }) => {
      const ended = ["success", "neutral", "skipped"].includes(conclusion) ? "green" : "red";
      return { name, state: status === "completed" ? ended : "pending", url,
        detail: [output?.title, output?.summary].filter(Boolean).join("\n") };
    }),
  ];
}

/** The comments of a pull request, whatever GitHub calls them. An approval without a word is not one. */
export function readComments({ comments, inline, reviews }) {
  // GitHub also gives a `url`, that of its API.
  const one = (kind, { id, user, body, html_url: url, ...more }) =>
    ({ ...more, id: `${kind}-${id}`, author: user?.login ?? "ghost", body, url });
  const rootOf = (comment) => comment.in_reply_to_id ?? comment.id;
  // What a thread says before a comment is what that comment answers.
  const before = (comment) => inline.filter((other) => rootOf(other) === rootOf(comment) && other.id < comment.id)
    .map(({ user, body }) => ({ author: user?.login ?? "ghost", body }));
  return [
    ...comments.map((comment) => one("comment", comment)),
    ...reviews.map((review) => one("review", review)),
    ...inline.map((comment) => ({ ...one("inline", comment), path: comment.path,
      line: comment.line ?? comment.original_line, code: comment.diff_hunk,
      thread: rootOf(comment), answered: before(comment).map(({ author }) => author),
      answers: before(comment).map(({ author, body }) => `${author}: ${body}`).join("\n\n") || undefined })),
  ].filter(({ body }) => body?.trim())
    .map(({ id, author, body, url, path, line, code, thread, answers, answered = [] }) =>
      ({ id, author, body, url, path, line, code, thread, answers, answered }));
}

const words = (text) => text.replace(/\s+/g, " ").trim();

/** Who wrote what `body` quotes, among `others`; undefined when it quotes none of them. */
function quoted(body, others) {
  const lines = body.split("\n").map((line) => /^\s*>[\s>]*(.*)$/.exec(line)?.[1]).filter(Boolean).map(words)
    .filter(Boolean);
  return others.find((other) => lines.some((line) => words(other.body).includes(line)))?.author;
}

/**
 * The state of a pull request. Anyone can write there, so a comment has an `outsider` when it holds the words of
 * someone who may not commit to the repository: its author, or one it quotes or answers.
 */
export async function readPullRequest({ repository, number }, runner = run) {
  const all = async (path) => (await gh([`repos/${repository}/${path}?per_page=100`, "--paginate", "--slurp"],
    {}, runner)).flat();
  const [pull, comments, inline, reviews] = await Promise.all([
    gh([`repos/${repository}/pulls/${number}`], {}, runner), all(`issues/${number}/comments`),
    all(`pulls/${number}/comments`), all(`pulls/${number}/reviews`),
  ]);
  const head = pull.head.sha;
  const [status, runs] = await Promise.all([
    gh([`repos/${repository}/commits/${head}/status?per_page=100`], {}, runner),
    gh([`repos/${repository}/commits/${head}/check-runs?per_page=100`], {}, runner),
  ]);
  const found = readComments({ comments, inline, reviews });
  const people = new Set(found.flatMap(({ author, answered }) => [author, ...answered]));
  const trusted = new Map(await Promise.all([...people].map(async (author) => {
    const { permission } = await gh([`repos/${repository}/collaborators/${encodeURIComponent(author)}/permission`],
      {}, runner).catch((error) => {
      // Taken for an outsider, a committer would be ignored for good. The caller reads it again later.
      if (/rate limit/i.test(error.message) || !/HTTP 40[34]/.test(error.message)) throw error;
      return {};
    });
    return [author, ["admin", "write"].includes(permission)];
  })));
  const outsiders = found.filter(({ author }) => !trusted.get(author));
  const reports = new Set(comments.filter(({ user }) => user?.type === "Bot").map(({ id }) => `comment-${id}`));
  return {
    state: pull.merged_at ? "merged" : pull.state, head,
    merge: pull.merged_at ? { commit: pull.merge_commit_sha, base: pull.base.ref, at: pull.merged_at } : undefined,
    // GitHub says nothing of it while it tries the merge.
    conflict: pull.mergeable === false,
    base: pull.base.ref, checks: readChecks(status, runs),
    // Who is asked for a review, and what each review decided, the oldest first.
    requested: (pull.requested_reviewers ?? []).map(({ login }) => login),
    teams: (pull.requested_teams ?? []).map(({ name }) => name),
    reviews: reviews.map(({ user, state, commit_id: commit, submitted_at: at }) =>
      ({ author: user?.login, state, commit, at })),
    // What an application reports below the pull request is in its check too. What one writes on the code counts.
    comments: found.filter(({ id }) => !reports.has(id)).map(({ answered, ...comment }) => ({ ...comment,
      outsider: [comment.author, ...answered].find((one) => !trusted.get(one)) ?? quoted(comment.body, outsiders) })),
  };
}

/** The builds of Jenkins behind a check: the one it reports, and the job of the branch `base`. */
export function jenkinsBuild(url, base) {
  const found = new RegExp(`^(${CI}(?:/job/[^/?#]+)+)/job/[^/?#]+/(\\d+)/`).exec(url ?? "");
  if (!found) return undefined;
  const build = /^(.*\/\d+)\//.exec(url)[1];
  return { build, base: `${found[1]}/job/${encodeURIComponent(base)}` };
}

const jenkins = { testResults, diagnose, buildSummaries, outcomes };

/**
 * Why a check is red. `everywhere` is true when only tests fail and each of them also failed in one of the last builds
 * of the main branch: the pull request is then not the cause.
 */
export async function explainCheck(check, base, reader = jenkins) {
  const builds = jenkinsBuild(check.url, base);
  if (!builds) return { summary: plain(check.detail, 3000), tests: [], everywhere: false };
  const [results, recent] = await Promise.all([reader.testResults(builds.build),
    reader.buildSummaries(builds.base, 5)]);
  const failed = [...results.values()].filter((test) => test.failed.size > 0);
  // A build where only tests fail is unstable: in another one something else broke too, which no test tells.
  const [, job, own] = /^(.*)\/(\d+)$/.exec(builds.build);
  const broke = failed.length === 0 || (await reader.buildSummaries(job, 20))
    .find(({ number }) => number === Number(own))?.result !== "UNSTABLE";
  const known = await Promise.all(recent.filter(({ building, totalCount }) => !building && totalCount !== null)
    .slice(0, 3).map(({ number }) => reader.outcomes(`${builds.base}/${number}`)));
  const tests = failed.map(({ id, detail, cause }) => ({ test: id, message: plain(detail, 500), cause: cause ?? "",
    alsoFailsOnMain: known.some((outcome) => outcome.failed.has(id)) }));
  const cause = broke ? await reader.diagnose(builds.build) : undefined;
  return {
    tests: tests.slice(0, MAX_TESTS), failing: tests.length,
    everywhere: !broke && tests.every(({ alsoFailsOnMain }) => alsoFailsOnMain),
    summary: cause ? plain([cause.kind, cause.stage, ...cause.evidence].filter(Boolean).join("\n"), 3000) : "",
    mainBranch: recent.map(({ number, result }) => `${number}: ${result ?? "running"}`).join(", "),
  };
}

/**
 * Adds a commit to the branch, only if its last one is still `previous`, or one of the `earlier` commits, which this
 * one replaces: a run can be stopped once it sent it, and the operator then change its message. `remote` is where the
 * branch is.
 */
export async function pushCommit({ checkout, branch, commit, previous, earlier = [], remote = "origin" },
  runner = run) {
  const found = (await git(checkout, ["ls-remote", remote, `refs/heads/${branch}`], {}, runner)).toString();
  const there = found.split(/\s/)[0];
  if (there === commit) return;
  if (there !== previous && !earlier.includes(there)) {
    throw new Error(`The branch ${branch} changed meanwhile: nothing was sent`);
  }
  await git(checkout, ["push", "--quiet", `--force-with-lease=refs/heads/${branch}:${there}`, remote,
    `${commit}:refs/heads/${branch}`], { timeout: 300_000 }, runner);
}

/** Whether GitHub refused an answer for good: its comment was deleted, or nobody can write there any more. */
export const isRefused = ({ message }) => /HTTP (403|404|410)/.test(message) && !/rate limit/i.test(message);

/**
 * Merges the pull request as one commit, only if its last commit is still `commit`, and deletes its branch. GitHub
 * writes the message of that commit unless `title` and `body` are given.
 */
export async function mergePullRequest({ repository, number, commit, title, body }, runner = run) {
  const { code, stderr } = await runner("gh", ["pr", "merge", String(number), "--repo", repository, "--squash",
    "--delete-branch", "--match-head-commit", commit, ...title ? ["--subject", title, "--body", body] : []], {});
  if (code !== 0) throw new Error(`gh pr merge failed: ${stderr.toString().trim()}`);
}

/**
 * Answers a comment, in its thread when it is on a line. Resolves to the reply's id, as readComments gives it. `known`
 * are those of the comments that the run knows: one with the same words that is not there is this reply, sent already.
 */
export async function sendReply({ repository, number, comment, text, known = [] }, runner = run) {
  const inline = comment.thread !== undefined;
  const path = inline ? `pulls/${number}/comments/${comment.thread}/replies` : `issues/${number}/comments`;
  const [quoted] = comment.body.trim().split(/\r?\n/);
  const body = `${inline ? "" : `> ${quoted}\n\n`}${text.trim()}\n\n${CREDIT}`;
  const idOf = ({ id }) => `${inline ? "inline" : "comment"}-${id}`;
  // A run stopped before it kept the reply finds it there.
  const all = (await gh([`repos/${repository}/${inline ? "pulls" : "issues"}/${number}/comments?per_page=100`,
    "--paginate", "--slurp"], {}, runner)).flat();
  const there = all.find((one) => !known.includes(idOf(one)) && one.body?.replace(/\r\n/g, "\n").trim() === body
    && (!inline || one.in_reply_to_id === comment.thread));
  return idOf(there ?? await gh([`repos/${repository}/${path}`, "--method", "POST", "--input", "-"],
    { input: JSON.stringify({ body }) }, runner));
}
