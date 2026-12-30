// An issue whose proposal is on the forum: it waits for the answers there, and comes back to the operator with them. A
// fix about which the operator wrote there waits too: it is not merged before the day that they gave people to object.
import { day } from "./ask-reviewer.mjs";
import { askAlone } from "./known-issues.mjs";
import { isWaiting, newAnswers } from "./record.mjs";
import { object, upTo } from "./schema.mjs";
import { oneLine } from "./text.mjs";

export { isWaiting };

const DAY = 86_400_000;
/** The number of the topic at an address of the forum. */
const topicIn = (link) =>
  /^https:\/\/forum\.xwiki\.org\/t\/(?:[^/\s]*[^/\s\d][^/\s]*\/)?(\d+)(?:[/?#]|$)/.exec(link)?.[1];

const lastOf = ({ answers }) => answers.at(-1)?.number ?? 0;
/** The answers that Claude did not read. */
const unread = ({ answers, read }) => answers.filter(({ number }) => number > read);

/** Whether the forum holds a fix, and nothing is to do about it before someone answers there or the day comes. */
export const isHeldQuietly = (forum, now) => Boolean(forum?.holds) && isWaiting(forum, now);

/** Where the operator sees their posts that a moderator must approve. */
const PENDING = "https://forum.xwiki.org/my/activity/pending";

/**
 * The topic `title` that the operator posted now, which has no address before a moderator approves it: the factory
 * looks for it until then. `more` is what holdFor() needs, if a fix waits for it.
 */
export const heldTopic = ({ title, ...more }, now) => ({
  ...more.until ? holdFor({ ...more, id: "", number: 1 }, now) : { answers: [], read: 0 },
  url: PENDING, held: { title, since: new Date(now).toISOString() } });

/** Resolves to the address of the topic that `forum` holds, once people can see it. */
const seenAt = ({ held }, outside) => outside.findTopic(held).catch(() => undefined);

const HELD = "A moderator must approve your topic before people can see it. You have nothing to do: the factory looks "
  + "for it by itself, then follows the answers. If they refuse it, tell Claude in the discussion.";

/** The operator waits for the next answers, `days` at most. */
export function waitForAnswers(forum, days, now) {
  forum.waits = { last: lastOf(forum), from: new Date(now).toISOString(),
    until: new Date(now + days * DAY).toISOString() };
}

/**
 * Claude reads the topic for its next answer, which the operator then reads. Nothing waits meanwhile, nor after it
 * failed: they must see that. What the function returned is called once it answered.
 */
export function readByClaude(forum) {
  delete forum.waits;
  const last = lastOf(forum);
  return () => {
    forum.read = last;
  };
}

/**
 * Keeps in `data.forum` who answered in the topic of the proposal, when there is one, as
 * `{ id, url, answers, read, waits }`: without the posts of the operator in a topic of theirs, for whose answers the
 * run waits by itself. Resolves to whether
 * something changed. A forum that does not answer changes nothing.
 */
export async function lookAtForum(data, { days }, outside) {
  const { agreement } = data.stages.triage.result.answer;
  if (data.forum?.held) {
    // The operator can give it too.
    agreement.link ||= await seenAt(data.forum, outside) ?? "";
    if (!agreement.link) return false;
    data.proposalUrl = agreement.link;
    delete data.forum;
  }
  const { recommended, link } = agreement;
  const id = recommended ? topicIn(link) : undefined;
  const before = JSON.stringify(data.forum);
  if (!id) delete data.forum;
  else {
    const mine = topicIn(data.proposalUrl ?? "") === id;
    const known = data.forum?.id === id;
    const topic = await outside.readTopic(id).catch(() => undefined);
    if (!topic && !known && !mine) return false;
    const [first] = topic?.posts ?? [];
    const answers = topic ? topic.posts.filter(({ number, author }) => number > 1 && !(mine && author === first.author))
      .map(({ number, name, author, at }) => ({ number, by: name || author, at })) : data.forum?.answers ?? [];
    if (known) data.forum.answers = answers;
    else {
      data.forum = { id, url: link, answers, read: mine ? 0 : answers.at(-1)?.number ?? 0 };
      if (mine) {
        waitForAnswers(data.forum, days, topic ? Date.parse(first.at) : outside.now());
        data.forum.waits.last = 0;
      }
    }
  }
  return JSON.stringify(data.forum) !== before;
}

/**
 * Looks at the forum from time to time while the run waits for it. `ready` resolves once there is something to tell the
 * operator, `came()` says whether it did, and `stop()` ends it.
 */
export function watchForum(record, limits, outside) {
  let timer;
  let over = false;
  let came = false;
  const ready = new Promise((resolve) => {
    const again = () => {
      timer = setTimeout(async () => {
        const changed = await lookAtForum(record.data, limits, outside);
        if (over) return;
        // When it cannot be saved, the run finds it out as it goes on.
        const failed = changed && await record.save().then(() => false, () => true);
        if (!failed && isWaiting(record.data.forum, outside.now())) return again();
        came = true;
        resolve();
      }, limits.everyMinutes * 60_000);
    };
    again();
  });
  return { ready, came: () => came, stop: () => {
    over = true;
    clearTimeout(timer);
  } };
}

const people = (answers) => {
  const names = [...new Set(answers.map(({ by }) => by))];
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`
    : names.join(", ").replace(/, ([^,]*)$/, " and $1");
};
const count = (answers, what = "answer") => `${answers.length} ${what}${answers.length === 1 ? "" : "s"}`;

/** What to tell the operator of the forum: `{ waits, title, text, url }`, with `asks` when it is why they are asked. */
export function forumSays(forum, now) {
  if (!forum) return undefined;
  const { answers, url, waits, held } = forum;
  if (held) return { waits: true, url, title: "Waiting for a moderator of the forum", text: HELD };
  const all = answers.length === 0 ? "Nobody has answered yet."
    : `${count(answers)} so far, the last one by ${answers.at(-1).by} on ${day(answers.at(-1).at)}.`;
  if (isWaiting(forum, now)) {
    return { waits: true, url, title: "Waiting for the forum", text: `${all} You have nothing to do: the factory looks `
      + `at the topic by itself, and asks you again when someone answers, or on ${day(waits.until)}.` };
  }
  const news = waits ? newAnswers(forum) : unread(forum);
  if (news.length > 0) {
    return { asks: true, url, title: `${count(news, "new answer")} on the forum`, text: `By ${people(news)
    }. Claude can read ${news.length === 1 ? "it" : "them"} and say what changes for this issue, or you read the topic.`
    };
  }
  if (!waits) return { asks: false, url, title: "There is a topic on the forum", text: all };
  return { asks: true, url, title: "The forum is silent",
    text: `No new answer since ${day(waits.from)}. ${all} Accept if that is enough for you, or wait more.` };
}

/** What the operator can answer about the forum, by choice, with what each does. */
export function forumChoices(forum, now, days) {
  if (!forum || isWaiting(forum, now)) return { choices: {}, what: {} };
  const read = unread(forum).length > 0;
  return { choices: { ...read && { n: "have Claude read the answers" },
    k: forum.answers.length > 0 ? "wait for more answers" : "wait for answers" },
  what: { n: "Claude reads the topic, says who agrees and what is asked, and corrects what it proposes.",
    k: `The issue leaves what waits for you, until someone answers or ${days} days have passed.` } };
}

/** What the operator asks in the discussion with one click, when someone answered. */
export const READ_ANSWERS = "Read the answers to the proposal on the forum. Tell me who agrees, who does not and why, "
  + "what is asked of me, and whether the change can start now. Correct what you propose for this issue where they are "
  + "right. If someone waits for an answer, write it in your reply: I post it myself.";

/**
 * The operator wrote the message `number` in a topic: the fix can be merged from the day `until`, such as 2027-01-05.
 * With `change`, it is about a change of the merged fix, which waits instead of the fix.
 * With `unsure`, their message may be after that one, or not be there: all that follows is then told as an answer.
 */
export const holdFor = ({ id, url, number, until, unsure, change }, now) => ({ id: String(id), url,
  answers: [], read: number, holds: true, ...unsure && { unsure }, ...change && { change },
  waits: { last: number, from: new Date(now).toISOString(),
    until: new Date(`${until}T00:00:00`).toISOString() } });

/** The operator read the answers, which do not change from when the fix can be merged. */
export function goOnAsPlanned(forum) {
  forum.waits.last = lastOf(forum);
}

/** The operator read the answers and waits for others, `days` at most, and never less than what they said there. */
export function waitLonger(forum, days, now) {
  const { until } = forum.waits;
  waitForAnswers(forum, days, now);
  if (until > forum.waits.until) forum.waits.until = until;
}

/**
 * What the topic about a change of the merged fix gives to do now: Claude is asked it, without a word of the operator.
 * Undefined while nothing is to do.
 */
export function askAboutChange(forum, now) {
  if (!forum?.change) return undefined;
  const isOver = !isHeld(forum, now);
  if (!isOver && objections(forum).length === 0) return undefined;
  return `${isOver ? "The time to object on the forum is over" : "Someone answered on the forum"}: read ${forum.url}, `
    + "where the change of the merged fix is proposed. Tell me who agrees, who does not and why, and what was decided. "
    + (isOver ? "When nobody objects, list the change in `proposed`, as it was agreed. "
      : "When someone waits for an answer, prepare it in `posts`. Say whether the day to wait for has to change. ")
    + "When it is not settled, recommend what to do.";
}

/** Claude read the topic of askAboutChange(): resolves to what still waits there, if anything. */
export function readChange(forum, now) {
  forum.waits.last = lastOf(forum);
  return isWaiting(forum, now) ? forum : undefined;
}

const JUDGED = object({ clear: { type: "boolean" }, said: upTo(500) });
/** How much of each post is read. */
const MOST_TEXT = 4000;

/** What a session `judged`, unless the end of a text was cut: it can then not say that nothing is to do. */
export const unlessCut = ({ clear, said }, isCut) => ({ clear: clear && !isCut,
  said: oneLine(isCut ? `One is too long to be read whole here, so read it yourself. ${said}` : said, 500) });

/** Has a session without any tool say whether the answers in a topic change nothing, as `{ clear, said }`. */
export const judgeAnswers = (topic, limits, ask = askAlone) => ask("forum", topic, JUDGED, limits);

/** Has Claude judge the answers that nobody read: those that change nothing are not the operator's to read. */
async function judge({ forum, ...data }, posts, me, { read }, outside) {
  const news = newAnswers(forum);
  const last = news.at(-1)?.number;
  if (!last || (forum.judged?.last === last && !forum.judged.failed)) return;
  const { change, effect } = data.stages?.fix?.result?.answer ?? {};
  const isNew = new Set(news.map(({ number }) => number));
  try {
    const judged = await outside.judgeAnswers({ issue: `${data.key} ${data.title}`,
      fix: { effect, change }, posts: posts.map(({ number, author, name, text = "" }) => ({ number, by: name || author,
        ...author === me && { operator: true }, ...isNew.has(number) && { judge: true },
        text: text.slice(0, MOST_TEXT) })) }, read);
    const { clear, said } = unlessCut(judged,
      posts.some(({ number, text = "" }) => isNew.has(number) && text.length > MOST_TEXT));
    forum.judged = { last, clear, said };
    // Not after another answer that came meanwhile.
    if (clear) forum.waits.last = Math.max(forum.waits.last, last);
  } catch (error) {
    forum.judged = { last, failed: true,
      said: `Claude could not read what is new there: ${oneLine(error.message, 300)}` };
  }
}

/** The look under way at the topic of each run. */
const looks = new WeakMap();

/**
 * Keeps in `data.forum` who answered since the operator wrote there, and what Claude thinks of it. Resolves to whether
 * something changed, undefined when the forum does not say. A look that is under way is waited for: Claude does not
 * read the same answers twice.
 */
export function lookAtHold(data, limits, outside) {
  if (!looks.has(data)) looks.set(data, look(data, limits, outside).finally(() => looks.delete(data)));
  return looks.get(data);
}

async function look(data, limits, outside) {
  const { forum } = data;
  if (!forum?.holds) return false;
  if (forum.held) {
    const url = await seenAt(forum, outside);
    if (!url) return false;
    Object.assign(forum, { url, id: topicIn(url) });
    // People have as many days to object as the operator meant to give them.
    const lost = outside.now() - Date.parse(forum.held.since);
    forum.waits.until = new Date(Date.parse(forum.waits.until) + lost).toISOString();
    delete forum.held;
    await look(data, limits, outside);
    return true;
  }
  const topic = await outside.readTopic(forum.id).catch(() => undefined);
  if (!topic) return undefined;
  const before = JSON.stringify(forum);
  // `waits.last` can be an answer of someone else by now.
  const me = forum.unsure ? undefined : topic.posts.find(({ number }) => number === forum.read)?.author;
  forum.answers = topic.posts.filter(({ number, author }) => number > forum.read && author !== me)
    .map(({ number, name, author, at }) => ({ number, by: name || author, at }));
  await judge(data, topic.posts, me, limits, outside);
  return JSON.stringify(forum) !== before;
}

/**
 * Looks there now, then from time to time, until what it returns is called: the page then tells who answered. `tell`
 * gets why the fix is the operator's again: the day came, or someone answered.
 */
export function followHold(record, limits, outside, tell) {
  const waits = () => isHeldQuietly(record.data.forum, outside.now());
  let waited = waits();
  let over = false;
  const lookThere = async () => {
    const news = await lookAtHold(record.data, limits, outside);
    if (over) return;
    const back = waited && !waits();
    waited = waits();
    // When it cannot be saved, the run finds it out as it goes on.
    if (news || back) await record.save().catch(() => {});
    if (back) await tell(holdSays(record.data.forum, outside.now()).title);
  };
  lookThere();
  const timer = setInterval(lookThere, limits.everyMinutes * 60_000);
  timer.unref();
  return () => {
    over = true;
    clearInterval(timer);
  };
}

/** The answers that the operator must read before the fix is merged. */
export const objections = (forum) => forum?.holds ? newAnswers(forum) : [];
/** Whether the fix must not be merged now, because of the forum. */
export const isHeld = (forum, now) => Boolean(forum?.holds) && (isWaiting(forum, now) || objections(forum).length > 0);

/** What to tell the operator of a fix that waits for the forum, as forumSays() does. */
export function holdSays(forum, now) {
  if (!forum?.holds) return undefined;
  const { url, change, held } = forum;
  if (held) {
    return { holds: true, change, waits: true, url, title: "Waiting for a moderator of the forum", text: HELD };
  }
  const news = objections(forum);
  if (news.length > 0) {
    return { holds: true, change, url,
      title: `${count(news, "answer")} on the forum to read before the ${change ? "change" : "merge"}`,
      text: forum.judged?.said ?? `By ${people(news)}.` };
  }
  const read = forum.answers.length === 0 ? "Nobody has answered since."
    : `${count(forum.answers)} since, and nothing to do about it.${forum.judged?.clear ? ` ${forum.judged.said}` : ""}`;
  if (isWaiting(forum, now) && change) {
    return { holds: true, change, waits: true, url, title: `Waiting for the forum until ${day(forum.waits.until)}`,
      text: `The change of the merged fix is proposed there. ${read} You have nothing to do: the factory looks at the `
        + "topic by itself, and Claude tells you what to do when someone objects or asks something, or on that day." };
  }
  if (isWaiting(forum, now)) {
    return { holds: true, change, waits: true, url, title: `Not to merge before ${day(forum.waits.until)}`,
      text: `You told the forum so, to let people object before that day. ${read} You can review the fix now. The `
        + "factory does not merge it before that day either." };
  }
  return { holds: true, change, waits: true, url, title: "The time to object on the forum is over",
    text: `${read} The ${change ? "change can be made" : "fix can be merged"}.` };
}
