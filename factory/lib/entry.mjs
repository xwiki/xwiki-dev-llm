// What an entry of "Waiting for you" says now, as anyone can read it, and what the operator answers there: a pull
// request, an issue, a topic of the forum. Its sessions can read the web: nothing private may be near them.
import { postReply, readTopic } from "./forum.mjs";
import { gh, readPullRequest, sendReply } from "./pull-request.mjs";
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
      const path = /^\+\+\+ "?b\/(.+?)"?$/.exec(line)?.[1];
      lines = path && (files[path] = []);
    } else if (left > 0 && (line.startsWith("+") || line.startsWith(" "))) {
      lines?.push(at);
      at += 1;
      left -= 1;
    }
  }
  return files;
}

async function readPull({ repository, number }, runner) {
  const [about, now, diff] = await Promise.all([gh([`repos/${repository}/pulls/${number}`], {}, runner),
    readPullRequest({ repository, number }, runner),
    runner("gh", ["api", "-H", "Accept: application/vnd.github.diff", `repos/${repository}/pulls/${number}`], {})]);
  const { title, body, user, draft, base, html_url: url } = about;
  if (base.repo.private) throw new Error(`${repository} is private: the factory only works on what anyone can read.`);
  const checks = now.checks.map(({ name, state, detail }) => ({ name, state, ...state === "red" && { detail } }));
  return { url, title, author: user?.login, body: body ?? "", draft, state: now.state, base: now.base, head: now.head,
    conflict: now.conflict, requested: now.requested, reviews: now.reviews, checks,
    comments: now.comments.map(({ code, answers, outsider, ...comment }) => comment),
    // GitHub refuses the diff of a very large one: its review then has no comment on a line.
    lines: diff.code === 0 ? linesOf(diff.stdout.toString()) : {} };
}

/** What the step `id` says now. It fails for what only some can read. */
export async function readEntry(id, { runner = run, topic = readTopic, issue = trackers.readIssue } = {}) {
  const { repository, number, key, topic: of } = partsOf(id);
  if (repository) return { id, kind: "pull request", ...await readPull({ repository, number }, runner) };
  if (of) return { id, kind: "topic", ...await topic(of) };
  const found = await issue(key);
  if (!found || found.restricted) throw new Error(`Not everyone can read ${key}: the factory does not work on it.`);
  return { id, kind: "issue", url: issueUrl(key), ...found };
}

const signed = (text) => `${text.trim()}\n\n${CREDIT}`;
/** An error that says for sure that nothing was posted. */
const refused = (error) => Object.assign(error, { refused: error.refused ?? /\(HTTP 4\d\d\)/.test(error.message) });

/**
 * Posts, under the name of the operator, a review of the pull request `entry`: the texts with a `path` on their lines,
 * and the others above them. It decides nothing: only a person approves. Resolves to its address.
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
  const { html_url: url } = comments.length === 0 ? await post(`issues/${number}/comments`, { body: signed(general) })
    : await post(`pulls/${number}/reviews`, { commit_id: entry.head, event: "COMMENT",
      body: signed(general), comments });
  return url;
}

/** Posts one text where `entry` is: an answer to the comment or the post `to` when there is one. */
export async function postText(entry, { to, text }, { runner = run, reply = postReply,
  correct = trackers.correctIssue } = {}) {
  const { repository, number, key, topic } = partsOf(entry.id);
  if (topic) return reply({ topic, to: Number(to) || undefined, body: signed(text) });
  if (key) {
    // It is read back, and never written twice. Who it answers must hear of it.
    await correct(key, [{ field: "comment", to: [signed(text)], text: "New comment.", notify: true }]);
    return entry.url;
  }
  const comment = entry.comments.find(({ id }) => id === to);
  const id = await sendReply({ repository, number, comment, text, known: entry.comments.map((one) => one.id) }, runner)
    .catch((error) => {
      throw refused(error);
    });
  return `${entry.url}#${id.replace(/^inline-/, "discussion_r").replace(/^comment-/, "issuecomment-")}`;
}
