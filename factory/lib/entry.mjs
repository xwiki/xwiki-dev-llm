// What an entry of "Waiting for you" says now, and what the operator answers there: a pull request, an issue, a topic
// of the forum. One that not everyone can read is `private`: no session that reads the web may get it.
import { postReply, readTopic } from "./forum.mjs";
import { gh, readChecks, readComments, readPullRequest, sendReply } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { issueUrl, trackers } from "./trackers.mjs";
import { CREDIT } from "./writing.mjs";

/** What the id of a step names: `gh:x/y#1`, `jira:BLOG-1`, `op:DA-1` or `forum:12`. */
export function partsOf(id) {
  const [, site, name, number] = /^(gh|jira|op|forum):([\w./-]+?)(?:#(\d+))?$/.exec(id) ?? [];
  if (site === "gh" && number && /^[\w.-]+\/[\w.-]+$/.test(name)) return { repository: name, number: Number(number) };
  if (site === "forum" && /^\d+$/.test(name)) return { topic: Number(name) };
  if ((site === "jira" || site === "op") && /^[A-Z][A-Z0-9]*-\d+$/.test(name)) return { key: name };
  throw new Error(`The factory cannot work on ${id}.`);
}

/** The name of a file as git writes it in a diff: in quotes with its bytes, or with a tab at its end after a space. */
function nameIn(text) {
  if (!text.startsWith('"')) return text.replace(/\t$/, "");
  const plain = text.slice(1, text.lastIndexOf('"')).replace(/\\([0-7]{3}|.)/g, (_, one) =>
    one.length === 3 ? String.fromCharCode(Number.parseInt(one, 8)) : { t: "\t", n: "\n" }[one] ?? one);
  return Buffer.from(plain, "latin1").toString();
}

/** The lines of each file that `diff` shows on its right side: GitHub takes a comment on these only. */
export function linesOf(diff) {
  const files = {};
  let lines;
  let at = 0;
  let left = 0;
  for (const line of diff.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      at = Number(hunk[1]);
      left = Number(hunk[2] ?? 1);
    } else if (left === 0 && line.startsWith("+++ ")) {
      const path = /^b\/(.+)$/s.exec(nameIn(line.slice(4)))?.[1];
      lines = path && (files[path] = []);
    } else if (left > 0 && (line.startsWith("+") || line.startsWith(" "))) {
      lines?.push(at);
      at += 1;
      left -= 1;
    }
  }
  return files;
}

const CONVERSATION = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {
  pullRequest(number: $number) { comments(last: 100) { nodes { id: databaseId
    user: author { login type: __typename } body html_url: url } } } } }`;

/**
 * What readPullRequest() says that matters here, for a private repository. In the private fork of a security advisory,
 * GitHub answers "not found" for the conversation and the checks: the first is read in another way.
 */
async function readPrivate({ repository, number }, about, runner) {
  const [owner, name] = repository.split("/");
  const all = async (path) => (await gh([`repos/${repository}/pulls/${number}/${path}?per_page=100`, "--paginate",
    "--slurp"], {}, runner)).flat();
  const check = (path) => gh([`repos/${repository}/commits/${about.head.sha}/${path}?per_page=100`], {}, runner)
    .catch((error) => {
      if (/HTTP 404/.test(error.message)) return {};
      throw error;
    });
  const [inline, reviews, said, status, runs] = await Promise.all([all("comments"), all("reviews"),
    gh(["graphql", "-f", `query=${CONVERSATION}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F",
      `number=${number}`], {}, runner), check("status"), check("check-runs")]);
  return { state: about.merged_at ? "merged" : about.state, head: about.head.sha, conflict: about.mergeable === false,
    base: about.base.ref, checks: readChecks(status, runs),
    requested: (about.requested_reviewers ?? []).map(({ login }) => login),
    reviews: reviews.map(({ user, state, submitted_at: at }) => ({ author: user?.login, state, at })),
    // What an application reports there is in its check too.
    comments: readComments({ inline, reviews, comments: said.data.repository.pullRequest.comments.nodes
      .filter(({ user }) => user?.type !== "Bot") })
      .map(({ answered, ...comment }) => comment) };
}

async function readPull({ repository, number }, runner) {
  const [about, home, diff] = await Promise.all([gh([`repos/${repository}/pulls/${number}`], {}, runner),
    gh([`repos/${repository}`], {}, runner),
    runner("gh", ["api", "-H", "Accept: application/vnd.github.diff", `repos/${repository}/pulls/${number}`], {})]);
  const { title, body, user, draft, html_url: url } = about;
  const from = about.head.repo?.full_name;
  // What the pull request says of it is wrong for the private fork of an advisory: "public".
  const secret = home.private !== false;
  const now = await (secret ? readPrivate({ repository, number }, about, runner)
    : readPullRequest({ repository, number }, runner));
  const mayPush = (one) => Boolean(one?.permissions?.push);
  // Its author can let those who commit to the repository push to a fork, which is otherwise only for its owner.
  const canPush = !secret && Boolean(from) && (from === repository || about.maintainer_can_modify ? mayPush(home)
    : mayPush(await gh([`repos/${from}`], {}, runner)));
  // Who commits to the repository can change the text of any of its pull requests, and an author that of their own.
  const canEdit = !secret && (mayPush(home) || user?.login === await readAccount(runner));
  const checks = now.checks.map(({ name, state, detail }) => ({ name, state, ...state === "red" && { detail } }));
  return { ...secret && { private: true }, url, title, author: user?.login, body: body ?? "", draft,
    state: now.state, base: now.base, branch: about.head.ref, from, canPush, canEdit,
    head: now.head,
    conflict: now.conflict, requested: now.requested,
    reviews: now.reviews, checks,
    comments: now.comments.map(({ code, answers, outsider, ...comment }) => comment),
    // GitHub refuses the diff of a very large one: its review then has no comment on a line.
    lines: diff.code === 0 ? linesOf(diff.stdout.toString()) : {} };
}

/** What the step `id` says now. It fails for an issue or a topic that only some can read. */
export async function readEntry(id, { runner = run, topic = readTopic, issue = trackers.readIssue } = {}) {
  const { repository, number, key, topic: of } = partsOf(id);
  if (repository) return { id, kind: "pull request", ...await readPull({ repository, number }, runner) };
  if (of) return { id, kind: "topic", ...await topic(of) };
  const found = await issue(key);
  if (!found || found.restricted) throw new Error(`Not everyone can read ${key}: the factory does not work on it.`);
  return { id, kind: "issue", url: issueUrl(key), ...found };
}

/** The name of the operator on GitHub. */
export const readAccount = async (runner = run) => (await gh(["user"], {}, runner)).login;

const KINDS = { "pull request": "pr", topic: "topic", issue: "issue" };
/** The entry as a step of what waits for the operator, where `what` says what there is to do. */
export const stepOf = ({ id, kind, url }, what) => ({ id, kind: KINDS[kind], url, what, notes: [],
  label: id.startsWith("forum:") ? id.replace(":", " ") : id.split(/[:/]/).at(-1) });

/**
 * What the daily close would say of the step `id`, which the operator named by its address. It fails when it cannot
 * be read.
 */
export async function nameEntry(id, sources = {}) {
  const entry = await readEntry(id, sources);
  const { kind, title, author, private: known } = entry;
  const theirs = kind === "pull request" && author !== await readAccount(sources.runner);
  return { title, ...known && { private: true }, theirs, steps: [stepOf(entry, "you started on it")] };
}

const signed = (text) => `${text.trim()}\n\n${CREDIT}`;
/** An error that says for sure that nothing was posted. */
const refused = (error) => Object.assign(error, { refused: error.refused ?? /\(HTTP 4\d\d\)/.test(error.message) });

/**
 * Posts, under the name of the operator, a review of the pull request `entry`: the texts with a `path` on their lines,
 * and the others above them. It decides nothing: see approvePull(). Resolves to its address.
 */
export async function postReview(entry, texts, runner = run) {
  const { repository, number } = partsOf(entry.id);
  const general = texts.filter(({ path }) => !path).map(({ text }) => text.trim()).join("\n\n");
  const comments = texts.filter(({ path }) => path).map(({ path, line, text }) =>
    ({ path, line, side: "RIGHT", body: text.trim() }));
  const post = (path, body) => gh([`repos/${repository}/${path}`, "--method", "POST", "--input", "-"],
    { input: JSON.stringify(body) }, runner).catch((error) => {
    throw refused(error);
  });
  // In the private fork of a security advisory, GitHub only takes reviews.
  const { html_url: url } = comments.length === 0 && !entry.private
    ? await post(`issues/${number}/comments`, { body: signed(general) })
    : await post(`pulls/${number}/reviews`, { commit_id: entry.head, event: "COMMENT",
      body: signed(general), comments });
  return url;
}

/**
 * Approves the pull request `entry` as it is at its last commit, for the operator who decided it, with `texts` about
 * all of it when there are any.
 */
export async function approvePull({ id, head }, texts = [], runner = run) {
  const { repository, number } = partsOf(id);
  const { html_url: url } = await gh([`repos/${repository}/pulls/${number}/reviews`, "--method", "POST", "--input",
    "-"], { input: JSON.stringify({ commit_id: head, event: "APPROVE",
    ...texts.length > 0 && { body: signed(texts.map(({ text }) => text.trim()).join("\n\n")) } }) }, runner)
    .catch((error) => {
      throw refused(error);
    });
  return url;
}

/** A text as it is, whatever ends its lines: GitHub keeps what the browser of its author sent. */
export const plainText = (text) => text.replaceAll("\r\n", "\n").trim();

/** Makes `text` the description of the pull request `entry`, unless someone changed it since `entry` was read. */
export async function describePull({ id, body, url }, text, runner = run) {
  const { repository, number } = partsOf(id);
  const path = `repos/${repository}/pulls/${number}`;
  const now = await gh([path], {}, runner);
  if (plainText(now.body ?? "") !== plainText(body)) {
    throw Object.assign(new Error("Someone changed the description since Claude read it: ask it to write it again."),
      { refused: true });
  }
  await gh([path, "--method", "PATCH", "--input", "-"], { input: JSON.stringify({ body: text.trim() }) }, runner)
    .catch((error) => {
      throw refused(error);
    });
  return url;
}

/** Posts one text where `entry` is: an answer to the comment or the post `to` when there is one. */
export async function postText(entry, { to, text, pictures }, { runner = run, reply = postReply,
  correct = trackers.correctIssue } = {}) {
  const { repository, number, key, topic } = partsOf(entry.id);
  if (topic) return reply({ topic, to: Number(to) || undefined, body: signed(text), pictures });
  if (key) {
    // It is read back, and never written twice. Who it answers must hear of it.
    await correct(key, [{ field: "comment", to: [signed(text)], text: "New comment.", notify: true }]);
    return entry.url;
  }
  const comment = entry.comments.find(({ id }) => id === to);
  if (entry.private && comment.thread === undefined) {
    return postReview(entry, [{ text: `> ${comment.body.trim().split("\n")[0]}\n\n${text.trim()}` }], runner);
  }
  const id = await sendReply({ repository, number, comment, text, known: entry.comments.map((one) => one.id) }, runner)
    .catch((error) => {
      throw refused(error);
    });
  return `${entry.url}#${id.replace(/^inline-/, "discussion_r").replace(/^comment-/, "issuecomment-")}`;
}
