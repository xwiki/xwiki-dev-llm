import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  asideOn, dailyClose, inGroups, isOld, problemWithJudged, putAside, readWaiting, updateWaiting,
} from "../../factory/lib/waiting.mjs";
import { arrange } from "../../factory/web/waiting.js";

let root;
before(() => {
  root = mkdtempSync(join(tmpdir(), "factory-waiting-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

const LIMITS = { model: "m", budgetUsd: 1, minutes: 1, most: 100 };
const TOPIC = { id: "forum:1", posts: [{ n: 1 }, { n: 4 }], questions: [{ ask: "Is it decided?" }] };
const PR = { id: "gh:a/b#2", questions: [{ ask: "Does it ask something?" }] };
const judged = (id, more = {}) =>
  ({ id, cls: "close", action: " answer Marius ", note: " ", solutionPost: 0, waiting: true, ...more });

/** An update where the daily close has these `items` to judge, and each session gives the next of `sessions`. */
function play({ items = [TOPIC, PR], sessions, collect = async () => "" }) {
  const answersFile = join(root, "answers.json");
  const seen = { commands: [], prompts: [], sandboxes: 0 };
  const outside = {
    now: () => Date.parse("2026-12-27T08:00:00Z"), checkout: async () => "url",
    dailyClose: async (args) => {
      seen.commands.push(args.join(" "));
      if (args[0] === "collect") return collect();
      return JSON.stringify(args[0] === "pending" ? { answersFile, items } : { units: [seen.commands.length] });
    },
    prepare: async () => {
      seen.sandboxes += 1;
    },
    removeSandbox: async () => {},
    runSession: async (name, { prompt }) => {
      seen.prompts.push(prompt);
      return { id: "s", status: "done", costUsd: 0.2, log: "", ...sessions.shift() };
    },
  };
  return { seen, answers: () => JSON.parse(readFileSync(answersFile, "utf8")), answersFile,
    go: () => updateWaiting({ root, limits: LIMITS }, outside) };
}

test("what changed is judged in sessions of a bounded size, and the result is kept", async () => {
  const { seen, answers, answersFile, go } = play({ sessions: [
    { answer: { answers: [judged(TOPIC.id, { cls: "ready", solutionPost: 4, note: "Two votes." })] } },
    { answer: { answers: [judged(PR.id)] } }] });
  // What an earlier day judged stays.
  writeFileSync(answersFile, JSON.stringify({ "jira:A-1": { cls: "close" } }));
  const waiting = await go();
  assert.equal(waiting.problem, undefined);
  assert.deepEqual(seen.commands, ["collect", "pending --json", "rank --json"]);
  assert.deepEqual(answers(), { "jira:A-1": { cls: "close" },
    [TOPIC.id]: { cls: "ready", waiting: true, action: "answer Marius", note: "Two votes.", solutionPost: 4 },
    [PR.id]: { cls: "close", waiting: true, action: "answer Marius" } });
  assert.match(seen.prompts[0], /xwiki-daily-close[^]*Is it decided/);
  assert.doesNotMatch(seen.prompts[0], /Does it ask something/);
  assert.deepEqual([waiting.costUsd, waiting.problem, waiting.ranked], [0.4, undefined, { units: [3] }]);
  assert.deepEqual(await readWaiting(root), JSON.parse(JSON.stringify(waiting)));
  assert.equal(existsSync(join(root, "waiting", "checkout")), false);
});

test("nothing to judge costs nothing", async () => {
  const { seen, go } = play({ items: [] });
  const { costUsd, problem } = await go();
  assert.deepEqual([costUsd, problem, seen.sandboxes], [0, undefined, 0]);
});

test("when something goes wrong, what one session judged is kept and the page says why", async () => {
  const { seen, answers, answersFile, go } = play({ sessions: [{ answer: { answers: [judged(TOPIC.id)] } },
    { status: "budget", costUsd: undefined }] });
  writeFileSync(answersFile, "{}");
  const { problem, ranked } = await go();
  assert.match(problem, /ended early \(budget\)/);
  assert.deepEqual([Object.keys(answers()), ranked], [[TOPIC.id], { units: [3] }]);
  assert.equal(seen.prompts.length, 2);
  const offline = play({ collect: async () => {
    throw new Error("no network");
  } });
  assert.equal((await offline.go()).problem, "no network");
});

test("an answer must be about each item, and name a post that is there", () => {
  const check = (...answers) => problemWithJudged({ answers }, [TOPIC, PR]);
  assert.equal(check(judged(TOPIC.id, { solutionPost: 4 }), judged(PR.id)), undefined);
  assert.match(check(judged(TOPIC.id)), /no answer for gh:a\/b#2/);
  assert.match(check(judged(TOPIC.id), judged(PR.id), judged("other")), /one answer for each item/);
  assert.match(check(judged(TOPIC.id, { solutionPost: 3 }), judged(PR.id)), /forum:1 has no post 3/);
  assert.match(check(judged(TOPIC.id), judged(PR.id, { solutionPost: 1 })), /has no post 1/);
});

test("a big item is alone in its group, and none is left out", () => {
  assert.deepEqual(inGroups(["a", "b", "x".repeat(50), "c"], 10), [["a", "b"], ["x".repeat(50)], ["c"]]);
  assert.deepEqual(inGroups([], 10), []);
});

test("it is read once a day", () => {
  const at = new Date(2026, 11, 27, 23, 0).toISOString();
  assert.equal(isOld({ at }, new Date(2026, 11, 27, 23, 59).getTime()), false);
  assert.equal(isOld({ at }, new Date(2026, 11, 28, 0, 1).getTime()), true);
  assert.equal(isOld(undefined, 0), true);
});

test("the daily close that fails is an error, with what it says", async () => {
  await assert.rejects(dailyClose(["rank"], async () => ({ code: 1, stdout: Buffer.from(""), stderr: "no run file" })),
    /failed: no run file/);
});

const step = (label, more) => ({ id: label, kind: "pr", label, url: `https://x/${label}`, what: "merge", notes: [],
  ...more });
/** An entry of the daily close. */
const unit = (label, cls, more) => ({ title: label, cls, waitingOnYou: false, theirs: false, age: 1,
  steps: [step(label)], ...more });
const names = ({ first, groups }) => [first?.title,
  ...Object.entries(groups).filter(([, all]) => all.length > 0).map(([id, all]) =>
    `${id}: ${all.map(({ title }) => title).join(" ")}`)];

test("each entry is in one group, and what someone waits for comes first", () => {
  const topic = { theirs: true, steps: [step("t", { kind: "topic", what: "say what you think of it" })] };
  const found = arrange({ units: [unit("later", "not-close", { waitingOnYou: true }), unit("opinion", "close", topic),
    unit("mine", "ready"), unit("step", "close"), unit("answer", "close", { waitingOnYou: true }),
    unit("[Misc] review", "ready", { theirs: true })] });
  assert.deepEqual(names(found),
    ["answer", "person: review", "quick: mine", "thought: opinion step", "later: later"]);
  // With the one to start with.
  assert.deepEqual(found.counts, { stopped: 0, person: 2, quick: 1, thought: 2, later: 1 });
  assert.deepEqual(names(arrange({})), [undefined]);
  // An issue that stopped comes before all of them, as on the board.
  const stopped = { key: "A-1", title: "stopped", status: "waiting", text: "x", column: "fix", halted: "Why." };
  assert.deepEqual(names(arrange({ units: [unit("answer", "close", { waitingOnYou: true })], runs: [stopped] })),
    ["stopped", "person: answer"]);
});

test("in a group, the factory comes first, then the fewest steps, then the most recent", () => {
  const run = (key, glance, status = "waiting") => ({ key, title: key, text: "review the fix", status, glance });
  const issue = step("A-1", { kind: "issue", what: "close once its pull request(s) are merged" });
  const found = arrange({
    units: [unit("long", "close", { age: 90, steps: [step("a"), step("b")] }), unit("new", "close"),
      unit("old", "close", { age: 60, steps: [issue, step("c", { what: "answer Marius" })] }), unit("merge", "ready")],
    runs: [run("big", { lines: 80, points: 1 }), run("three", { lines: 5, points: 3 }),
      run("small", { lines: 5, points: 1 }), run("question"), run("stopped", undefined, "stopped"),
      run("unknown", { points: 0 })],
    specs: [{ started: "s", idea: "I", rounds: [{ answer: { title: "spec", questions: [{}, {}] } }] }] });
  assert.deepEqual(names(found),
    ["small", "quick: question merge", "thought: unknown big stopped spec three new old long"]);
  // An issue that follows its pull request is not what to do, nor one more step.
  const old = found.groups.thought.find(({ title }) => title === "old");
  assert.deepEqual([old.what, old.takes, old.href], ["Answer Marius", false, "https://x/c"]);
  assert.equal(found.first.takes, "5 lines of code, 1 point to look at");
  // The button says what it opens, and nothing says it twice.
  const said = [found.first, ...Object.values(found.groups).flat()].map(({ title, opens, what }) =>
    [title, opens, what || ""].join(", "));
  assert.deepEqual(said.filter((one) => !one.includes("Open the pull request")), ["small, Review the fix, ",
    "question, Answer, Review the fix", "unknown, Review the fix, ", "big, Review the fix, ",
    "stopped, See why it stopped, ", "spec, Answer, ", "three, Review the fix, "]);
});

test("what is nearest to its end comes first, and an issue that is not started last", () => {
  const run = (key, column) => ({ key, title: key, text: "go on?", status: "waiting", column });
  const found = arrange({ units: [unit("merge", "ready")],
    runs: [run("start", "triage"), run("fix", "fix"), run("merged", "after"), run("pull", "pull")] });
  assert.deepEqual(names(found), ["merged", "quick: pull fix merge start"]);
});

test("who wrote and waits comes before a pull request that is only old and ready", () => {
  const others = { theirs: true };
  const wrote = { waitingOnYou: true, theirs: true };
  const found = arrange({ units: [unit("ready-old", "ready", { ...others, age: 272 }),
    unit("ready-new", "ready", { ...others, age: 5 }), unit("wrote-old", "close", { ...wrote, age: 76 }),
    unit("wrote-new", "close", { ...wrote, age: 5 }), unit("wrote-ready", "ready", { ...wrote, age: 90 })] });
  assert.deepEqual(names(found), ["wrote-ready", "person: wrote-new wrote-old ready-new ready-old"]);
});

test("what is put aside is back the next day, or when the operator wants it", async () => {
  const day = new Date(2026, 11, 27, 9).getTime();
  await putAside(root, "a", false, day);
  await putAside(root, "b", false, day);
  await putAside(root, "a", false, day);
  assert.deepEqual(await asideOn(root, day), ["b", "a"]);
  await putAside(root, "b", true, day);
  const aside = await asideOn(root, day);
  const found = arrange({ units: [unit("a", "ready"), unit("c", "close")], aside });
  assert.deepEqual([names(found), found.aside.map(({ title }) => title)], [["c"], ["a"]]);
  assert.deepEqual(await asideOn(root, new Date(2026, 11, 28, 0, 1).getTime()), []);
});
