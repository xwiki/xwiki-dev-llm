// What the discussion of a fix prepares besides changes of its code, which goes out once the operator clicks: messages
// for the forum or an issue, and other issues that the same fix solves.
import { readFile, writeFile } from "node:fs/promises";
import { partsOf, postText } from "./entry.mjs";
import { heldTopic, holdFor } from "./forum-wait.mjs";
import { NEW_TOPIC, hasOther, picturesIn, readTopic } from "./forum.mjs";
import { askFields, changesToResolve, problemWithResolving } from "./issue-fields.mjs";
import { earlierFiles } from "./made.mjs";
import { askTexts } from "./publish.mjs";
import { numberOf } from "./pull-request.mjs";
import { list, object } from "./schema.mjs";
import { oneLine } from "./text.mjs";
import { issueUrl, trackerOf, trackers } from "./trackers.mjs";

export const POSTS = list(object({
  on: { type: "string",
    pattern: "^(forum:([0-9]+|new)|(jira|op):[A-Z][A-Z0-9]*-[0-9]+|comment:(comment|inline|review)-[0-9]+)$" },
  title: { type: "string", maxLength: 200, description: "The title of a new topic; empty for any other message." },
  text: { type: "string", maxLength: 6000 },
  until: { type: "string", pattern: "^(20[0-9]{2}-[01][0-9]-[0-3][0-9])?$" } }), 3);
export const ALSO_FIXES = list({ type: "string", pattern: "^[A-Z][A-Z0-9]*-[0-9]+$" }, 5);

/**
 * Where a message goes, as anyone can read it: `{ title, url, posts }`, with how many messages a topic has, or had at
 * the time `before`. Fails when nothing can be posted there.
 */
export async function readPlace(on, { before, topic: readOne = readTopic,
  issue: readIssue = trackers.readIssue } = {}) {
  const { topic, key } = partsOf(on);
  if (topic) {
    const { title, url, closed, posts, leftOut } = await readOne(topic);
    if (closed) throw new Error(`The topic "${title}" is closed.`);
    const read = posts.filter(({ at }) => !before || Date.parse(at) <= before);
    return { title, url, posts: read.length + leftOut };
  }
  const issue = await readIssue(key);
  if (!issue || issue.restricted) throw new Error(`${key} does not exist or is restricted.`);
  return { title: `${key}: ${issue.title}`, url: issueUrl(key) };
}

/** The comment on the merged pull request that a message answers; undefined for a message that goes elsewhere. */
const remarkOf = ({ after }, on) => after?.heard?.find(({ id }) => on === `comment:${id}`);

const isNewTopic = ({ on }) => on === "forum:new";

/** What a message is, in a few words, from where it goes: "the comment on XWIKI-1". */
export const placeName = (on) => on === "forum:new" ? "the new topic on the forum"
  : on.startsWith("forum:") ? "the message on the forum" : on.startsWith("comment:") ? "the answer on the pull request"
    : `the comment on ${partsOf(on).key}`;

/** Where a message goes, as readPlace() says it, for the run of `data`. */
const placeOf = async (post, data, outside, before) => {
  const { on } = post;
  if (isNewTopic(post)) return { title: post.title, url: NEW_TOPIC.url };
  const remark = remarkOf(data, on);
  if (remark) return { title: `the comment by ${remark.author}`, url: remark.url };
  if (on.startsWith("comment:")) throw new Error("There is no such comment in the data.");
  return outside.readPlace(on, { before });
};

/** Sends a message where it goes. Resolves to its address. */
async function sendTo(post, data, outside) {
  if (isNewTopic(post)) {
    const { category, tags } = NEW_TOPIC;
    return outside.postProposal({ title: oneLine(post.title), category, tags, body: post.text,
      pictures: post.pictures });
  }
  const comment = remarkOf(data, post.on);
  if (!comment) return outside.sendPost(post);
  const { publish, repository, after } = data;
  const known = after.handled ?? [];
  // Its own words must not come back as a new comment.
  after.handled = [...known, await outside.sendReply({ repository, comment, text: post.text, known,
    number: numberOf(publish.url) })];
  return comment.url;
}

/** Posts a message as the operator. Resolves to its address. */
export const sendPost = ({ on, text, pictures, url }) => postText({ id: on, url }, { text, pictures });

const isOpen = (issue) => issue && !issue.restricted && !issue.resolution
  && !/^(closed|resolved)$/i.test(issue.status ?? "");

/** What is wrong with the issues `closeToo` that a discussion about the issue `key` wants closed too. */
export async function problemWithCloseToo(closeToo, { key, me }, outside) {
  for (const { key: other, ...closing } of closeToo) {
    if (other === key) return "`closeToo` lists other issues only: this one goes in `closing`.";
    if (!closing.resolution) return `In \`closeToo\`, ${other} has no resolution.`;
    if (!isOpen(await outside.readIssue(other).catch(() => undefined))) {
      return `In \`closeToo\`, ${other} is not an open issue that everyone can read.`;
    }
    const project = await outside.readProject(other.split("-")[0]).catch(() => undefined);
    if (!project) return `In \`closeToo\`, the project of ${other} cannot be read.`;
    const problem = problemWithResolving(closing, project, me);
    if (problem) return `${problem} This is about ${other}, in \`closeToo\`.`;
  }
  return undefined;
}

/**
 * Closes the first of the issues `closeToo`, linked to the issue of the run, once the operator agrees to each change.
 * Resolves to "later" when it stays in the list: they decide later, or it cannot be read now.
 */
export async function closeFirst({ term, record }, closeToo, outside) {
  const { data } = record;
  const [{ key, ...closing }] = closeToo;
  let problem;
  for (;;) {
    let issue;
    try {
      issue = await outside.readIssue(key);
    } catch ({ message }) {
      term.say(`${key} is not closed: ${oneLine(message)}`);
      return "later";
    }
    if (!isOpen(issue)) {
      term.say(`There is nothing to close: ${key} cannot be read, or is not open any more.`);
      closeToo.shift();
      await record.save();
      return undefined;
    }
    const relation = closing.resolution === "Duplicate" ? "duplicates" : "relates to";
    const changes = [{ field: "link", relation, key: data.key, text: `New link: ${relation} ${data.key}.` },
      ...changesToResolve(issue, closing)];
    const chosen = await askFields({ term, key, changes, canWrite: outside.canCorrect(key), problem, reason: "other",
      tracker: trackerOf(key) });
    if (!chosen) return "later";
    try {
      if (chosen.length > 0) {
        term.step(`Closing ${key}…`);
        await outside.correctIssue(key, chosen);
        term.say(`Done in ${trackerOf(key).name} for ${key}: ${chosen.map(({ text }) => text).join(" ")}`);
      }
      closeToo.shift();
      await record.save();
      return undefined;
    } catch (error) {
      problem = oneLine(error.message);
    }
  }
}

/** The topic that the fix waits for. What let it be merged has nothing to say of a change of the merged fix. */
const holdOf = ({ forum, after }) => after && !forum?.change ? undefined : forum;

/** What is wrong with the day `until` of a message on `on`; undefined when nothing is. */
const problemWithDay = ({ on, until }, forum) => !until ? undefined
  : !on.startsWith("forum:") || !/^\d{4}-\d\d-\d\d$/.test(until) || Number.isNaN(Date.parse(until))
    ? "must be a day that a message on the forum gives, such as 2027-01-05, or empty"
    // The answers are followed in one topic. Another one can replace that which a moderator did not approve.
    : forum?.holds && !forum.held && on !== `forum:${forum.id}`
      ? `must be empty, as the fix waits for another topic: ${forum.url}`
      : undefined;

/** What is wrong with what a discussion about the issue `key` prepares; undefined when it can go out. */
export async function problemWithPrepared({ posts = [], alsoFixes = [] }, data, outside) {
  const { key, also = [] } = data;
  const forum = holdOf(data);
  if (new Set(posts.filter(({ until }) => until).map(({ on }) => on)).size > 1) {
    return "In `posts`, `until` can be given in one topic only.";
  }
  for (const post of posts) {
    const { on, text, until } = post;
    const wrong = problemWithDay({ on, until }, forum);
    if (wrong) return `In \`posts\`, \`until\` ${wrong}.`;
    if (!text.trim()) return "A text in `posts` is empty.";
    if (isNewTopic(post) && !post.title?.trim()) return "In `posts`, a new topic needs a `title`.";
    if (hasOther(text)) return "In `posts`, write a picture as `![what it shows](<name.png>)`.";
    if (!on.startsWith("forum:") && picturesIn(text).length > 0) {
      return "In `posts`, only a message on the forum can have pictures.";
    }
    const problem = await placeOf(post, data, outside).then(() => undefined, ({ message }) => message);
    if (problem) return `Nothing can be posted on ${on}, in \`posts\`: ${oneLine(problem)}`;
  }
  for (const other of alsoFixes) {
    if (other === key) return "`alsoFixes` lists other issues only.";
    if (also.some((one) => one.key === other)) continue;
    const issue = await outside.readIssue(other).catch(() => undefined);
    if (!isOpen(issue)) return `In \`alsoFixes\`, ${other} is not an open issue that everyone can read.`;
  }
  return undefined;
}

/**
 * Keeps what the answer of the session prepares, with where each message goes. The session, which started at `since`,
 * may not have read what came in a topic after that.
 */
export async function keepPrepared(talk, { posts = [], alsoFixes = [] }, data, outside, since) {
  const { also = [] } = data;
  const before = talk.posts ?? [];
  const isKept = ({ on, text }) => before.some((one) => !one.tried && one.on === on && one.text === text);
  talk.posts = await Promise.all(posts.map(async (post) => ({ ...post,
    // It may be posted already, as its last try had no answer. Another one for the same place counts too, unless it is
    // known not to be out: a warning for nothing is better than the same message twice.
    ...before.some((one) => one.tried && one.on === post.on) && !isKept(post) && { tried: true },
    ...await placeOf(post, data, outside, since).catch(() => ({ title: post.on })) })));
  talk.also = await Promise.all(alsoFixes.filter((key) => !also.some((one) => one.key === key)).map(async (key) =>
    ({ key, title: (await outside.readIssue(key).catch(() => undefined))?.title ?? "" })));
}

/** Posts the message `post` of the discussion. Resolves to whether it is out, and tells why otherwise. */
async function sendOne({ term, record }, post, outside) {
  const { talk } = record.data;
  const files = await earlierFiles(record, "decision", talk.said);
  const names = picturesIn(post.text);
  const lacking = names.filter((name) => !Object.hasOwn(files, name));
  if (lacking.length > 0) {
    term.say(`Not posted: the discussion has no such picture: ${lacking.join(", ")}.`);
    return false;
  }
  const { topic } = post.on.startsWith("forum:") && !isNewTopic(post) ? partsOf(post.on) : {};
  const { forum } = record.data;
  const wrong = problemWithDay(post, holdOf(record.data));
  if (wrong) {
    term.say(`Not posted on "${oneLine(post.title)}". Its day ${wrong}.`);
    return false;
  }
  term.step(`Discussion: posting on "${oneLine(post.title)}"…`);
  try {
    const { posts } = await placeOf(post, record.data, outside);
    if (posts !== undefined && post.posts !== undefined && posts > post.posts) {
      post.posts = posts;
      await record.save();
      term.say(`Not posted: someone wrote on ${post.url} since. Read it, then post your message if it still fits.`);
      return false;
    }
    // Kept before: the factory can stop before it gets the answer.
    post.tried = true;
    const change = Boolean(record.data.after) || undefined;
    const holds = topic && post.until && { id: topic, url: post.url, number: posts ?? 0, until: post.until, change };
    if (holds) record.data.forum = holdFor({ ...holds, unsure: true }, outside.now());
    await record.save();
    const url = await sendTo({ ...post,
      pictures: Object.fromEntries(names.map((name) => [name, files[name]])) }, record.data, outside);
    talk.posts = talk.posts.filter((one) => one !== post);
    // The operator's own message is not one that they have to read before the next one.
    for (const one of talk.posts) if (one.on === post.on && one.posts !== undefined) one.posts += 1;
    talk.sent = [...talk.sent ?? [], { on: post.on, title: post.title, url: url ?? post.url }];
    const number = Number(/\/(\d+)$/.exec(url ?? "")?.[1]);
    if (holds && number) record.data.forum = holdFor({ ...holds, url, number }, outside.now());
    if (isNewTopic(post)) {
      if (!url) term.say("The forum shows it once a moderator approves it.");
      if (!url && post.until) {
        record.data.forum = heldTopic({ title: oneLine(post.title), until: post.until, change }, outside.now());
      } else if (post.until) {
        // Its first message is the operator's.
        record.data.forum = holdFor({ id: number, url, number: 1, until: post.until, change }, outside.now());
      }
    }
    await record.save();
    return true;
  } catch (error) {
    // Without an answer to the post itself, it may be there all the same.
    if (error.refused || !post.tried) {
      delete post.tried;
      record.data.forum = forum;
    }
    await record.save();
    term.say(`The message was not posted. ${oneLine(error.message)}${post.tried
      ? ` It may be there all the same: look at ${post.url} before you try again.` : ""}`);
    return false;
  }
}

const TITLE = { id: "title", label: "Title", file: "message-title.txt", rows: 1 };
const TEXT = { id: "text", label: "Text, in Markdown", file: "message.md", rows: 16 };
const DAY = { id: "until", label: "The first day after the time to object: a day such as 2027-01-05, or nothing",
  file: "message-day.txt" };

/**
 * Has the operator read and edit the first message, then posts it. Resolves to "later" when they decide later. `view`
 * is where the page shows it, and `back` where not posting it leads.
 */
export async function editPost({ term, record, back = "back to the review", view = "decision" }, outside) {
  const { talk, key } = record.data;
  const [post] = talk.posts;
  const onForum = post.on.startsWith("forum:");
  const isNew = isNewTopic(post);
  const syntax = /^(?:jira|op):/.test(post.on) ? trackerOf(partsOf(post.on).key).syntax : "Markdown";
  await writeFile(record.path(TEXT.file), `${post.text.trim()}\n`);
  if (isNew) await writeFile(record.path(TITLE.file), `${oneLine(post.title)}\n`);
  if (onForum) await writeFile(record.path(DAY.file), `${post.until ?? ""}\n`);
  const { choice } = await askTexts({ term, record, title: "post this message?", go: "post it", view,
    back, drop: "do not post it", fields: [...isNew ? [TITLE] : [],
      { ...TEXT, label: `Text, in ${syntax}` }, ...onForum ? [DAY] : []],
    what: `It ${isNew ? `starts a topic of ${NEW_TOPIC.category} on the forum, with the tag ${NEW_TOPIC.tags[0]}`
      : `goes on "${oneLine(post.title)}" (${post.url})`}, under your name, with a last line that says it was `
      + `written with Claude.${onForum && record.data.after ? ` With a day below, the factory then opens ${key} again if `
        + "it is closed, comments the address there, and follows the answers." : ""}${post.tried
        ? " It may be there already, as the last try had no answer: look first." : ""}`,
    files: ({ text }) => picturesIn(text),
    check: ({ title, text, until = "" }) => !text.trim() && "The message is empty."
      || isNew && !title.trim() && "A topic needs a title."
      || problemWithDay({ on: post.on, until: until.trim() }, holdOf(record.data))?.replace(/^/, "The day ")
      || hasOther(text) && "A picture must be written as `![what it shows](<name.png>)`." || undefined });
  if (choice === "drop") {
    talk.posts = talk.posts.filter((one) => one !== post);
    await record.save();
    return undefined;
  }
  const text = (await readFile(record.path(TEXT.file), "utf8")).trim();
  const until = onForum ? (await readFile(record.path(DAY.file), "utf8")).trim() : "";
  const title = isNew ? oneLine(await readFile(record.path(TITLE.file), "utf8")) : post.title;
  if (text !== post.text.trim() || until !== (post.until ?? "") || title !== post.title) {
    Object.assign(post, { title, text, until, edited: true });
  }
  await record.save();
  if (choice !== "go") return choice === "later" ? choice : undefined;
  if (await sendOne({ term, record }, post, outside)) term.say(`Your message is posted for ${key}.`);
  return undefined;
}

/**
 * Has the fix of the run solve the issues that the discussion found too: each is assigned to the operator when nobody
 * has it, and linked. Resolves to whether all of them could be.
 */
export async function takeOthers({ term, record }, outside) {
  const { data } = record;
  const { talk, key } = data;
  let all = true;
  for (const one of [...talk.also ?? []]) {
    term.step(`Discussion: ${one.key} is solved by the same fix…`);
    try {
      if (!outside.canCorrect(one.key)) throw new Error(`${trackerOf(one.key).token} is not set where you started it`);
      const issue = await outside.readIssue(one.key);
      if (!isOpen(issue)) throw new Error("it is not open any more");
      const me = await outside.trackerUser(one.key) ?? await outside.whoAmI(one.key);
      if (issue.assignee && issue.assignee !== me) throw new Error(`${issue.assignee} has it`);
      await outside.correctIssue(one.key, [
        ...issue.assignee ? [] : [{ field: "assignee", from: [], to: [me], text: `Assignee: ${me}` }],
        { field: "link", relation: "relates to", key, text: `New link: relates to ${key}.` }]);
      data.also = [...data.also ?? [], one];
      talk.also = talk.also.filter((other) => other !== one);
      await record.save();
    } catch ({ message }) {
      all = false;
      term.say(`${one.key} could not be taken: ${oneLine(message)}`);
    }
  }
  return all;
}

/** Does all that the discussion prepared, apart from the code. Resolves to whether all of it is done. */
export async function sendPrepared({ term, record }, outside) {
  let all = true;
  for (const post of [...record.data.talk.posts ?? []]) {
    if (!post.tried) all = await sendOne({ term, record }, post, outside) && all;
    else {
      all = false;
      term.say(`Not posted again: your message may be on ${post.url} already. Look there first.`);
    }
  }
  return await takeOthers({ term, record }, outside) && all;
}

/**
 * What closes an issue that the fix of another one solved: `now` are its fields, `solved` those of the other one, as it
 * is closed. Once the factory `closed` it, only the versions that the fix reached since are added.
 */
export function changesToSolve({ now }, { key, solved, closed = false }) {
  if (now.resolution.length > 0 && !closed) return [];
  const changes = [];
  const propose = (field, label) => {
    const to = [...new Set([...field === "fix" ? now.fix : [], ...solved[field]])];
    if (solved[field].length === 0 || (now[field].length > 0 && field !== "fix")
      || to.length === now[field].length) return;
    changes.push({ field, from: now[field], to, text: `${label}: ${to.join(", ")}, as ${key}.` });
  };
  propose("fix", "Fix version");
  if (closed) return changes;
  propose("documentation", "Documentation");
  propose("releaseNotes", "Documentation in Release Notes");
  return [...changes, { field: "resolution", from: [], to: ["Solved By"],
    text: `Close the issue, as Solved By. The fix of ${key} solves it.` }];
}

/**
 * Closes the issues that the fix solved too, once the one of the run is closed. One that is not closed is told in the
 * notes of what is left to do.
 */
export async function closeOthers({ term, record }, outside) {
  const { data } = record;
  const { after, key } = data;
  for (const one of data.also ?? []) {
    if (!after.closed) {
      after.notes = [...after.notes ?? [], `Close ${one.key} as Solved By ${key}, once ${key} is closed.`];
      continue;
    }
    term.step(`After the merge: closing ${one.key}, which the same fix solved…`);
    try {
      const { now: solved } = await outside.readClosing(key);
      const changes = changesToSolve(await outside.readClosing(one.key),
        { key, solved, closed: one.closed });
      if (changes.length > 0) await outside.correctIssue(one.key, changes);
      after.updated = [...after.updated ?? [], ...changes.map(({ text }) => `${one.key}: ${text}`)];
      // One that someone closed in another way is not the factory's to change, now or later.
      one.closed ||= changes.some(({ field }) => field === "resolution");
    } catch ({ message }) {
      after.notes = [...after.notes ?? [], `Close ${one.key} as Solved By ${key}: the factory could not (${
        oneLine(message)}).`];
    }
    await record.save();
  }
}
