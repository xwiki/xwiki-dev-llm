import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  dailyClose, inGroups, isOld, problemWithJudged, readWaiting, updateWaiting,
} from "../../factory/lib/waiting.mjs";
import { grouped } from "../../factory/web/waiting.js";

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

test("each entry of the page is in one group: a person who waits comes first", () => {
  const unit = (title, cls, more) => ({ title, cls, waitingOnYou: false, theirs: false, ...more });
  const names = (units) => grouped(units).map(([name, taken]) => [name, taken.map(({ title }) => title)]);
  assert.deepEqual(names([unit("a", "ready"), unit("b", "ready", { waitingOnYou: true }), unit("c", "close"),
    unit("d", "ready", { theirs: true }), unit("e", "not-close", { waitingOnYou: true })]),
  [["Someone waits for you", ["b"]], ["Ready to finish", ["a"]], ["One step from done", ["c"]],
    ["The work of others", ["d"]], ["Nothing to do for now", ["e"]]]);
});
