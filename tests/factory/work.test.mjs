import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  approvePull, describePull, linesOf, nameEntry, partsOf, postReview, postText, readEntry,
} from "../../factory/lib/entry.mjs";
import { postReply, readTopic } from "../../factory/lib/forum.mjs";
import {
  approveFromWork, endWork, goOnWithWork, isClaudesTurn, isSecret, leftOf, postFromWork, problemWithTexts,
  readDescribed, readOwn, readWorks, sayInWork, sendFromWork, toApprove, waitInWork,
} from "../../factory/lib/work.mjs";
import { publicOf } from "../../factory/lib/run/world.mjs";
import { startsOf } from "../../factory/web/work.js";

const NOW = Date.parse("2026-12-28T10:00:00Z");
const CREDIT = "PS: This post was co-written with Claude Code.";
const PULL = "gh:x/y#3";
const TOPIC = "forum:12";
const config = { images: [], work: { model: "m", budgetUsd: 5, minutes: 1 } };
const step = (id) => ({ id, kind: "pr", label: id, url: `https://x/${id}`, what: "answer", notes: [] });
const ENTRY = { title: "A change", steps: [step(PULL), step(TOPIC)] };
const pull = (more = {}) => ({ id: PULL, kind: "pull request", url: "https://x/3", head: "abc",
  lines: { "A.java": [1, 2, 3, 9] }, comments: [{ id: "inline-4", thread: 4, body: "Why?" }], ...more });
const topic = (more = {}) => ({ id: TOPIC, kind: "topic", url: "https://f/12", posts: [{ number: 2 }], ...more });
const text = (more = {}) => ({ on: PULL, to: "", path: "", line: 0, about: "", text: "T", security: false, ...more });
const NO_CODE = { commit: "", functionalTests: [], guards: [] };
const answer = (texts = [], more = {}) => ({ reply: "R", texts, next: [], approve: false, code: NO_CODE, ...more });

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-work-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** When the texts are posted. */
const POSTED = Date.parse("2027-01-01T00:00:00Z");
/** What the work does outside, where each session gives the next of `answers`. */
function world(answers, { entries = [pull(), topic()], pom = true } = {}) {
  const seen = { asked: [], repositories: [], posted: [], restored: 0 };
  return { seen, root, partsOf, now: () => POSTED, operator: async () => "Ann",
    readEntry: async (id) => {
      const found = entries.find((one) => one.id === id);
      if (found instanceof Error || !found) throw new Error(`Not everyone can read ${id}`);
      return found;
    },
    checkoutPrivate: async (about, folder) => {
      seen.repositories.push(about);
      mkdirSync(folder);
      return { url: "url", from: "f00" };
    },
    checkout: async (repository, folder) => {
      seen.repositories.push(repository);
      mkdirSync(folder);
      if (pom) writeFileSync(join(folder, "pom.xml"), "<project/>");
      return "url";
    },
    prepare: async (name, { web }) => {
      seen.web = web;
    },
    removeSandbox: async () => {},
    saveSession: async () => Buffer.from("archive"),
    restoreSession: async () => {
      seen.restored += 1;
    },
    runSession: async (_, asked) => {
      seen.asked.push(asked);
      const given = answers.shift();
      if (given === "cap") return { id: "s", status: "cost cap", log: "", costUsd: seen.asked.length };
      if (given instanceof Error) return { status: "failed", detail: given.message, log: "", costUsd: 1 };
      return { id: "s", status: "done", costUsd: seen.asked.length, log: "log", answer: given };
    },
    postReview: async (entry, texts) => {
      seen.posted.push(["review", ...texts.map((one) => one.text)]);
      return "https://x/review";
    },
    postText: async (entry, one) => {
      seen.posted.push([entry.id, one.to, one.text]);
      return "https://x/text";
    } };
}
const say = (words, entry = ENTRY) => sayInWork(root, { id: PULL, words, entry }, NOW);
const goOn = (outside) => goOnWithWork({ root, config, id: PULL }, outside);

test("one session answers the operator again and again, with what changed meanwhile", async () => {
  const entries = [pull(), topic()];
  const outside = world([answer(), answer(), answer()], { entries });
  await say(" Review it ");
  assert.equal(isClaudesTurn((await readWorks(root))[0]), true);
  await assert.rejects(say("And now?"), /did not answer yet/);
  await goOn(outside);
  await say("Why?");
  await goOn(outside);
  entries[1] = topic({ posts: [{ number: 2 }, { number: 3, text: "A new one" }] });
  await say("And now?");
  await goOn(outside);
  const [first, second, third] = outside.seen.asked;
  // Its lines are told as ranges: a large change has thousands.
  assert.match(first.prompt, /"1-3",\s+"9-9"[^]*Review it$/);
  assert.deepEqual([first.resume, second.resume, second.budgetUsd, outside.seen.restored], [undefined, "s", 6, 2]);
  assert.doesNotMatch(second.prompt, /DATA-/);
  assert.match(third.prompt, /no longer as you read it[^]*A new one/);
  assert.deepEqual(outside.seen.repositories, ["x/y", "x/y", "x/y"]);
  const [work] = await readWorks(root);
  assert.deepEqual([work.rounds.length, isClaudesTurn(work), work.costUsd], [3, false, 3]);
  assert.equal(existsSync(join(root, "waiting", "work", "on-gh-x-y-3", "checkout")), false);
});

test("a page left open does nothing with an answer that is no longer the last one", async () => {
  const outside = world([answer([text({ text: "Old" })], { approve: true }),
    answer([text({ on: TOPIC, text: "New" })])]);
  await say("Review it");
  await goOn(outside);
  await say("Ask on the forum instead");
  await goOn(outside);
  const old = { id: PULL, shown: 1 };
  for (const act of [() => postFromWork(root, { ...old, texts: [{ number: 1, text: "Old" }] }, outside),
    () => approveFromWork(root, old, outside), () => sendFromWork(root, old, outside),
    () => waitInWork(root, old, outside), () => sayInWork(root, { ...old, words: "And?" }, 0)]) {
    await assert.rejects(act(), /something came since what you read here/);
  }
  assert.deepEqual([outside.seen.posted, (await readWorks(root))[0].rounds.length], [[], 2]);
  await postFromWork(root, { ...old, shown: 2, texts: [{ number: 1, text: "New" }] }, outside);
  assert.deepEqual(outside.seen.posted, [[TOPIC, "", "New"]]);
});

test("Claude can write an answer in a topic that the conversation did not have", async () => {
  const other = topic({ id: "forum:99", url: "https://forum/99" });
  const outside = world([answer([text({ on: "forum:98" })]), answer([text({ on: "forum:99", text: "I agree" })]),
    answer()], { entries: [pull(), topic(), other] });
  await say("Conclude the topic");
  await goOn(outside);
  // Nobody can read the first one.
  assert.match(outside.seen.asked[1].prompt, /Nothing here has this id: `on`: "forum:98"/);
  const [{ steps }] = await readWorks(root);
  assert.deepEqual(steps.at(-1), { id: "forum:99", kind: "topic", url: "https://forum/99", label: "forum 99",
    what: "Claude wrote an answer there", notes: [], added: true });
  await postFromWork(root, { id: PULL, texts: [{ number: 1, text: "I agree" }] }, outside);
  assert.deepEqual(outside.seen.posted, [["forum:99", "", "I agree"]]);
  // It is now a part of the conversation, which had no change.
  await say("Thanks");
  await goOn(outside);
  assert.doesNotMatch(outside.seen.asked[2].prompt, /no longer as you read it/);
});

test("an answer on another pull request does not make its code the work, and goes when it can no longer be read",
  async () => {
    const other = toPush({ id: "gh:x/z#5" });
    const entries = [pull({ canPush: false }), topic(), other];
    const outside = withCode(world([answer([text({ on: other.id })]), answer([], { code: CODE }), answer(), answer()],
      { entries }), []);
    await say("Tell them");
    await goOn(outside);
    await say("Change it");
    await goOn(outside);
    assert.match(outside.seen.asked[2].prompt, /No pull request here can get code from you/);
    assert.equal(outside.seen.onto.length, 0);
    entries.pop();
    await say("And now?");
    assert.equal((await goOn(outside)).stopped, undefined);
    assert.equal((await readWorks(root))[0].steps.length, 2);
  });

test("what is private is never added to a conversation that reads the web", async () => {
  const secret = topic({ id: "forum:99", private: true });
  const outside = world([answer([text({ on: "forum:99" })]), answer()], { entries: [pull(), topic(), secret] });
  await say("Look");
  await goOn(outside);
  assert.match(outside.seen.asked[1].prompt, /Nothing here has this id/);
  assert.equal((await readWorks(root))[0].steps.length, 2);
});

test("what only some can read never reaches a session", async () => {
  const outside = world([], { entries: [pull()] });
  await say("Review it");
  assert.match((await goOn(outside)).stopped, /Not everyone can read forum:12/);
  assert.equal(outside.seen.asked.length, 0);
});

test("an answer whose texts cannot be posted is asked again", async () => {
  const problem = (one, entries = [pull(), topic()]) => problemWithTexts(answer([text(one)]), entries);
  for (const right of [{}, { path: "A.java", line: 9 }, { to: "inline-4" }, { on: TOPIC, to: "2" }, { on: TOPIC }]) {
    assert.equal(problem(right), undefined);
  }
  assert.match(problem({ path: "A.java", line: 5 }), /no comment on the line 5 of A\.java/);
  assert.match(problem({ path: "B.java", line: 1 }), /no comment on the line/);
  assert.match(problem({ on: TOPIC, path: "A.java", line: 1 }), /Only a pull request has lines/);
  assert.match(problem({ path: "A.java", line: 1, to: "inline-4" }), /not both/);
  assert.match(problem({ on: TOPIC, to: "7" }), /nothing to answer at "7"/);
  assert.match(problem({ on: "gh:x/z#1" }), /this id/);
  assert.match(problem({ on: "jira:X-1", to: "2" }, [{ id: "jira:X-1", kind: "issue", comments: [] }]), /nothing to/);
  assert.match(problemWithTexts(answer([], { reply: " " }), []), /empty/);
});

test("only what the operator posts goes out, with their words, and never twice", async () => {
  const outside = world([answer([text({ path: "A.java", line: 1 }), text({ text: "Whole" }), text({ to: "inline-4" }),
    text({ on: TOPIC }), text({ security: true })]), answer()]);
  await say("Review it");
  await goOn(outside);
  assert.equal(outside.seen.posted.length, 0);
  const at = async () => (await readWorks(root))[0].at;
  assert.notEqual(await at(), new Date(POSTED).toISOString());
  const post = (...texts) => postFromWork(root, { id: PULL, texts }, outside);
  const both = [{ number: 1, text: "Mine" }, { number: 2, text: "Whole" }];
  await post(...both);
  assert.equal(await at(), new Date(POSTED).toISOString());
  await post(...both);
  await post({ number: 3, text: "Because" });
  await post({ number: 4, text: " To all " });
  // The author of the pull request is told once of all that is new.
  assert.deepEqual(outside.seen.posted, [["review", "Mine", "Whole"], [PULL, "inline-4", "Because"],
    [TOPIC, "", "To all"]]);
  await assert.rejects(post({ number: 5, text: "T" }), /vulnerability/);
  await assert.rejects(post({ number: 6, text: "T" }), /no such text/);
  await say("Go on");
  await goOn(outside);
  assert.match(outside.seen.asked[1].prompt, /They posted these texts[^]*"Mine"[^]*https:\/\/x\/review/);
});

test("what an answer leaves to the operator is counted, without what they cannot post from here", () => {
  const rounds = [{ answer: { texts: [text(), text({ posted: "https://x/1" }), text({ security: true })] } }];
  assert.deepEqual(leftOf({ rounds, code: {} }), { post: 1, posted: 1, send: true, sent: false,
    approve: false, approved: false, settled: false });
  assert.deepEqual(leftOf({ rounds, code: { sent: "https://x/c" } }), { post: 1, posted: 1, send: false, sent: true,
    approve: false, approved: false, settled: false });
});

test("what the operator changed in a text goes with their next question", async () => {
  const outside = world([answer([text({ text: "Long" }), text({ text: "Same" })]), answer([text()]), answer()]);
  await say("Draft it");
  await goOn(outside);
  const texts = [{ number: 1, text: "Mine" }, { number: 2, text: "Same\n" }, { number: 9, text: "Nothing" }];
  await sayInWork(root, { id: PULL, words: "Shorter", texts }, NOW);
  await goOn(outside);
  assert.match(outside.seen.asked[1].prompt, /"text": "Mine",\s+"posted": "not yet"[^]*Shorter$/);
  assert.doesNotMatch(outside.seen.asked[1].prompt, /Same|Nothing/);
  // The texts that came since take their place.
  await say("And now?");
  await goOn(outside);
  assert.doesNotMatch(outside.seen.asked[2].prompt, /Mine/);
});

test("a post without an answer may be there, and one that was refused is not", async () => {
  const outside = world([answer([text(), text({ on: TOPIC })])]);
  await say("Review it");
  await goOn(outside);
  const last = async () => (await readWorks(root))[0].rounds[0].answer.texts.map(({ tried, posted }) =>
    [Boolean(tried), Boolean(posted)]);
  outside.postReview = async () => {
    assert.deepEqual((await last())[0], [true, false]);
    throw new Error("No answer");
  };
  outside.postText = async () => {
    throw Object.assign(new Error("Closed"), { refused: true });
  };
  await assert.rejects(postFromWork(root, { id: PULL, texts: [{ number: 1, text: "T" }] }, outside), /may be posted/);
  await assert.rejects(postFromWork(root, { id: PULL, texts: [{ number: 2, text: "T" }] }, outside), /Nothing was/);
  assert.deepEqual(await last(), [[true, false], [false, false]]);
});

test("a session that stopped is tried again, then replaced by a new one that knows what was said", async () => {
  const outside = world([answer(), new Error("cut"), new Error("cut"), answer()]);
  await say("Review it");
  await goOn(outside);
  await say("Why?");
  assert.match((await goOn(outside)).stopped, /cut/);
  await goOn(outside);
  const work = await goOn(outside);
  assert.equal(work.stopped, undefined);
  assert.deepEqual(outside.seen.asked.map(({ resume }) => resume), [undefined, "s", "s", undefined]);
  assert.match(outside.seen.asked[3].prompt, /"operator": "Review it",\s+"you": "R"[^]*Why\?$/);
});

test("work that ended starts anew, and only on what still waits", async () => {
  await say("Review it");
  await endWork(root, { id: PULL });
  assert.deepEqual(await readWorks(root), []);
  await assert.rejects(say("Again", null), /does not wait for you/);
  await say("Again");
  assert.deepEqual((await readWorks(root))[0].rounds.map(({ said }) => said), ["Again"]);
});

test("only the ids of the daily close are read", () => {
  assert.deepEqual([partsOf(PULL), partsOf(TOPIC), partsOf("op:DA-1")],
    [{ repository: "x/y", number: 3 }, { topic: 12 }, { key: "DA-1" }]);
  for (const id of ["gh:x/y", "gh:../y/z#1", "jira:../X-1", "forum:a", "x", ""]) {
    assert.throws(() => partsOf(id), /cannot work on/);
  }
});

test("a comment goes on a line that GitHub shows, even when the code looks like a header", () => {
  const diff = ["diff --git a/A.java b/A.java", "--- a/A.java", "+++ b/A.java", "@@ -1,3 +1,3 @@ class A", " one",
    "-two", "--- two", "+++ b/no", " three", "\\ No newline at end of file", "@@ -9 +10 @@", "+ten",
    "diff --git a/B b/B", "--- a/B", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone", ""].join("\n");
  assert.deepEqual(linesOf(diff), { "A.java": [1, 2, 3, 10] });
  // As git writes them.
  const named = (name) => linesOf(`--- ${name}\n+++ ${name}\n@@ -1 +1 @@\n-a\n+b\n`);
  assert.deepEqual([named("b/My Page.xml\t"), named('"b/\\303\\211t\\303\\251 \\"1\\".xml"')],
    [{ "My Page.xml": [1] }, { 'Été "1".xml': [1] }]);
});

const CODE = { commit: "X-1: T", functionalTests: [], guards: [] };
/** Adds what a change of the code needs: each take of the files gives the next of `patches`. */
function withCode(outside, patches, { gone = [], verdict = async () => ({ checks: ["Built"] }) } = {}) {
  const { seen } = outside;
  const changesOf = (patch) => patch.length === 0 ? [] : [{ status: "M", path: "src/A.java", id: "1",
    added: patch.toString().split("\n"), removed: [] }];
  Object.assign(seen, { kept: [], onto: [], verified: [], commits: [], pushed: [] });
  return Object.assign(outside, {
    openBase: async ({ base, onto }) => {
      seen.onto.push(onto ?? base);
      return onto ?? "b0";
    },
    sendPatch: async (name, patch) => {
      // The sandboxes of the checks get it too.
      if (!name.endsWith("-check")) seen.kept.push(patch.toString());
    },
    takePatch: async (name, onto) => {
      assert.equal(onto, "b0");
      const patch = Buffer.from(patches.shift());
      return { patch, changes: changesOf(patch) };
    },
    ownChange: async ({ patch }) => ({ own: Buffer.from(patch.toString().replace("theirs", "")), from: "m0", gone }),
    readChanges: async (_, from, own) => changesOf(own),
    problemWithNames: async () => undefined, freeGigabytes: async () => 50, readyTemplate: async () => {},
    dependentsOf: async () => undefined,
    verify: async () => {
      seen.verified.push(1);
      return { log: "", ...await verdict(seen.verified.length) };
    },
    makeCommit: async ({ fix, message, parent }) => {
      seen.commits.push([fix.toString(), message, parent]);
      return "c1";
    },
    pushCommit: async ({ branch, commit, previous, remote }) => seen.pushed.push([branch, commit, previous, remote]),
  });
}
const toPush = (more) => pull({ state: "open", base: "stable", branch: "fix", from: "x/y", canPush: true, ...more });
const send = (outside) => sendFromWork(root, { id: PULL }, outside);

test("Claude finishes the code of a pull request, which goes out once, when the operator says so", async () => {
  const entries = [toPush({ from: "ann/y" }), topic()];
  const outside = withCode(world([answer([], { code: CODE }), answer([], { code: CODE }), answer(), answer()],
    { entries }), ["theirs", "theirs mine"], { gone: ["B.java"] });
  await say("Finish it");
  await goOn(outside);
  const { seen } = outside;
  // It had left the files as the pull request has them.
  assert.match(seen.asked[1].prompt, /leave `code\.commit` empty/);
  assert.deepEqual([seen.onto, seen.verified.length, await readOwn(root, PULL)], [["stable"], 1, " mine"]);
  const [work] = await readWorks(root);
  assert.deepEqual(work.code.checks, ["To look at: the pull request no longer changes B.java.", "Built"]);
  assert.equal(seen.pushed.length, 0);
  // A question keeps the change, and the session finds it in its files.
  await say("Why?");
  await goOn(outside);
  assert.deepEqual([seen.kept, seen.onto[1]], [["theirs mine"], "b0"]);
  assert.match(seen.asked[2].prompt, /is in the files as you left it/);
  await send(outside);
  assert.deepEqual(seen.commits, [["theirs mine",
    "X-1: T\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n", "abc"]]);
  assert.deepEqual(seen.pushed, [["fix", "c1", "abc", "https://github.com/ann/y.git"]]);
  await assert.rejects(send(outside), /no change to send/);
  assert.match((await readWorks(root))[0].code.sent, /3\/commits\/c1$/);
  await say("And now?");
  await goOn(outside);
  assert.match(seen.asked[3].prompt, /The operator sent your change/);
  assert.equal(seen.kept.length, 1);
});

test("a change that a check refuses goes back to Claude, and one whose message alone changed is not built again",
  async () => {
    const again = { ...CODE, commit: "X-1: Other" };
    const outside = withCode(world([answer([], { code: CODE }), answer([], { code: CODE }),
      answer([], { code: again })], { entries: [toPush(), topic()] }), ["theirs a", "theirs b", "theirs b"],
    { verdict: async (time) => time === 1 ? { problem: "It does not build" } : { checks: [] } });
    await say("Finish it");
    await goOn(outside);
    assert.match(outside.seen.asked[1].prompt, /It does not build/);
    await say("Another message");
    await goOn(outside);
    assert.deepEqual([outside.seen.verified.length, (await readWorks(root))[0].code.commit], [2, "X-1: Other"]);
    await send(outside);
    assert.deepEqual(outside.seen.pushed, [["fix", "c1", "abc", undefined]]);
  });

test("a change is only read in a repository that Maven does not build", async () => {
  const outside = withCode(world([answer([], { code: CODE })], { entries: [toPush(), topic()], pom: false }),
    ["theirs mine"]);
  await say("Finish it");
  assert.equal((await goOn(outside)).stopped, undefined);
  const [{ code }] = await readWorks(root);
  assert.deepEqual([outside.seen.verified, code.unbuilt], [[], true]);
  assert.match(code.checks.join(), /no pom\.xml[^]*It ran nothing/);
  await send(outside);
  assert.equal(outside.seen.pushed.length, 1);
});

test("a change is kept when its checks cannot run, and the next try goes on with it", async () => {
  const outside = withCode(world([answer([], { code: CODE }), answer([], { code: CODE })],
    { entries: [toPush(), topic()] }), ["theirs mine", "theirs mine", "theirs mine"]);
  let templates = 0;
  outside.readyTemplate = async () => {
    templates += 1;
    if (templates === 1) throw new Error("Maven Central is down");
  };
  await say("Finish it");
  assert.match((await goOn(outside)).stopped, /is down/);
  await goOn(outside);
  assert.deepEqual([outside.seen.kept, outside.seen.asked[1].resume], [["theirs mine"], "s"]);
  assert.match(outside.seen.asked[1].prompt, /in the files as you left it: it was stopped/);
  const [{ code, stopped }] = await readWorks(root);
  assert.deepEqual([code.commit, stopped], ["X-1: T", undefined]);
});

test("a session that its cap stops goes on with its files", async () => {
  const outside = withCode(world(["cap", answer(), answer([], { code: CODE })], { entries: [toPush(), topic()] }),
    ["theirs half", "theirs all"]);
  await say("Finish it");
  assert.match((await goOn(outside)).stopped, /cost cap/);
  await goOn(outside);
  // An answer without the change keeps it too.
  await say("Go on");
  await goOn(outside);
  const { seen } = outside;
  assert.deepEqual(seen.asked.map(({ resume }) => resume), [undefined, "s", "s"]);
  assert.deepEqual([seen.kept, seen.onto], [["theirs half", "theirs half"], ["stable", "b0", "b0"]]);
  assert.match(seen.asked[1].prompt, /in the files as you left it: it was stopped/);
  const [{ code, draft }] = await readWorks(root);
  assert.deepEqual([code.commit, draft], ["X-1: T", undefined]);
});

test("a checked change that a stopped session left as it was is still a checked one", async () => {
  const outside = withCode(world([answer([], { code: CODE }), "cap", answer()], { entries: [toPush(), topic()] }),
    ["theirs all", "theirs all"]);
  await say("Finish it");
  await goOn(outside);
  await say("Is it right?");
  assert.match((await goOn(outside)).stopped, /cost cap/);
  await goOn(outside);
  assert.match(outside.seen.asked[2].prompt, /which is not sent yet, is in the files/);
  const [{ code, draft }] = await readWorks(root);
  assert.deepEqual([code.commit, draft], ["X-1: T", undefined]);
});

test("a browser test that Claude changes must be named, to run", async () => {
  const outside = withCode(world([answer([], { code: CODE }), answer([], { code: { ...CODE,
    functionalTests: [{ module: "a-test-docker", select: "BlogIT" }] } })], { entries: [toPush(), topic()] }),
  ["theirs a", "theirs a"]);
  Object.assign(outside, { knownImages: async () => [], browsersIn: async () => [], sendImages: async () => {},
    giveDownloads: async () => {} });
  outside.readChanges = async () => [{ status: "A", path: "a-test-docker/src/test/it/org/BlogIT.java", id: "2",
    added: ["    @Test", "    void opens()"], removed: [] }];
  await say("Finish it");
  await goOn(outside);
  assert.match(outside.seen.asked[1].prompt, /You changed .*BlogIT\.java: name it in functionalTests/);
  assert.match((await readWorks(root))[0].code.checks[0], /not run without the change: .*BlogIT/);
});

test("nothing is sent over what someone else pushed, nor where the operator cannot push", async () => {
  const entries = [toPush(), topic()];
  const outside = withCode(world([answer([], { code: CODE }), answer()], { entries }), ["theirs a"]);
  await say("Finish it");
  await goOn(outside);
  entries[0] = toPush({ head: "def" });
  await assert.rejects(send(outside), /Not sent/);
  assert.equal(outside.seen.pushed.length, 0);
  await say("Go on");
  await goOn(outside);
  assert.match(outside.seen.asked[1].prompt, /other commits since your change/);
  assert.deepEqual([outside.seen.kept, outside.seen.onto], [[], ["stable", "stable"]]);
  // The page no longer offers it.
  assert.equal((await readWorks(root))[0].code, undefined);
  await endWork(root, { id: PULL });
  for (const more of [{ canPush: false }, { state: "closed" }]) {
    const closed = withCode(world([answer([], { code: CODE }), answer()], { entries: [toPush(more), topic()] }), []);
    await say("Finish it");
    await goOn(closed);
    assert.match(closed.seen.asked[1].prompt, /No pull request here can get code/);
    await endWork(root, { id: PULL });
  }
});

test("a private pull request has no web, and its texts only go where it is", async () => {
  const open = topic();
  const outside = world([answer([text({ on: TOPIC })]), answer([text({ security: true })]), answer()],
    { entries: [pull({ private: true, base: "master" }), open] });
  await say("Review it");
  await goOn(outside);
  const [first, again] = outside.seen.asked;
  assert.equal(outside.seen.web, false);
  assert.deepEqual([first, again].map(({ tools }) => tools.includes("WebSearch")), [false, false]);
  assert.deepEqual(outside.seen.repositories, [{ repository: "x/y", number: 3, base: "master" }]);
  assert.match(first.prompt, /git diff f00 HEAD/);
  assert.match(again.prompt, /Anyone can read it/);
  await postFromWork(root, { id: PULL, texts: [{ number: 1, text: "T" }] }, outside);
  assert.deepEqual(outside.seen.posted, [["review", "T"]]);
  // What the session knows does not become public with the repository.
  outside.readEntry = async (id) => id === PULL ? pull() : open;
  await say("And now?");
  assert.match((await goOn(outside)).stopped, /no longer private/);
  assert.equal(outside.seen.asked.length, 2);
});

test("a session on what anyone can read has the web", async () => {
  const outside = world([answer()]);
  await say("Review it");
  await goOn(outside);
  assert.equal(outside.seen.web, true);
  assert.ok(outside.seen.asked[0].tools.includes("WebSearch"));
});

test("the private fork of an advisory is read, and gets reviews only", async () => {
  // GitHub says so there, and the truth in what it says of the repository.
  const about = { base: { repo: { private: false }, ref: "master" }, head: { sha: "abc" }, state: "open" };
  const said = { id: 7, user: { login: "ann", type: "User" }, body: "Which one?\nA or B", html_url: "https://x/7" };
  const report = { id: 8, user: { login: "scan", type: "Bot" }, body: "No alert", html_url: "https://x/8" };
  let refusal = "HTTP 404";
  const sent = [];
  const runner = async (_, args, { input } = {}) => {
    const given = (value) => ({ code: 0, stderr: "", stdout: Buffer.from(JSON.stringify(value)) });
    if (input) {
      sent.push([args[1], JSON.parse(input)]);
      return given({ html_url: "https://x/review" });
    }
    if (args[1] === "graphql") {
      return given({ data: { repository: { pullRequest: { comments: { nodes: [said, report] } } } } });
    }
    // What GitHub refuses there.
    if (/\/(issues|commits)\//.test(args[1])) return { code: 1, stdout: Buffer.from(""), stderr: refusal };
    if (args[1] === "repos/x/y") return given({ private: true });
    if (args[1] === "user") return given({ login: "ann" });
    return given(/pulls\/3$/.test(args[1]) ? about : []);
  };
  const entry = await readEntry(PULL, { runner });
  assert.deepEqual([entry.private, entry.comments.map(({ id, author }) => [id, author])],
    [true, [["comment-7", "ann"]]]);
  assert.equal(await postText(entry, text({ to: "comment-7", text: "A" }), { runner }), "https://x/review");
  await postReview(entry, [text()], runner);
  assert.deepEqual(sent.map(([path, { event, body }]) => [path, event, body]), [
    ["repos/x/y/pulls/3/reviews", "COMMENT", `> Which one?\n\nA\n\n${CREDIT}`],
    ["repos/x/y/pulls/3/reviews", "COMMENT", `T\n\n${CREDIT}`]]);
  // One that the operator starts by its address never gets a card either.
  about.user = { login: "ann" };
  const named = await nameEntry(PULL, { runner });
  assert.deepEqual([named.private, named.theirs], [true, false]);
  await sayInWork(root, { id: PULL, words: "Review it", entry: named }, NOW);
  assert.equal(isSecret((await readWorks(root))[0]), true);
  // Checks that could not be read are not "no checks".
  refusal = "HTTP 502";
  await assert.rejects(readEntry(PULL, { runner }), /502/);
});

test("the operator can push to the repository, to a fork open to its committers, and to their own", async () => {
  const canPush = async (from, { open = false, mine = [] } = {}) => {
    const about = { state: "open", base: { ref: "master" }, maintainer_can_modify: open,
      head: { sha: "abc", ref: "fix", repo: from && { full_name: from } } };
    const entry = await readEntry(PULL, { runner: async (_, args) => {
      const [, name] = /^repos\/(\w+\/\w+)$/.exec(args[1]) ?? [];
      const found = name ? { private: false, permissions: { push: mine.includes(name) } }
        : /pulls\/3$/.test(args[1]) ? about : /commits/.test(args[1]) ? {} : [];
      return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify(found)) };
    } });
    return entry.canPush;
  };
  assert.deepEqual([await canPush("x/y", { mine: ["x/y"] }), await canPush("x/y")], [true, false]);
  assert.deepEqual([await canPush("ann/y", { mine: ["x/y"], open: true }), await canPush("ann/y", { mine: ["x/y"] }),
    await canPush("ann/y", { open: true }), await canPush("ann/y", { mine: ["ann/y"] })], [true, false, false, true]);
  // The fork was deleted.
  assert.equal(await canPush(undefined, { mine: ["x/y"], open: true }), false);
});

test("the operator can change the description of any pull request of their repository, and of their own", async () => {
  const canEdit = async (author, push) => (await readEntry(PULL, { runner: async (_, args) => {
    const found = args[1] === "user" ? { login: "ann" }
      : args[1] === "repos/x/y" ? { private: false, permissions: { push } }
        : args[1] === "repos/ann/y" ? { permissions: { push: true } }
          : /pulls\/3$/.test(args[1]) ? { state: "open", user: { login: author }, base: { ref: "master" },
            head: { sha: "abc", ref: "fix", repo: { full_name: "ann/y" } } } : /commits/.test(args[1]) ? {} : [];
    return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify(found)) };
  } })).canEdit;
  // To push to the branch, as to that of bob here, is not enough.
  assert.deepEqual([await canEdit("bob", true), await canEdit("ann", false), await canEdit("bob", false)],
    [true, true, false]);
});

test("the private fork of an advisory is read into the clone of its public repository", () => {
  assert.deepEqual(["x/y-ghsa-ab12-cd34-ef56", "x/y-ghsa-notes", "x/y"].map(publicOf),
    ["x/y", "x/y-ghsa-notes", "x/y"]);
});

test("an issue or a topic that is restricted is refused", async () => {
  await assert.rejects(readEntry("jira:X-1", { issue: async () => undefined }), /Not everyone can read X-1/);
  await assert.rejects(readEntry("jira:X-1", { issue: async () => ({ restricted: true }) }), /Not everyone/);
  await assert.rejects(readTopic(12, { request: async () => new Response("", { status: 403 }) }), /Not everyone/);
});

test("what the operator names by its address starts like what the daily close found", async () => {
  const topic = async () => ({ title: "New event", url: "https://forum/t/12" });
  assert.deepEqual(await nameEntry("forum:12", { topic }), { title: "New event", theirs: false,
    steps: [{ id: "forum:12", kind: "topic", url: "https://forum/t/12", label: "forum 12", what: "you started on it",
      notes: [] }] });
  const entry = await nameEntry("forum:12", { topic });
  await sayInWork(root, { id: "forum:12", words: "Who thinks what?", entry }, NOW);
  assert.equal((await readWorks(root))[0].title, "New event");
  await assert.rejects(nameEntry("jira:X-1", { issue: async () => undefined }), /Not everyone can read X-1/);
});

test("a long topic is read from its first post, then its last ones, without the account of the operator", async () => {
  const post = (id) => ({ id, post_number: id, username: "ann", raw: `post ${id}` });
  const urls = [];
  const found = await readTopic(12, { most: 3, request: async (url, { headers }) => {
    urls.push(url);
    assert.deepEqual(Object.keys(headers), ["Accept"]);
    return Response.json(url.includes("posts.json") ? { post_stream: { posts: [post(4), post(5)] } }
      : { title: "T", slug: "t", tags: ["a", { name: "b" }], post_stream: { stream: [1, 2, 3, 4, 5],
        posts: [post(1), post(2)] } });
  } });
  assert.match(urls[1], /post_ids\[\]=4&post_ids\[\]=5$/);
  assert.deepEqual([found.posts.map((one) => one.text), found.leftOut, found.tags, found.url],
    [["post 1", "post 4", "post 5"], 2, ["a", "b"], "https://forum.xwiki.org/t/t/12"]);
});

test("each text is posted in its place, and says that it was written with Claude", async () => {
  const sent = [];
  const runner = async (_, args, { input } = {}) => {
    if (input) sent.push([args[1], JSON.parse(input)]);
    const answered = input ? { id: 9, html_url: "https://x/9" } : [];
    return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify(answered)) };
  };
  const at = { path: "A.java", line: 2, text: "Here " };
  assert.equal(await postReview(pull(), [at, { text: "Whole" }], runner), "https://x/9");
  assert.equal(await postReview(pull(), [{ text: "Alone" }], runner), "https://x/9");
  assert.equal(await postText(pull(), { to: "inline-4", text: "So" }, { runner }), "https://x/3#discussion_r9");
  assert.deepEqual(sent, [
    ["repos/x/y/pulls/3/reviews", { commit_id: "abc", event: "COMMENT", body: `Whole\n\n${CREDIT}`,
      comments: [{ path: "A.java", line: 2, side: "RIGHT", body: "Here" }] }],
    ["repos/x/y/issues/3/comments", { body: `Alone\n\n${CREDIT}` }],
    ["repos/x/y/pulls/3/comments/4/replies", { body: `So\n\n${CREDIT}` }]]);
  let asked;
  const entry = { id: "op:DA-1", url: "https://op/DA-1" };
  assert.equal(await postText(entry, { text: "So" }, { correct: async (...given) => {
    asked = given;
  } }), "https://op/DA-1");
  assert.deepEqual([asked[0], asked[1][0].to, asked[1][0].notify], ["DA-1", [`So\n\n${CREDIT}`], true]);
  const request = async (url, { body }) => {
    sent.push(JSON.parse(body));
    return Response.json({ post_number: 5 });
  };
  const reply = (given) => postReply(given, { headers: { "Api-Key": "k" }, request });
  assert.equal(await postText(topic(), { to: "2", text: "So" }, { reply }), "https://forum.xwiki.org/t/12/5");
  assert.deepEqual(sent.at(-1), { topic_id: 12, raw: `So\n\n${CREDIT}`, reply_to_post_number: 2 });
});

test("an answer on the forum shows its pictures, and is not posted when one cannot be uploaded", async () => {
  const sent = [];
  let status = 200;
  const request = async (url, { body }) => {
    sent.push([new URL(url).pathname, body]);
    if (/uploads/.test(url)) return Response.json({ short_url: "upload://x.png" }, { status });
    return Response.json({ post_number: 5 });
  };
  const post = () => postReply({ topic: 12, body: "![it](<a b.png>)", pictures: { "a b.png": Buffer.from("png") } },
    { headers: { "Api-Key": "k" }, request });
  await post();
  assert.deepEqual(sent.map(([path]) => path), ["/uploads.json", "/posts.json"]);
  assert.equal(JSON.parse(sent[1][1]).raw, "![it](upload://x.png)");
  status = 502;
  await assert.rejects(post(), ({ refused }) => refused === true);
  assert.equal(sent.length, 3);
});

test("GitHub that refuses a comment did not post it, and one that breaks may have", async () => {
  for (const [stderr, refused] of [["gh: Validation Failed (HTTP 422)", true], ["gh: HTTP 502", false]]) {
    await assert.rejects(postReview(pull(), [text()], async () => ({ code: 1, stdout: Buffer.from(""), stderr })),
      (error) => error.refused === refused);
  }
});

test("the operator approves the pull request of someone else, as Claude read it or as they changed it", async () => {
  const theirs = (more) => pull({ state: "open", author: "bob", ...more });
  const outside = world([answer(), answer()], { entries: [theirs(), topic()] });
  const approvals = [];
  Object.assign(outside, { readAccount: async () => "ann", approvePull: async ({ head }, texts) => {
    assert.deepEqual(texts, []);
    approvals.push(head);
    return `https://x/3#${head}`;
  } });
  const approve = () => approveFromWork(root, { id: PULL }, outside);
  const [read, others] = [outside.readEntry, (entry) => {
    outside.readEntry = async (id) => id === PULL ? entry : read(id);
  }];
  const offered = async (account = "ann") => toApprove(root, (await readWorks(root))[0], async () => account);
  await say("Review it");
  await assert.rejects(approve(), /did not answer yet/);
  await goOn(outside);
  assert.deepEqual([await offered(), await offered("bob")], [{ on: PULL }, undefined]);
  others(theirs({ head: "def" }));
  await assert.rejects(approve(), /other commits than Claude read/);
  others(theirs({ state: "merged" }));
  await assert.rejects(approve(), /is merged/);
  others(theirs({ draft: true }));
  await assert.rejects(approve(), /is a draft/);
  assert.deepEqual(approvals, []);
  others(theirs());
  await approve();
  await approve();
  assert.deepEqual([approvals, await offered()], [["abc"], { on: PULL, url: "https://x/3#abc" }]);
  // Claude read other commits since: they are not approved.
  others(theirs({ head: "def" }));
  await say("Look again");
  await goOn(outside);
  assert.deepEqual(await offered(), { on: PULL });
  assert.equal(leftOf((await readWorks(root))[0]).approved, false);
  // What the operator sent is theirs, whoever read it.
  const file = join(root, "waiting", "work", "on-gh-x-y-3", "work.json");
  const work = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...work, code: { on: PULL, sent: "https://x/3/commits/fed" } }));
  others(theirs({ head: "fed" }));
  await approve();
  assert.deepEqual([approvals, (await offered()).url], [["abc", "fed"], "https://x/3#fed"]);
});

test("neither a private pull request nor a draft is offered to approve", async () => {
  for (const more of [{ private: true }, { draft: true }, { state: "closed" }]) {
    const entry = pull({ state: "open", author: "bob", ...more });
    const id = `gh:x/y#${Object.keys(more)[0].length}`;
    const folder = join(root, "waiting", "work", `on-${id.replace(/[^\w.-]+/g, "-")}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "entries.json"), JSON.stringify([{ ...entry, id }]));
    assert.equal(await toApprove(root, { id, steps: [step(id)] }, async () => "ann"), undefined);
  }
});

test("an approval is for the commit that was read, and says nothing else", async () => {
  let sent;
  const runner = async (_, args, { input }) => {
    sent = [args[1], JSON.parse(input)];
    return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify({ html_url: "https://x/9" })) };
  };
  assert.equal(await approvePull(pull(), [], runner), "https://x/9");
  assert.deepEqual(sent, ["repos/x/y/pulls/3/reviews", { commit_id: "abc", event: "APPROVE" }]);
  await approvePull(pull(), [{ text: "Good " }, { text: "Thanks" }], runner);
  assert.equal(sent[1].body, `Good\n\nThanks\n\n${CREDIT}`);
});

test("one click changes the description, then approves with the comment, or does nothing at all", async () => {
  const theirs = (more) => pull({ state: "open", author: "bob", body: "Old\r\nline", canEdit: true, ...more });
  const given = answer([text({ text: "Good" }), text({ text: "New\nline", description: true }),
    text({ to: "inline-4" })], { approve: true });
  const outside = world([given, structuredClone(given)], { entries: [theirs(), topic()] });
  const { posted } = outside.seen;
  Object.assign(outside, { readAccount: async () => "ann", approvePull: async ({ head }, texts) => {
    posted.push(["approve", head, ...texts.map((one) => one.text)]);
    return "https://x/a";
  }, describePull: async ({ body }, words) => {
    posted.push(["describe", body, words]);
    return "https://x/3";
  } });
  const all = [{ number: 1, text: "Good" }, { number: 2, text: "Mine" }, { number: 3, text: "So" }];
  const send = () => postFromWork(root, { id: PULL, texts: all, approve: true }, outside);
  await say("Approve it, say why, and correct the description");
  await goOn(outside);
  assert.deepEqual(leftOf((await readWorks(root))[0]), { post: 3, posted: 0, send: false, sent: false, approve: true,
    approved: false, settled: false });
  assert.match(await readDescribed(root, PULL, 2), /-Old\n\+New\n line/);
  assert.equal(await readDescribed(root, PULL, 1), "");
  const read = outside.readEntry;
  outside.readEntry = async () => theirs({ head: "def" });
  await assert.rejects(send(), /other commits/);
  assert.deepEqual(posted, []);
  outside.readEntry = read;
  await send();
  await send();
  assert.deepEqual(posted, [["describe", "Old\r\nline", "Mine"], ["approve", "abc", "Good"],
    [PULL, "inline-4", "So"]]);
  assert.deepEqual(leftOf((await readWorks(root))[0]), { post: 0, posted: 3, send: false, sent: false, approve: false,
    approved: true, settled: true });
});

test("comments on lines are for the commit that Claude read, whatever the operator sent since", async () => {
  const outside = world([answer([text({ path: "A.java", line: 1 })], { approve: true })],
    { entries: [pull({ state: "open", author: "bob" }), topic()] });
  Object.assign(outside, { readAccount: async () => "ann", approvePull: async (entry, texts) => {
    outside.seen.posted.push(["approve", texts.length]);
    return "https://x/a";
  } });
  await say("Review it");
  await goOn(outside);
  await postFromWork(root, { id: PULL, texts: [{ number: 1, text: "T" }], approve: true }, outside);
  assert.deepEqual(outside.seen.posted, [["review", "T"], ["approve", 0]]);
});

test("the approval that Claude prepares is only for what the operator can approve", async () => {
  const outside = world([answer([], { approve: true })],
    { entries: [pull({ state: "open", author: "ann" }), topic()] });
  outside.readAccount = async () => "ann";
  await say("Approve it");
  await goOn(outside);
  assert.equal((await readWorks(root))[0].rounds[0].answer.approve, false);
});

test("a description is not written over what someone else changed", async () => {
  const seen = [];
  let now = "Old\r\nline\r\n";
  const runner = async (_, args, { input } = {}) => {
    if (input) seen.push([args.slice(1, 4), JSON.parse(input)]);
    return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify({ body: now })) };
  };
  const entry = pull({ body: "Old\nline" });
  assert.equal(await describePull(entry, "New ", runner), "https://x/3");
  assert.deepEqual(seen, [[["repos/x/y/pulls/3", "--method", "PATCH"], { body: "New" }]]);
  now = "Other";
  await assert.rejects(describePull(entry, "New", runner),
    ({ refused, message }) => refused && /Someone/.test(message));
  assert.equal(seen.length, 1);
});

test("a new description is for a pull request that the operator can change, and says something else", () => {
  const wrong = (more, entry) => problemWithTexts(answer([text({ description: true, text: "New", ...more })]),
    [pull({ canEdit: true, body: "Old\r\nline", ...entry }), topic()]);
  assert.equal(wrong(), undefined);
  assert.match(wrong({}, { canEdit: false }), /cannot change/);
  assert.match(wrong({ on: TOPIC }), /cannot change/);
  assert.match(wrong({ to: "inline-4" }), /neither/);
  assert.match(wrong({ text: "Old\nline" }), /already/);
  const two = [text({ description: true, text: "A" }), text({ description: true, text: "B" })];
  assert.match(problemWithTexts(answer(two), [pull({ canEdit: true, body: "" })]), /one description/);
});

test("a click starts what fits: a review is for the work of someone else", () => {
  const names = (theirs, ...kinds) =>
    startsOf({ theirs, steps: kinds.map((kind) => ({ kind, id: "gh:x/y#1" })) }).map(([name]) => name);
  assert.deepEqual(names(true, "pr"), ["Review it", "Is it good to be merged?", "Finish its code",
    "What is left to do?"]);
  assert.deepEqual(names(false, "pr", "pr"), ["Draft my answers", "Finish its code", "What is left to do?"]);
  // The code of a private one cannot change here.
  assert.deepEqual(startsOf({ steps: [{ kind: "pr", id: "gh:x/y-ghsa-ab12-cd34-ef56#1" }] }).map(([name]) => name),
    ["Draft my answers", "What is left to do?"]);
  assert.deepEqual(names(false, "topic", "pr", "issue"),
    ["Draft my answers", "Finish its code", "What is left to do?", "Who thinks what?"]);
  assert.deepEqual(names(false, "issue"), ["What should be done?"]);
});
