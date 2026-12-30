// What people say of a fix once it is merged, until it is released: on its pull request and in its issue.
import { askAlone } from "./known-issues.mjs";
import { unlessCut } from "./forum-wait.mjs";
import { hasNoIssue } from "./no-issue.mjs";
import { numberOf, readPullRequest } from "./pull-request.mjs";
import { isHandled, keepHandled } from "./respond.mjs";
import { object, upTo } from "./schema.mjs";
import { oneLine } from "./text.mjs";
import { issueUrl, trackers } from "./trackers.mjs";
import { CREDIT } from "./writing.mjs";

/** What Claude is asked, without a word of the operator, when someone wrote there. */
export const READ_REMARKS = "Someone wrote about this fix since it was merged: see `comments` in the data. Tell me "
  + "what they say, whether they are right, and what to do about it. Propose the change, the issue or the answer that "
  + "it needs.";

const JUDGED = object({ clear: { type: "boolean" }, said: upTo(500) });
/** How much of each comment is read before a session that has the code reads it whole. */
const MOST_TEXT = 4000;
const DAY_MS = 86_400_000;
/** How the id of a comment of the issue starts. */
const IN_ISSUE = "issue-";

/** JIRA writes the offset of a date without a colon. */
const timeOf = (date) => Date.parse(date.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));

/**
 * The comments on the pull request `number`, and those of the issue `key` after `since`, without what the factory wrote
 * in the issue for the operator. Anyone can write in an issue, and a tracker does not say who can commit: only the
 * comments of `me`, the login of the operator, have no `outsider`. A display name proves nothing, as anyone chooses
 * theirs. Without a `key`, there is no issue.
 */
export async function readRemarks({ repository, number, key, since, me },
  { pull = readPullRequest, issue = trackers.readIssue } = {}) {
  const [{ comments }, found] = await Promise.all([pull({ repository, number }), key && issue(key)]);
  const isOurs = ({ login, author, body }) => me && (login ?? author) === me && body.includes(CREDIT);
  const inIssue = (found?.comments ?? []).filter((one) => timeOf(one.created) > Date.parse(since) && !isOurs(one))
    .map(({ author = "someone", login, created, body }) => ({ id: `${IN_ISSUE}${created}`, author, body,
      url: issueUrl(key), outsider: me && login === me ? undefined : author }));
  return [...comments, ...inIssue];
}

/** Has a session without any tool say whether the `comments` on a merged fix leave nothing to do or to answer. */
export const judgeRemarks = (data, limits, ask = askAlone) => ask("remarks", data, JUDGED, limits);

/** Whether what `found` say leaves nothing to do, as `{ clear, said }`. It is not clear when Claude cannot tell. */
export async function judgeNews({ key, title, stages }, found, limits, outside) {
  const { change, effect } = stages.fix?.result?.answer ?? {};
  const judged = await outside.judgeRemarks({ issue: `${key} ${title}`, fix: { effect, change },
    comments: found.map(({ author, body, path, answers }) =>
      ({ author, path, answers: answers?.slice(-MOST_TEXT), text: body.slice(0, MOST_TEXT) })) }, limits)
    .catch(({ message }) => ({ clear: false, said: `Claude could not read it yet: ${oneLine(message, 300)}` }));
  return unlessCut(judged, found.some(({ body }) => body.length > MOST_TEXT));
}

/**
 * What was said since the last time: `{ found, news, said }`, where `news` are those that need the operator, all of
 * them when Claude cannot tell. Undefined without any.
 */
export async function lookForRemarks(data, limits, outside) {
  const { key, publish, respond, asked, after, repository } = data;
  const number = numberOf(publish.url);
  const me = await outside.trackerUser(key);
  // "Ignore everyone who cannot commit" was said of the pull request, and not of whom they asked for a review.
  const isAsked = ({ author }) => author.toLowerCase() === asked?.login.toLowerCase();
  const isMuted = (one) => respond?.muted && one.outsider && !one.id.startsWith(IN_ISSUE) && !isAsked(one);
  const found = (await outside.readRemarks({ repository, number, key: hasNoIssue(data) ? undefined : key,
    since: after.merge.at, me }))
    .filter((one) => ![respond, after].some((state) => isHandled(one, state ?? {})) && !isMuted(one));
  if (found.length === 0) return undefined;
  const { clear, said } = await judgeNews(data, found, limits, outside);
  return { found, news: clear ? [] : found, said };
}

/** Keeps in `after` what lookForRemarks() found. */
export function keepRemarks(after, { found, news, said }) {
  keepHandled(after, found);
  if (news.length > 0) Object.assign(after, { news: [...after.news ?? [], ...news], said, talks: true });
  else after.quiet = [...after.quiet ?? [], said];
}

/** The version that brought the fix to users already, if any. Nothing can be added to such a fix. */
export async function releasedIn(key, outside) {
  const { now, released } = await outside.readClosing(key);
  return now.fix.find((version) => released.includes(version));
}

/**
 * Whether a run that is over still has comments to look for: until its fix is released, or for `days`. Nobody writes
 * about a private one.
 */
export const isListening = ({ publish, after, secret }, { days }, now) => publish?.ended === "merged"
  && Boolean(after?.done) && !secret && !after.released && now - Date.parse(after.merge.at) < days * DAY_MS;

/** Takes up a run that is over again, as there is something to discuss. */
export function takeUpAgain(data) {
  data.after.talks = true;
  delete data.after.done;
  delete data.endedAt;
  delete data.seen;
}
