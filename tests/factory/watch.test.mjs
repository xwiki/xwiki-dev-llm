import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { partsOf } from "../../factory/lib/entry.mjs";
import { isAccepted, readCredits, readPulls, watchOf, whyNotMerge } from "../../factory/lib/watch.mjs";
import {
  followWorks, goOnWithWork, leftOf, mergeFromWork, postFromWork, readWorks, sayInWork, waitInWork,
} from "../../factory/lib/work.mjs";
import { followed } from "../../factory/web/merge.js";

const PULL = "gh:x/y#3";
const START = Date.parse("2026-12-30T10:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const limits = { everyMinutes: 15, remindDays: 14, rounds: 2 };
const config = { images: [], work: { model: "m", budgetUsd: 5, minutes: 1 } };
const NO_CODE = { commit: "", functionalTests: [], guards: [] };
const answer = (more) => ({ reply: "R", texts: [], next: [], approve: false, squash: { title: "", body: "" },
  quiet: false, code: NO_CODE, ...more });
const TEXT = { on: PULL, to: "", path: "", line: 0, about: "", text: "Why?", security: false };
const there = (more) => ({ state: "open", title: "[Misc] Retry", url: "https://x/pull/3", draft: false, head: "a1",
  author: "bob", own: false, conflict: false, refused: false, refusedByYou: false,
  accepted: false, approved: false, checks: "green",
  mayPush: true, said: [], ...more });

let root;
let now;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-watch-test-"));
  now = START;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A conversation where Claude gives each of `answers`, about a pull request that is as `pulls` says. */
function world(answers, pulls = { [PULL]: there() }) {
  const seen = { prompts: [], merged: [], reads: 0 };
  return { seen, pulls, root, partsOf, now: () => now, operator: async () => "Ann", readAccount: async () => "ann",
    readEntry: async () => ({ id: PULL, kind: "pull request", url: "https://x/3", state: "open", author: "bob",
      head: pulls[PULL].head, lines: {}, comments: [] }),
    readPulls: async () => {
      seen.reads += 1;
      return structuredClone(pulls);
    },
    readCredits: async () => ["Co-authored-by: Ann <a@x.org>"],
    mergePullRequest: async (asked) => {
      seen.merged.push(asked);
    },
    checkout: async (_, folder) => {
      mkdirSync(folder);
      return "url";
    },
    prepare: async () => {}, removeSandbox: async () => {}, saveSession: async () => Buffer.from("archive"),
    restoreSession: async () => {},
    runSession: async (_, { prompt }) => {
      seen.prompts.push(prompt);
      return { id: "s", status: "done", costUsd: 1, log: "log", answer: answers.shift() };
    },
    postReview: async () => "https://x/review",
    approvePull: async () => "https://x/approved" };
}
const goOn = (outside) => goOnWithWork({ root, config, id: PULL }, outside);
const look = (outside, isBusy = () => false) => followWorks(root, limits, isBusy, outside);
const work = async () => (await readWorks(root))[0];
/** Claude reviewed the pull request, and the operator posted its text. */
async function reviewed(outside) {
  await sayInWork(root, { id: PULL, words: "Review it", entry: { title: "[Misc] Retry", steps: [{ id: PULL,
    kind: "pr", what: "review", notes: [] }] } }, now);
  await goOn(outside);
  await postFromWork(root, { id: PULL, texts: [{ number: 1, text: "Why?" }] }, outside);
}

test("Claude reads a pull request again only once something changed there, and it is quiet since", async () => {
  const outside = world([answer({ texts: [TEXT] }), answer({ approve: true })]);
  await reviewed(outside);
  for (let i = 0; i < 5; i += 1) {
    now += 15 * MINUTE;
    assert.deepEqual(await look(outside), []);
  }
  // Commit after commit, then nothing for a while.
  for (const head of ["b1", "b2", "b3"]) {
    outside.pulls[PULL] = there({ head });
    now += 15 * MINUTE;
    assert.deepEqual(await look(outside), []);
  }
  now += MINUTE;
  assert.deepEqual(await look(outside), []);
  now += 15 * MINUTE;
  assert.equal(outside.seen.prompts.length, 1);
  assert.deepEqual(await look(outside), [PULL]);
  await goOn(outside);
  assert.match(outside.seen.prompts[1], /What the factory saw there: new commits\.[^]*Each remark that the operator/);
  assert.equal(leftOf(await work()).approve, true);
  now += 15 * MINUTE;
  assert.deepEqual(await look(outside), []);
  assert.equal((await work()).watch.news, undefined);
});

test("what someone writes is new, not what the operator or an application does", async () => {
  const outside = world([answer({ texts: [TEXT] })]);
  await reviewed(outside);
  outside.pulls[PULL] = there({ said: [{ by: "bob", at: new Date(START - MINUTE).toISOString() }] });
  now += 15 * MINUTE;
  await look(outside);
  assert.equal((await work()).watch.news, undefined);
  outside.pulls[PULL] = there({ said: [{ by: "bob", at: new Date(now).toISOString() }] });
  await look(outside);
  assert.equal((await work()).watch.news.says, "bob wrote there");
  assert.deepEqual(await look(outside, () => true), []);
});

test("with something left to send, nothing starts by itself until the operator leaves it", async () => {
  const outside = world([answer({ texts: [TEXT] })]);
  await reviewed(outside);
  await sayInWork(root, { id: PULL, words: "More?" }, now);
  outside.runSession = async () => ({ id: "s", status: "done", costUsd: 1, log: "",
    answer: answer({ texts: [TEXT] }) });
  await goOn(outside);
  outside.pulls[PULL] = there({ head: "b1" });
  await look(outside);
  now += 15 * MINUTE;
  assert.deepEqual(await look(outside), []);
  assert.equal(leftOf(await work()).settled, false);
  await waitInWork(root, { id: PULL }, outside);
  assert.equal(leftOf(await work()).settled, true);
  assert.deepEqual(await look(outside), [PULL]);
});

test("others cannot have Claude read without end", async () => {
  const outside = world([answer({ texts: [TEXT] }), answer({ quiet: true }), answer({ quiet: true })]);
  await reviewed(outside);
  const push = async (head) => {
    outside.pulls[PULL] = there({ head });
    await look(outside);
    now += 15 * MINUTE;
    return look(outside);
  };
  for (const head of ["b1", "b2"]) {
    assert.deepEqual(await push(head), [PULL]);
    await goOn(outside);
    assert.equal(leftOf(await work()).settled, true);
  }
  assert.deepEqual(await push("b3"), []);
  assert.deepEqual(followed(watchOf(await work(), limits, now)), ["New there: new commits", true]);
});

test("what Claude tells the operator by itself waits for them, unless it is nothing", async () => {
  for (const quiet of [true, false]) {
    const outside = world([answer({ texts: [TEXT] }), answer({ quiet })]);
    await reviewed(outside);
    outside.pulls[PULL] = there({ head: "b1" });
    await look(outside);
    now += 15 * MINUTE;
    await look(outside);
    await goOn(outside);
    assert.equal(leftOf(await work()).settled, quiet);
    rmSync(join(root, "waiting"), { recursive: true });
  }
});

test("an approval holds for later commits only when Claude says that nothing in them matters", async () => {
  for (const quiet of [true, false]) {
    const outside = world([answer({ texts: [TEXT], approve: true }), answer({ quiet })]);
    await reviewed(outside);
    await postFromWork(root, { id: PULL, texts: [], approve: true }, outside);
    outside.pulls[PULL] = there({ head: "b1" });
    await look(outside);
    assert.match(watchOf(await work(), limits, now).whyNot, /did not approve it as it is now/);
    now += 15 * MINUTE;
    await look(outside);
    await goOn(outside);
    await look(outside);
    const { canMerge, since } = watchOf(await work(), limits, now);
    assert.deepEqual([canMerge, since], quiet ? [true, "https://x/compare/a1...b1"] : [false, undefined]);
    rmSync(join(root, "waiting"), { recursive: true });
  }
});

test("the operator merges what they approved, with the message they read and who wrote its commits", async () => {
  const outside = world([answer({ texts: [TEXT], squash: { title: "[Misc] Try again", body: "* Why" } })]);
  await reviewed(outside);
  const merge = (more) => mergeFromWork(root, { id: PULL, title: "T (#3)", body: "* Why", ...more }, outside);
  await assert.rejects(merge(), /Not merged: you did not approve it as it is now/);
  outside.pulls[PULL] = there({ approved: true });
  await look(outside);
  const { commit, canMerge } = watchOf(await work(), limits, now);
  assert.deepEqual([commit, canMerge], [{ title: "[Misc] Try again (#3)", body: "* Why" }, true]);
  await assert.rejects(merge({ title: " " }), /no title/);
  assert.deepEqual(outside.seen.merged, []);
  await merge();
  assert.deepEqual(outside.seen.merged, [{ repository: "x/y", number: 3, commit: "a1", title: "T (#3)",
    body: "* Why\n\nCo-authored-by: Ann <a@x.org>" }]);
  assert.equal(watchOf(await work(), limits, now).state, "merged");
  assert.equal(watchOf(await work(), limits, now).goesOn, false);
  // It is over: GitHub is asked nothing more.
  const { reads } = outside.seen;
  await look(outside);
  assert.equal(outside.seen.reads, reads);
  now += MINUTE;
  await sayInWork(root, { id: PULL, words: "It broke the build: tell its author" }, now);
  assert.equal(watchOf(await work(), limits, now).goesOn, true);
});

test("a merge that GitHub refuses says why, and one that worked all the same is one", async () => {
  const outside = world([answer({ texts: [TEXT] })], { [PULL]: there({ approved: true }) });
  await reviewed(outside);
  outside.mergePullRequest = async () => {
    throw new Error("gh pr merge failed: no network");
  };
  const merge = () => mergeFromWork(root, { id: PULL, title: "T", body: "" }, outside);
  await assert.rejects(merge(), /Not merged\. gh pr merge failed: no network/);
  outside.mergePullRequest = async () => {
    outside.pulls[PULL].state = "merged";
    throw new Error("gh pr merge failed: no network");
  };
  await merge();
  assert.equal((await work()).watch.pull.state, "merged");
});

test("what holds a merge is said, and nothing but an approval of this commit allows it", () => {
  const why = (more, isApproved = true) => whyNotMerge(there(more), isApproved);
  assert.equal(why(), undefined);
  assert.equal(why({ checks: "none" }), undefined);
  assert.deepEqual([why({ state: "closed" }), why({ mayPush: false }), why({ draft: true }), why({ conflict: true }),
    why({ checks: "red" }), why({ checks: "running" }), why({ refused: true }),
    why({ refused: true, refusedByYou: true }), why({ own: true }, false)],
  ["it is closed", "you do not commit to its repository", "it is a draft", "it has conflicts", "its checks fail",
    "its checks are under way", "a reviewer asks for changes",
    "you asked for changes in your last review", "nobody approved it as it is now"]);
});

test("the card says who the pull request waits for, and turns to the operator after a long silence", async () => {
  const outside = world([answer({ texts: [TEXT] })]);
  await reviewed(outside);
  const says = async (more, days = 0) => {
    outside.pulls[PULL] = there(more);
    now = START + days * DAY;
    await look(outside);
    return followed(watchOf(await work(), limits, now));
  };
  assert.deepEqual(await says(), ["Waiting for bob", false]);
  assert.deepEqual(await says({ checks: "red", conflict: true }), ["Waiting for bob (checks fail, conflicts)", false]);
  assert.deepEqual(await says({ approved: true, checks: "running" }),
    ["Approved, waiting for someone to merge it (checks run)", false]);
  assert.deepEqual(await says({}, 15), ["No answer for 15 days", true]);
  await waitInWork(root, { id: PULL }, outside);
  assert.deepEqual(await says({}, 16), ["Waiting for bob", false]);
  assert.deepEqual(await says({ approved: true }, 16), ["Approved, waiting for someone to merge it", false]);
  assert.deepEqual(await says({ approved: true, authorMerges: true }, 17),
    ["Approved, waiting for bob to merge it", false]);
  assert.deepEqual(await says({ approved: true, authorMerges: true }, 40), ["Not merged for 25 days", true]);
  // Other commits: it is another merge.
  outside.pulls[PULL] = there({ head: "b1", approved: true });
  await goOnAfter(outside);
  assert.deepEqual(followed(watchOf(await work(), limits, now)), ["Ready to merge", true]);
});
/** The operator has Claude read it as it is now. */
async function goOnAfter(outside) {
  await sayInWork(root, { id: PULL, words: "And now?" }, now);
  outside.runSession = async () => ({ id: "s", status: "done", costUsd: 1, log: "", answer: answer() });
  await goOn(outside);
  await look(outside);
}

const decision = (login, state, oid) => ({ author: { login }, state, commit: { oid } });
const said = (login, createdAt, type = "User") => ({ author: { login, __typename: type }, createdAt });
test("one request reads many pull requests, and one that is gone hides no other", async () => {
  const asked = [];
  const pull = { title: "T", state: "OPEN", url: "u", isDraft: false, headRefOid: "a1", mergeable: "MERGEABLE",
    author: { login: "bob" },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
    comments: { nodes: [said("bob", "2"), said("ann", "3"), said("ci", "4", "Bot"),
      { author: null, createdAt: "5" }] },
    reviews: { nodes: [{ author: { login: "ann", __typename: "User" }, submittedAt: "6" },
      { author: { login: "eve", __typename: "User" }, submittedAt: "1" }] },
    decided: { nodes: [decision("ann", "APPROVED", "a1")] } };
  let permission = "write";
  const runner = async (_, args) => {
    if (/collaborators\/bob\/permission$/.test(args[1])) {
      return permission ? { code: 0, stdout: Buffer.from(JSON.stringify({ permission })) }
        : { code: 1, stderr: "gh: Bad Gateway (HTTP 502)" };
    }
    asked.push(args.at(-1));
    const data = { viewer: { login: "ann" }, p0: { viewerPermission: "WRITE", pullRequest: pull }, p1: null };
    return { code: 1, stderr: "gh: Could not resolve", stdout: Buffer.from(JSON.stringify({ data, errors: [{}] })) };
  };
  const ids = Array.from({ length: 21 }, (_, i) => `gh:x/y#${i + 1}`);
  const found = await readPulls(ids.slice(0, 2), runner);
  assert.deepEqual(found, { "gh:x/y#1": there({ title: "T", url: "u", approved: true,
    authorMerges: true, said: [{ by: "eve", at: "1" }, { by: "bob", at: "2" }] }) });
  permission = undefined;
  assert.equal((await readPulls(ids, runner))["gh:x/y#1"].authorMerges, false);
  assert.equal(asked.length, 3);
  await assert.rejects(readPulls(ids, async () => ({ code: 1, stderr: "no network", stdout: Buffer.from("") })),
    /no network/);
});

test("an approval counts for its commit only, and whoever refuses holds the merge", async () => {
  const read = async (author, ...nodes) => {
    const pull = { title: "T", state: "OPEN", url: "u", headRefOid: "b1", author: { login: author },
      commits: { nodes: [] }, comments: { nodes: [] }, reviews: { nodes: [] }, decided: { nodes } };
    const data = { viewer: { login: "ann" }, p0: { viewerPermission: "WRITE", pullRequest: pull } };
    const found = await readPulls([PULL], async (_, args) => ({ code: 0,
      stdout: Buffer.from(JSON.stringify(args[1] === "graphql" ? { data } : { permission: "read" })) }));
    return whyNotMerge(found[PULL], isAccepted({}, found[PULL]));
  };
  assert.equal(await read("ann", decision("bob", "APPROVED", "b1")), undefined);
  assert.match(await read("ann", decision("bob", "APPROVED", "a1")), /nobody approved it as it is now/);
  assert.equal(await read("bob", decision("ann", "APPROVED", "b1")), undefined);
  assert.match(await read("bob", decision("ann", "APPROVED", "a1")), /you did not approve it as it is now/);
  assert.match(await read("bob", decision("ann", "APPROVED", "b1"), decision("eve", "CHANGES_REQUESTED", "a1")),
    /a reviewer asks for changes/);
  assert.match(await read("bob", decision("ann", "CHANGES_REQUESTED", "a1")), /you asked for changes/);
});

test("who wrote the commits is credited once, without the author, whom GitHub names already", async () => {
  const commit = (message, ...authors) => ({ commit: { message, authors: { nodes: authors } } });
  const bob = { name: "Bob", email: "b@x.org", user: { login: "bob" } };
  const nodes = [commit("One\n\nCo-Authored-By: Claude <c@x.org>", bob),
    commit("Two\n\nCo-authored-by: Claude <C@x.org>\nCo-authored-by: Bob <b@x.org>",
      { name: "Ann", email: "a@x.org", user: { login: "ann" } })];
  const stdout = Buffer.from(JSON.stringify({ data: { repository: { pullRequest: { author: { login: "bob" },
    commits: { nodes } } } } }));
  assert.deepEqual((await readCredits(PULL, async () => ({ code: 0, stdout, stderr: "" })))
    .map((line) => line.toLowerCase()), ["co-authored-by: claude <c@x.org>", "co-authored-by: ann <a@x.org>"]);
});
