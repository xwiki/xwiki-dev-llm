// The proposal of an idea on the forum, before any issue exists: Claude writes it, the operator posts it, then the
// answers go to Claude.
import { partsOf } from "./entry.mjs";
import { credited, picturesIn, problemWithTopic } from "./forum.mjs";
import { earlierFiles } from "./made.mjs";
import { isClaudes, recordOf, saveSpec, withSpec } from "./spec.mjs";
import { oneLine } from "./text.mjs";
import { asData } from "./writing.mjs";

const HOUR = 3_600_000;
/** A topic that is not approved by then was refused, or got another title. */
const APPROVED_IN = 30 * 24 * HOUR;
const DRAFT = "Write in `proposal` the topic to post on the forum, for the developers to agree on what is decided so "
  + "far. Ask them there what is still open and is not for me alone to decide.";
const NEWS = "People answered on the forum. Tell in `understood` who agrees and who does not, and go on with what they "
  + "said: ask me what I have to decide.";
const daysFrom = (now, days) => new Date(now + days * 24 * HOUR).toISOString();
const topicIn = (url) => /\/(\d+)$/.exec(url)[1];

/**
 * Has Claude write the proposal, or write it again as the `words` of the operator say, from the `proposal` as they
 * left it.
 */
export const askForProposal = (root, { started, words, proposal }) => withSpec(root, started, (spec) => {
  if (isClaudes(spec)) throw new Error("Claude is at work on it: wait for its end.");
  const said = String(words ?? "").trim();
  spec.asked = said && spec.proposal ? [`Write \`proposal\` again, as I say: ${said}`,
    `It is now, with what I changed:\n${asData({ ...spec.proposal, ...proposal })}`].join("\n\n") : DRAFT;
});

/** The operator does without the proposal that Claude wrote. */
export const dropProposal = (root, { started }) => withSpec(root, started, (spec) => {
  if (!spec.forum) delete spec.proposal;
});

/** The operator waits `days` for the answers in the topic at `url`, or for a moderator to approve it without one. */
function follow(spec, url, days, now) {
  const { title } = spec.proposal;
  spec.forum = { ...url ? { url } : { held: { title, since: new Date(now).toISOString() } }, answers: 0,
    until: daysFrom(now, days) };
  if (url) spec.about = { id: `forum:${topicIn(url)}`, title, url, said: [], read: 1 };
}

/** Posts the proposal as the operator left it, then follows its answers for `days`. */
export const postIdea = (root, { started, proposal: { title, tags, body } }, { days }, outside) =>
  withSpec(root, started, async (spec) => {
    if (spec.about || spec.forum) throw new Error("It has a topic on the forum already.");
    const files = await earlierFiles(recordOf(root, started), "spec", spec.rounds);
    const wrong = problemWithTopic({ title, tags, body }, files);
    if (wrong) throw new Error(wrong);
    spec.proposal = { ...spec.proposal, title: oneLine(title), tags, body: body.trim() };
    // Kept before: the factory can stop before it gets the answer.
    spec.proposalTried = true;
    await saveSpec(root, spec);
    let url;
    try {
      url = await outside.postProposal({ ...spec.proposal, body: credited(body),
        pictures: Object.fromEntries(picturesIn(body).map((name) => [name, files[name]])) });
    } catch (error) {
      if (!error.unsure) delete spec.proposalTried;
      throw new Error(error.unsure ? `It may be posted: look at the forum first. ${oneLine(error.message)}`
        : `It is not posted. ${oneLine(error.message)}`);
    }
    delete spec.proposalTried;
    follow(spec, url, days, outside.now());
  });

/** The operator waits `days` more for answers, or no longer with 0. */
export const waitForForum = (root, { started }, days, outside) => withSpec(root, started, (spec) => {
  if (days > 0) {
    spec.forum.until = daysFrom(outside.now(), days);
    delete spec.forum.held?.lost;
  } else delete spec.forum.until;
});

/** One that a moderator has to approve is looked for even when the operator no longer waits for its answers. */
export const isLookedFor = (forum) => Boolean(forum?.until || (forum?.held && !forum.held.lost));

/**
 * Looks for answers to the proposal of an idea that waits for them. They go to Claude an hour after the last one, as
 * people often write more than once, unless it waits for the operator. Resolves to "think" when Claude has to go on,
 * "changed" when the page has something new to show, or undefined.
 */
export const lookAtIdea = (root, started, outside) => withSpec(root, started, async (spec) => {
  const { forum, rounds } = spec;
  if (!isLookedFor(forum) || isClaudes(spec)) return undefined;
  const now = outside.now();
  const isOver = now >= Date.parse(forum.until);
  // The wait ends in time, even for a topic that cannot be read any more.
  if (forum.held) {
    const url = await outside.findTopic(forum.held).catch(() => undefined);
    if (url) {
      const { until } = forum;
      follow(spec, url, 0, now);
      if (until) spec.forum.until = until;
      else delete spec.forum.until;
      return "changed";
    }
    if (isOver) delete forum.until;
    const isLost = !forum.until && now - Date.parse(forum.held.since) >= APPROVED_IN;
    if (isLost) forum.held.lost = true;
    return isOver || isLost ? "changed" : undefined;
  }
  const posts = await outside.readTopic(partsOf(spec.about.id).topic).then((topic) => topic.posts, () => undefined);
  if (!posts) {
    if (isOver) delete forum.until;
    return isOver ? "changed" : undefined;
  }
  const others = posts.filter(({ number, author }) => number > 1 && author !== posts[0].author);
  const isMore = others.length !== forum.answers;
  forum.answers = others.length;
  const news = others.filter(({ number }) => number > spec.about.read);
  const last = rounds.at(-1);
  if (news.length > 0 && last.answer.questions.length === 0
    && (isOver || now - Date.parse(news.at(-1).at) >= HOUR)) {
    last.replies = { choices: [], note: NEWS, fromForum: true };
    delete forum.until;
    return "think";
  }
  if (isOver) delete forum.until;
  return isMore || isOver ? "changed" : undefined;
});
