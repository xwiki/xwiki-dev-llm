import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { holdTurns, inTurn, takeTurn, turnOf, withClones } from "../../factory/lib/queue.mjs";

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-queue-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Work that lasts until `end()`. */
function work(name, seen) {
  let end;
  const over = new Promise((resolve) => {
    end = resolve;
  });
  const action = async () => {
    seen.push(`${name} starts`);
    await over;
    seen.push(`${name} ends`);
    return name;
  };
  return { action, end };
}
const settle = () => new Promise((resolve) => {
  setTimeout(resolve, 30);
});
/** Waits for what must happen, however slow the machine is. */
const until = async (condition) => {
  while (!condition()) await settle();
};
const patient = { wait: (ready) => ready ?? settle() };

test("one works at a time, in the order they came", async () => {
  const seen = [];
  const [a, b, c] = ["a", "b", "c"].map((name) => work(name, seen));
  const all = [a, b, c].map(({ action }) => takeTurn(action, { root, ...patient }));
  c.end();
  b.end();
  await until(() => seen.length > 0);
  await settle();
  assert.deepEqual(seen, ["a starts"]);
  a.end();
  assert.deepEqual(await Promise.all(all), [{ result: "a" }, { result: "b" }, { result: "c" }]);
  assert.deepEqual(seen, ["a starts", "a ends", "b starts", "b ends", "c starts", "c ends"]);
});

test("others work while one waits for the operator, which then waits for its turn again", async () => {
  const seen = [];
  const [asks, other] = [work("asks", seen), work("other", seen)];
  let answer;
  const answered = new Promise((resolve) => {
    answer = resolve;
  });
  const first = takeTurn(async (aside) => {
    seen.push("asks");
    seen.push(await aside(() => answered));
    return asks.action();
  }, { root, stage: "review", ...patient });
  const second = takeTurn(other.action, { root, stage: "triage", ...patient });
  await until(() => seen.includes("other starts"));
  answer("go on");
  await settle();
  assert.deepEqual(seen, ["asks", "other starts"]);
  other.end();
  asks.end();
  assert.deepEqual(await Promise.all([first, second]), [{ result: "asks" }, { result: "other" }]);
  assert.deepEqual(seen.slice(2), ["other ends", "go on", "asks starts", "asks ends"]);
});

test("after the last answer, the turn is not waited for", async () => {
  const seen = [];
  const other = work("other", seen);
  const first = takeTurn((aside) => aside(async () => {
    await until(() => seen.length > 0);
    return "later";
  }, (answer) => answer === "later"), { root, stage: "review", ...patient });
  const second = takeTurn(other.action, { root, ...patient });
  assert.deepEqual(await first, { result: "later" });
  other.end();
  await second;
});

test("a triage goes first, then what is nearest to its end", async () => {
  const seen = [];
  const a = work("reproduce", seen);
  const first = takeTurn(a.action, { root, stage: "reproduce", ...patient });
  const others = ["reproduce", "fix", "review", "fix", "triage"].map((stage, index) =>
    takeTurn(() => seen.push(`${stage} ${index}`), { root, stage, ...patient }));
  a.end();
  await Promise.all([first, ...others]);
  assert.deepEqual(seen.slice(2), ["triage 4", "review 2", "fix 1", "fix 3", "reproduce 0"]);
});

test("an issue goes on with its next stage before one that is further from its end", async () => {
  const seen = [];
  const a = work("a fixes", seen);
  const first = takeTurn(a.action, { root, stage: "fix", ...patient });
  const other = takeTurn(() => seen.push("b reproduces"), { root, stage: "reproduce", ...patient });
  a.end();
  await first;
  // What a run does between two stages.
  await settle();
  await takeTurn(() => seen.push("a is reviewed"), { root, stage: "review", ...patient });
  await other;
  assert.deepEqual(seen.slice(1), ["a fixes ends", "a is reviewed", "b reproduces"]);
});

test("one that only reads works beside one that builds, and not beside another that reads", async () => {
  const seen = [];
  const [builds, reads] = [work("builds", seen), work("reads", seen)];
  const all = [takeTurn(builds.action, { root, stage: "fix", ...patient }),
    takeTurn(reads.action, { root, stage: "triage", reads: true, ...patient }),
    takeTurn(() => seen.push("publishes"), { root, stage: "publish", reads: true, ...patient })];
  await until(() => seen.length > 1);
  await settle();
  assert.deepEqual([...seen].sort(), ["builds starts", "reads starts"]);
  reads.end();
  await until(() => seen.length > 3);
  assert.deepEqual(seen.slice(2), ["reads ends", "publishes"]);
  builds.end();
  await Promise.all(all);
});

test("a fix that was sent back goes before the first fix of another issue", () => {
  assert.equal(turnOf("fix", {}), "fix");
  assert.equal(turnOf("fix", { reviewer: { findings: [], rounds: 1 } }), "review");
  assert.equal(turnOf("fix", { reviewer: { rounds: 1 }, publish: { url: "https://x.org/1" } }), "respond");
  assert.equal(turnOf("reproduce", { reviewer: { rounds: 1 } }), "reproduce");
});

test("one that leaves or fails does not hold the others up", async () => {
  const seen = [];
  const a = work("a", seen);
  const first = takeTurn(a.action, { root, ...patient });
  assert.deepEqual(await takeTurn(() => seen.push("never"), { root, wait: async () => true }), { left: true });
  const failing = takeTurn(() => {
    throw new Error("broken");
  }, { root, ...patient });
  const last = takeTurn(() => "last", { root, ...patient });
  a.end();
  await first;
  await assert.rejects(failing, /broken/);
  assert.deepEqual(await last, { result: "last" });
  assert.deepEqual(seen, ["a starts", "a ends"]);
});

test("while the turns are held, only what has begun goes on", async (t) => {
  t.after(() => holdTurns(false));
  const seen = [];
  const [a, b] = [work("a", seen), work("b", seen)];
  let answer;
  const asks = takeTurn(async (aside) => {
    await aside(() => new Promise((resolve) => {
      answer = resolve;
    }));
    seen.push("asks goes on");
  }, { root, ...patient });
  await until(() => answer);
  const first = takeTurn(a.action, { root, ...patient });
  await until(() => seen.length === 1);
  const second = takeTurn(b.action, { root, stage: "triage", ...patient });
  holdTurns(true);
  a.end();
  await first;
  // The time that a free turn waits for the issue that gave it back.
  await new Promise((resolve) => {
    setTimeout(resolve, 1_100);
  });
  assert.deepEqual(seen, ["a starts", "a ends"]);
  answer();
  await asks;
  await inTurn(root, "care", async () => seen.push("care"));
  assert.deepEqual(seen.slice(2), ["asks goes on", "care"]);
  b.end();
  holdTurns(false);
  await second;
  assert.deepEqual(seen.slice(4), ["b starts", "b ends"]);
});

test("another process that works is waited for, without a signal from it", async () => {
  // The parent of this process is another one, and alive.
  writeFileSync(join(root, "lock"), String(process.ppid));
  const signals = [];
  const { result } = await takeTurn(() => "done", { root, wait: async (ready) => {
    signals.push(ready);
    if (signals.length === 2) rmSync(join(root, "lock"));
  } });
  assert.equal(result, "done");
  assert.deepEqual(signals, [undefined, undefined]);
});

test("the shared clones are used by one at a time", async () => {
  const seen = [];
  const a = work("a", seen);
  const first = withClones(a.action, root);
  await until(() => seen.length > 0);
  const second = withClones(() => seen.push("b"), root);
  await settle();
  assert.deepEqual(seen, ["a starts"]);
  a.end();
  await Promise.all([first, second]);
  assert.deepEqual(seen, ["a starts", "a ends", "b"]);
});
