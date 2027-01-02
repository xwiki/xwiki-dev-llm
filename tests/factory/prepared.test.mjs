import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  changesToSolve, closeOthers, editPost, keepPrepared, problemWithPrepared, readPlace, sendPrepared, takeOthers,
} from "../../factory/lib/prepared.mjs";
import { lookAtHold, objections } from "../../factory/lib/forum-wait.mjs";
import { openRecord } from "../../factory/lib/record.mjs";

const TOPIC = { on: "forum:12", text: "Hello", title: "Spacing", url: "https://forum.xwiki.org/t/12", posts: 3 };
const OPEN = { title: "The entries", status: "Open" };

/** What a click does on the messages and the issues of a discussion, in a run about BLOG-1. */
async function prepared(t, talk, { data = {}, answers = [], ...outside } = {}) {
  const root = mkdtempSync(join(tmpdir(), "prepared-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const record = await openRecord("BLOG-1", root);
  Object.assign(record.data, { talk: { said: [], ...structuredClone(talk) }, ...data });
  const seen = { said: [], posted: [], corrected: [], asked: [] };
  const term = { say: (text) => seen.said.push(text), step() {},
    ask: async (title, choices, more) => {
      seen.asked.push({ title, choices, more });
      const next = answers.shift();
      if (typeof next !== "object") return next;
      await more.apply(next);
      return "p";
    } };
  const world = { readPlace: async () => ({ posts: 3 }), canCorrect: () => true, trackerUser: async () => "ann",
    readIssue: async () => OPEN, correctIssue: async (key, changes) => seen.corrected.push([key, changes]),
    sendPost: async (post) => {
      seen.posted.push(post);
      return `${post.url}/4`;
    }, ...outside };
  return { seen, record, talk: () => record.data.talk, run: { term, record }, world,
    saved: () => JSON.parse(readFileSync(record.path("run.json"), "utf8")) };
}

test("one click posts every message, and takes the other issues", async (t) => {
  const { seen, run, world, saved } = await prepared(t,
    { posts: [TOPIC, { ...TOPIC, text: "More" }], also: [{ key: "BLOG-2", title: "The entries" }] }, {
      // The second message comes after the first one.
      readPlace: async () => ({ posts: 3 + seen.posted.length }) });
  assert.equal(await sendPrepared(run, world), true);
  assert.deepEqual(seen.posted.map(({ on, text }) => [on, text]), [["forum:12", "Hello"], ["forum:12", "More"]]);
  assert.deepEqual(seen.corrected.map(([key, changes]) => [key, changes.map(({ field }) => field)]),
    [["BLOG-2", ["assignee", "link"]]]);
  const { talk, also } = saved();
  assert.deepEqual([talk.posts, talk.also, talk.sent.map(({ url }) => url), also],
    [[], [], Array(2).fill("https://forum.xwiki.org/t/12/4"), [{ key: "BLOG-2", title: "The entries" }]]);
});

test("a message is not posted after what someone wrote since, until it is asked again", async (t) => {
  const { seen, run, world, talk } = await prepared(t, { posts: [TOPIC] }, { readPlace: async () => ({ posts: 4 }) });
  assert.equal(await sendPrepared(run, world), false);
  assert.deepEqual([seen.posted.length, talk().posts.length], [0, 1]);
  assert.match(seen.said[0], /someone wrote on \S+ since/);
  assert.equal(await sendPrepared(run, world), true);
  assert.equal(seen.posted.length, 1);
});

test("what came in a topic while Claude wrote the message counts as not read", async (t) => {
  const posts = ["2026-12-29T10:00:00Z", "2026-12-29T10:05:00Z"].map((at) => ({ at }));
  const readIt = (on, more) => readPlace(on, { ...more, topic: async () => ({ title: "T", url: TOPIC.url, posts,
    leftOut: 1 }) });
  const { seen, run, world, talk, record } = await prepared(t, {}, { readPlace: readIt });
  await keepPrepared(talk(), { posts: [{ on: TOPIC.on, text: "Hello" }] }, record.data, world,
    Date.parse("2026-12-29T10:02:00Z"));
  assert.equal(talk().posts[0].posts, 2);
  assert.equal(await sendPrepared(run, world), false);
  assert.match(seen.said[0], /someone wrote on \S+ since/);
});

test("a message that may be out is not posted again by the click on everything, and one refused can be", async (t) => {
  let error = new Error("No answer");
  const failing = { sendPost: async () => {
    throw error;
  } };
  const { seen, run, world, talk } = await prepared(t, { posts: [TOPIC] }, failing);
  assert.equal(await sendPrepared(run, world), false);
  assert.equal(talk().posts[0].tried, true);
  assert.match(seen.said[0], /may be there all the same/);
  await sendPrepared(run, world);
  assert.match(seen.said[1], /Not posted again/);
  delete talk().posts[0].tried;
  error = Object.assign(new Error("Too short"), { refused: true });
  await sendPrepared(run, world);
  assert.equal(talk().posts[0].tried, undefined);
  assert.equal(seen.said.at(-1), "The message was not posted. Too short");
});

test("a message goes out with the pictures of the discussion, and not without one of them", async (t) => {
  const post = { ...TOPIC, text: "See ![it](<a.png>)" };
  const { seen, run, world, talk, record } = await prepared(t, { posts: [post],
    said: [{ by: "claude", text: "Here", files: ["a.png"] }] });
  mkdirSync(record.path("made-decision-0"), { recursive: true });
  writeFileSync(record.path("made-decision-0/a.png"), "png");
  assert.equal(await sendPrepared(run, world), true);
  assert.equal(`${seen.posted[0].pictures["a.png"]}`, "png");
  talk().posts = [{ ...post, text: "![it](<b.png>)" }];
  assert.equal(await sendPrepared(run, world), false);
  assert.match(seen.said.at(-1), /no such picture: b\.png/);
});

test("the operator edits a message before it goes out, or drops it", async (t) => {
  const { seen, run, world, talk } = await prepared(t, { posts: [TOPIC, { ...TOPIC, text: "Other" }] },
    { answers: [{ text: "Bonjour" }, "x"] });
  assert.equal(await editPost(run, world), undefined);
  assert.equal(seen.posted[0].text, "Bonjour");
  assert.equal(await editPost(run, world), undefined);
  assert.deepEqual([seen.posted.length, talk().posts], [1, []]);
  const later = await prepared(t, { posts: [TOPIC] }, { answers: ["q"] });
  assert.equal(await editPost(later.run, later.world), "later");
  assert.equal(later.talk().posts.length, 1);
});

test("an issue that someone else has, or that is closed, is not taken", async (t) => {
  for (const [issue, why] of [[{ ...OPEN, assignee: "bob" }, /bob has it/], [{ ...OPEN, status: "Closed" }, /not open/],
    [undefined, /not open/]]) {
    const { seen, run, world, record } = await prepared(t, { also: [{ key: "BLOG-2", title: "" }] },
      { readIssue: async () => issue });
    assert.equal(await takeOthers(run, world), false);
    assert.match(seen.said[0], why);
    assert.deepEqual([seen.corrected, record.data.also, record.data.talk.also.length], [[], undefined, 1]);
  }
});

test("what cannot go out goes back to Claude", async () => {
  const outside = { readPlace: async (on) => {
    if (on === "forum:9") throw new Error("The topic is closed.");
    return {};
  }, readIssue: async (key) => key === "BLOG-2" ? OPEN : { ...OPEN, restricted: true } };
  const problem = (answer) => problemWithPrepared(answer, { key: "BLOG-1" }, outside);
  assert.equal(await problem({ posts: [{ on: "forum:12", text: "![a](<a.png>)" }], alsoFixes: ["BLOG-2"] }), undefined);
  for (const [posts, alsoFixes, why] of [
    [[{ on: "forum:9", text: "Hi" }], [], /topic is closed/], [[{ on: "forum:12", text: " " }], [], /empty/],
    [[{ on: "jira:BLOG-2", text: "![a](<a.png>)" }], [], /only a message on the forum/],
    [[], ["BLOG-1"], /other issues only/], [[], ["BLOG-3"], /BLOG-3 is not an open issue/]]) {
    assert.match(await problem({ posts, alsoFixes }), why);
  }
});

test("a comment on the merged pull request is answered there, and no other one", async (t) => {
  const remark = { id: "comment-9", author: "ann", body: "Why?", url: "u#9" };
  const sent = [];
  const post = { on: "comment:comment-9", text: "Because." };
  const { run, record, world, seen } = await prepared(t, { posts: [{ ...post, title: "T", url: "u#9" }] },
    { sendReply: async (reply) => {
      sent.push(reply);
      return "comment-10";
    } });
  Object.assign(record.data, { repository: "x/y", publish: { url: "https://github.com/x/y/pull/12" },
    after: { heard: [remark], handled: ["comment-9"] } });
  assert.equal(await problemWithPrepared({ posts: [post] }, record.data, world), undefined);
  assert.match(await problemWithPrepared({ posts: [{ ...post, on: "comment:comment-1" }] }, record.data, world),
    /no such comment/);
  assert.equal(await sendPrepared(run, world), true);
  assert.deepEqual(sent, [{ repository: "x/y", number: 12, comment: remark, text: "Because.", known: ["comment-9"] }]);
  assert.deepEqual(record.data.after.handled, ["comment-9", "comment-10"]);
  assert.equal(seen.posted.length, 0);
});

test("a message that may be out stays known as such when Claude writes it again", async () => {
  const talk = { posts: [{ ...TOPIC, tried: true }, { ...TOPIC, text: "Other" }] };
  await keepPrepared(talk, { posts: [{ on: "forum:12", text: "Again" }, { on: "forum:12", text: "Other" },
    { on: "forum:13", text: "New" }],
    alsoFixes: ["BLOG-2", "BLOG-3"] }, { also: [{ key: "BLOG-3" }] },
  { readPlace: async (on) => ({ title: on, posts: 5 }), readIssue: async () => OPEN });
  assert.deepEqual(talk.posts.map(({ tried, posts }) => [tried, posts]), [[true, 5], [undefined, 5], [undefined, 5]]);
  assert.deepEqual(talk.also, [{ key: "BLOG-2", title: "The entries" }]);
});

test("nothing is posted on a closed topic nor on a restricted issue", async () => {
  const topic = async () => ({ title: "T", url: "u", closed: false, posts: [1, 2], leftOut: 3 });
  assert.deepEqual(await readPlace("forum:12", { topic }), { title: "T", url: "u", posts: 5 });
  await assert.rejects(readPlace("forum:12", { topic: async () => ({ ...await topic(), closed: true }) }), /is closed/);
  await assert.rejects(readPlace("jira:BLOG-2", { issue: async () => ({ restricted: true }) }), /restricted/);
});

const FIELDS = { fix: [], documentation: [], releaseNotes: [], resolution: [] };
const SOLVED = { fix: ["2.1"], documentation: ["N/A"], releaseNotes: [], resolution: ["Fixed"] };

test("an issue that the fix solved too is closed as Solved By, with the versions of the other one", async () => {
  const given = { key: "BLOG-1", solved: SOLVED };
  const fields = (now, more) => changesToSolve({ now: { ...FIELDS, ...now } }, { ...given, ...more })
    .map(({ field, to }) => [field, ...to]);
  const all = [["fix", "2.1"], ["documentation", "N/A"], ["resolution", "Solved By"]];
  assert.deepEqual(fields({}), all);
  assert.deepEqual(fields({ fix: ["2.1"], documentation: ["https://a"] }), [["resolution", "Solved By"]]);
  assert.deepEqual(fields({ resolution: ["Duplicate"] }), []);
  assert.deepEqual(fields({ fix: ["2.0.1"], resolution: ["Solved By"] }, { closed: true }), [["fix", "2.0.1", "2.1"]]);
});

test("the other issues are closed after the one of the run, or told as left to do", async (t) => {
  const data = { also: [{ key: "BLOG-2", title: "" }], after: { closed: true } };
  const readClosing = async (key) => ({ now: key === "BLOG-1" ? SOLVED : FIELDS });
  const done = await prepared(t, {}, { data: structuredClone(data), readClosing });
  await closeOthers(done.run, done.world);
  assert.deepEqual(done.seen.corrected.map(([key, changes]) => [key, changes.at(-1).to]), [["BLOG-2", ["Solved By"]]]);
  assert.equal(done.saved().also[0].closed, true);
  // Someone closed it in another way: a later backport does not change it either.
  const theirs = await prepared(t, {}, { data: structuredClone(data), readClosing: async (key) =>
    ({ now: key === "BLOG-1" ? SOLVED : { ...FIELDS, resolution: ["Won't Fix"] } }) });
  await closeOthers(theirs.run, theirs.world);
  await closeOthers(theirs.run, theirs.world);
  assert.deepEqual(theirs.seen.corrected, []);
  const open = await prepared(t, {}, { data: { ...structuredClone(data), after: {} }, readClosing });
  await closeOthers(open.run, open.world);
  assert.deepEqual(open.record.data.after.notes, ["Close BLOG-2 as Solved By BLOG-1, once BLOG-1 is closed."]);
  const failed = await prepared(t, {}, { data: structuredClone(data), readClosing: async () => {
    throw new Error("JIRA answered 500");
  } });
  await closeOthers(failed.run, failed.world);
  assert.match(failed.record.data.after.notes[0], /Close BLOG-2 .*could not \(JIRA answered 500\)/);
  assert.equal(failed.record.data.also[0].closed, undefined);
});

test("a message on the forum that gives people a day to object holds the merge until then", async (t) => {
  const { run, world, saved } = await prepared(t, { posts: [{ ...TOPIC, until: "2027-01-05" }] },
    { now: () => Date.parse("2026-12-29T10:00:00Z") });
  assert.equal(await sendPrepared(run, world), true);
  const { forum } = saved();
  assert.deepEqual([forum.id, forum.read, forum.holds, forum.waits.until],
    ["12", 4, true, new Date("2027-01-05T00:00:00").toISOString()]);
  // Without a day, nothing waits.
  const other = await prepared(t, { posts: [{ ...TOPIC, until: "" }] }, { now: () => 0 });
  await sendPrepared(other.run, other.world);
  assert.equal(other.saved().forum, undefined);
});

test("a message that may be out holds the merge too, but not one that the forum refused", async (t) => {
  const held = async (error) => {
    const { run, world, saved } = await prepared(t, { posts: [{ ...TOPIC, until: "2027-01-05" }] }, { now: () => 0,
      sendPost: async () => Promise.reject(error) });
    await sendPrepared(run, world);
    return saved().forum;
  };
  // Whose message is the last one is not known, so nobody's answer is taken for the operator's own.
  const forum = await held(new Error("socket hang up"));
  const authors = ["op", "bob", "ann", "op", "ann"];
  await lookAtHold({ forum }, {}, { readTopic: async () => ({ posts: authors.map((author, i) =>
    ({ number: i + 1, author })) }) });
  assert.deepEqual(objections(forum).map(({ by }) => by), ["op", "ann"]);
  assert.deepEqual([(await held(new Error("socket hang up"))).read, await held(Object.assign(new Error("Too short"),
    { refused: true }))], [3, undefined]);
});

test("a message with a day in another topic than the one the fix waits for is not posted", async (t) => {
  const { seen, run, world, record } = await prepared(t, { posts: [{ ...TOPIC, on: "forum:13", until: "2027-01-05" }] },
    { data: { forum: { id: "12", holds: true, url: "u" } } });
  assert.equal(await sendPrepared(run, world), false);
  assert.deepEqual([seen.posted.length, record.data.forum.id], [0, "12"]);
  assert.match(seen.said[0], /waits for another topic/);
});

test("the operator can change the day with the text", async (t) => {
  const { seen, run, world, saved } = await prepared(t, { posts: [{ ...TOPIC, until: "2027-01-05" }] },
    { now: () => 0, answers: [{ text: "On the 12th", until: "2027-01-12" }] });
  await editPost(run, world);
  assert.equal(seen.posted[0].text, "On the 12th");
  assert.equal(saved().forum.waits.until, new Date("2027-01-12T00:00:00").toISOString());
});

test("only a message on the forum can give a day, and a real one", async () => {
  const outside = { readPlace: async () => ({}) };
  const problem = (on, until) =>
    problemWithPrepared({ posts: [{ on, text: "Hi", until }] }, { key: "BLOG-1" }, outside);
  assert.equal(await problem("forum:12", "2027-01-05"), undefined);
  assert.equal(await problem("jira:BLOG-2", ""), undefined);
  for (const [on, until] of [["jira:BLOG-2", "2027-01-05"], ["forum:12", "2027-19-05"]]) {
    assert.match(await problem(on, until), /`until` must be a day/);
  }
  // Another topic would no longer be read.
  const posts = [{ on: "forum:12", text: "Hi", until: "2027-01-20" },
    { on: "forum:13", text: "Hi", until: "2027-01-10" }];
  const asked = (some, more) => problemWithPrepared({ posts: some }, { key: "BLOG-1", ...more }, outside);
  const forum = { id: "12", holds: true };
  assert.match(await asked(posts), /one topic only/);
  assert.match(await asked(posts.slice(1), { forum }), /waits for another topic/);
  assert.equal(await asked(posts.slice(0, 1), { forum }), undefined);
});
