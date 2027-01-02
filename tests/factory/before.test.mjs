import assert from "node:assert/strict";
import { test } from "node:test";
import { cardsOf } from "../../factory/web/before.js";
import { arrange, waitsForForum } from "../../factory/web/waiting.js";

const AT = "2026-12-30T10:00:00Z";
const LATER = "2026-12-31T06:00:00Z";
const topic = (more) => ({ id: "forum:1", title: "Icons", at: AT, kind: "topic", label: "forum 1", url: "https://f/1",
  state: "answered", post: 0, posted: 0, ...more });
const pull = (more) => topic({ id: "gh:a/b#2", kind: "pr", title: "[Misc] Retry", ...more });
const short = ({ column, kind, needed, says }) => [column, kind, Boolean(needed), says];
const one = (work, data) => cardsOf({ works: [work], ...data }).map(short)[0];

test("a conversation with Claude is a card that says what it leaves to its operator", () => {
  assert.deepEqual(one(topic({ state: "working", doing: "Building" })),
    ["idea", "Forum topic", false, "Claude works: Building"]);
  assert.deepEqual(one(topic({ state: "queued", ahead: 2 })),
    ["idea", "Forum topic", false, "In the queue: 2 before it"]);
  assert.deepEqual(one(topic({ state: "stopped" })), ["idea", "Forum topic", true, "Stopped: needs you"]);
  assert.deepEqual(one(topic()), ["idea", "Forum topic", true, "Read the answer"]);
  assert.deepEqual(one(topic({ post: 2, posted: 1 })), ["idea", "Forum topic", true, "2 texts to post"]);
  assert.deepEqual(one(pull({ send: true })), ["review", "No issue", true, "A change to send"]);
  assert.equal(one(pull({ title: "BLOG-1: Retry" }))[1], "Pull request");
});

test("what was posted waits for its operator again only when it still waits in what was read since", () => {
  const work = topic({ posted: 1, settled: true });
  const units = [{ steps: [{ id: "forum:1", what: "answer Ann" }] }];
  const waiting = (at, found, more) => ({ waiting: { at, ranked: { units: found, collectedAt: at, ...more } } });
  assert.deepEqual(one(work, waiting(AT.replace("10", "06"), units)), ["idea", "Forum topic", false, "1 text posted"]);
  assert.deepEqual(one(work, waiting(LATER, units)), ["idea", "Forum topic", true, "Answer Ann"]);
  assert.equal(one(work, waiting(LATER, [])), undefined);
  // An update that could not read the forum tells nothing new of it.
  for (const more of [{ collectedAt: AT.replace("10", "06") }, { errors: { forum: "No network" } },
    { skipped: { forum: "No account" } }]) {
    assert.equal(one(work, waiting(LATER, units, more))[3], "1 text posted");
    assert.equal(one(work, waiting(LATER, [], more))[3], "1 text posted");
  }
});

test("the card of a pull request says where it is, and goes once it is merged", () => {
  const watch = { state: "open", author: "bob", checks: "green", whyNot: "you did not approve it as it is now" };
  assert.deepEqual(one(pull({ posted: 1, settled: true, watch })), ["review", "No issue", false, "Waiting for bob"]);
  assert.deepEqual(one(pull({ posted: 1, settled: true, watch: { ...watch, canMerge: true } })),
    ["review", "No issue", true, "Ready to merge"]);
  assert.equal(one(pull({ post: 1, watch: { ...watch, news: "new commits" } }))[3],
    "1 text to post, but it changed since");
  for (const state of ["answered", "stopped"]) {
    const [card] = cardsOf({ works: [pull({ state, post: 1, watch: { ...watch, state: "merged" } })] });
    assert.deepEqual([card.over, card.status, card.needed], ["merged", "done", undefined]);
  }
  // What the operator asked since is not over.
  const since = { ...watch, state: "merged", goesOn: true };
  assert.equal(one(pull({ state: "working", doing: "Reading", watch: since }))[3],
    "Claude works: Reading");
  assert.deepEqual(one(pull({ post: 1, watch: since })), ["review", "No issue", true, "1 text to post"]);
  assert.equal(one(pull({ state: "stopped", watch: since }))[3], "Stopped: needs you");
  assert.equal(cardsOf({ works: [pull({ posted: 1, settled: true, watch: since })] })[0].over, "merged");
});

test("what is private is no card, and stays in the list of what waits", () => {
  const units = [1, 2].map((n) => ({ title: `T${n}`, cls: "ready", steps: [{ id: `gh:a/b#${n}`, kind: "pr",
    what: "merge", label: "b", url: `https://x/${n}`, notes: [] }] }));
  const works = [pull({ secret: true, id: "gh:a/b#1" }), pull()];
  assert.equal(cardsOf({ works }).length, 1);
  assert.equal(arrange({ units, works }).first.title, "T1");
  assert.equal(arrange({ units, works }).counts.quick, 1);
});

test("a topic that became an idea is not in the list of what is not started", () => {
  const units = [{ title: "T", cls: "ready", steps: [{ id: "forum:7", kind: "topic", what: "answer", label: "b",
    url: "https://x/7", notes: [] }] }];
  assert.equal(arrange({ units }).first.title, "T");
  assert.equal(arrange({ units, ideas: [{ started: AT }, { about: { id: "forum:7" } }] }).first, undefined);
});

test("a spec whose issues all exist waits for nobody", () => {
  const card = (...keys) => cardsOf({ specs: [{ started: AT, idea: "I", waits: true,
    rounds: [{ answer: { title: "T", questions: [], issues: keys.map((key) => ({ key })) } }] }] })[0];
  assert.deepEqual([card("B-1", "").says, card("B-1", "").needed], ["Read the spec", true]);
  assert.deepEqual([card("B-1", "B-2").says, card("B-1", "B-2").needed], ["2 issues created", undefined]);
  const [unlinked] = cardsOf({ specs: [{ started: AT, idea: "I", waits: true, unlinked: ["B-1 depends on B-2"],
    rounds: [{ answer: { title: "T", questions: [], issues: [{ key: "B-1" }] } }] }] });
  assert.deepEqual([unlinked.says, unlinked.needed], ["Add 1 link between its issues", true]);
});

test("an idea on the forum waits for its operator only when they have something to do", () => {
  const card = (more, questions = []) => cardsOf({ specs: [{ started: AT, idea: "I", waits: true,
    rounds: [{ answer: { title: "T", questions, issues: [{ key: "" }] } }], ...more }] })[0];
  const proposal = { title: "P" };
  assert.equal(card({ proposal }).says, "Read the proposal");
  const waits = card({ proposal, forum: { until: AT } });
  assert.deepEqual([waits.status, waits.needed], ["forum", undefined]);
  assert.equal(card({ proposal, forum: { until: AT } }, [{}]).says, "Answer 1 question");
  assert.deepEqual([[], [{}]].map((questions) => waitsForForum({ forum: { until: AT },
    rounds: [{ answer: { questions } }] })), [true, false]);
  assert.equal(card({ proposal, forum: {} }).says, "Read the spec");
});

test("a spec and a search for problems are cards too", () => {
  const spec = (more) => ({ started: AT, idea: "Preview\nmore", rounds: [], ...more });
  const asks = { waits: true, rounds: [{ answer: { title: "Preview a page", questions: [{}, {}] } }] };
  assert.deepEqual(cardsOf({ specs: [spec({ thinking: true }), spec(asks), spec({ stopped: "No network" })],
    searches: [{ started: AT, where: "a/b", kind: "Bugs" }, { started: AT, where: "a/b", kind: "Bugs", left: 3 }] })
    .map(({ title, says }) => [title, says]), [["Preview", "Claude works"], ["Preview a page", "Answer 2 questions"],
    ["Preview", "Stopped: needs you"], ["a/b: Bugs", "Claude works"], ["a/b: Bugs", "Decide on 3 problems"]]);
});
