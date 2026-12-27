/**
 * What others wait for the developer to answer, outside their own work: a pull request or an issue where somebody
 * mentioned them or answered them, and the proposals and votes they did not answer. This module only decides, so that
 * the rules can be tested without the network; daily-close.mjs reads.
 */

// Past this many days without an answer, whoever asked went on without it.
export const ASKED_DAYS = 60;

/** From which day to look for what was asked. */
export const askedSince = (now = Date.now()) => new Date(now - ASKED_DAYS * 864e5).toISOString().slice(0, 10);

/** Whether `text` mentions the account `me`: `@me` on GitHub and on the forum, `[~me]` in JIRA. */
const mentions = (text, me) => {
  const name = me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w@/])@${name}(?![\\w-])|\\[~${name}\\]`, "i").test(text ?? "");
};

/**
 * The last of `messages` ({ by, at, text, replyTo }) that waits for an answer of `me`; undefined when they wrote after
 * it. It mentions them or replies to them; with `answers`, any message after one of theirs does, as on a pull request.
 */
export function unanswered(messages, me, { answers = false, since = askedSince() } = {}) {
  const time = ({ at }) => Date.parse(at);
  const mine = Math.max(...messages.filter(({ by }) => by === me).map(time), -Infinity);
  return messages.filter((one) => one.by !== me && time(one) > mine && time(one) >= Date.parse(since)
    && (one.replyTo === me || mentions(one.text, me) || (answers && mine > -Infinity)))
    .sort((a, b) => time(a) - time(b)).at(-1);
}

/** Whether the proposal or the vote `topic`, as a list of the forum gives it, is still open. */
export const isOpenTopic = (topic, since = askedSince()) => topic.created_at >= since && !topic.has_accepted_answer
  && !topic.closed && !topic.archived;
