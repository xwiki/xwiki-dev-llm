import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { isCodeDue, isDue, learned, reviewRuns, transcript } from "../../factory/lib/learn.mjs";

const LIMITS = { every: 2, most: 3, read: { model: "m", budgetUsd: 6, minutes: 1 },
  check: { model: "m", budgetUsd: 4, minutes: 1 } };
const ENDED = { outcome: { state: "refused" }, stages: { triage: { result: { answer: {} } } } };
const FINDING = { kind: "falseClaim", title: "A defect that is not there", issues: ["BLOG-1"],
  said: "It shows raw text", evidence: "The picture has none", where: "rules", change: "show.md",
  proof: "Run it again" };
const checked = (number, verdict) => ({ number, verdict, why: "Read it", better: "" });

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-learn-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function keep(key, data = {}, files = {}) {
  const folder = join(root, "runs", key);
  mkdirSync(folder, { recursive: true });
  const [day] = /\d+/.exec(key);
  writeFileSync(join(folder, "run.json"), JSON.stringify({ key, started: `2026-12-0${day}T00:00:00Z`, ...ENDED,
    ...data }));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
}

/** Reviews the runs, where each session gives the next of `answers`. */
function review(answers, { own, ...more } = {}) {
  const seen = { asked: [], sandboxes: 0, sent: undefined, from: undefined };
  const outside = {
    now: () => Date.parse("2026-12-25T10:00:00Z") + seen.asked.length,
    checkout: async (repository, folder) => {
      seen.from = repository;
      mkdirSync(folder);
      return "url";
    },
    prepare: async (_, { hide }) => {
      seen.hidden = hide;
      seen.sandboxes += 1;
    },
    removeSandbox: async () => {
      seen.sandboxes -= 1;
    },
    sendRuns: async (_, folder) => {
      seen.sent = Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((one) => one.isFile()).map(({ parentPath, name }) =>
          [join(parentPath, name).slice(folder.length + 1), readFileSync(join(parentPath, name), "utf8")]));
    },
    runSession: async (_, asked) => {
      seen.asked.push(asked);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return { id: "s", status: "done", costUsd: 1, log: "log", answer, ...answer.session };
    },
    ...more,
  };
  return { seen, go: () => reviewRuns({ root, limits: LIMITS, own }, outside) };
}

test("the runs that ended are read, each finding is checked by another session, and both are kept", async () => {
  const log = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Hello" }] } });
  keep("BLOG-1", {}, { "triage-1-1.jsonl": log, "lessons.md": "L", "fix-session.tar": "big",
    "fix-check-1-1.log": "x" });
  keep("BLOG-2", { publish: { url: "p/1" }, after: { followUps: [{ url: "p/2" }, {}] } });
  keep("BLOG-3", { outcome: { state: "accepted" } });
  // Refused before any session: there is nothing to read.
  keep("BLOG-4", { stages: { triage: { result: { refusal: "Closed" } } } });
  const { seen, go } = review([{ findings: [FINDING, FINDING] },
    { checks: [checked(2, "refuted"), checked(1, "confirmed")] }]);
  assert.equal(await isDue(root, LIMITS), true);
  const result = await go();
  assert.equal(seen.from, "xwiki/xwiki-dev-llm");
  assert.deepEqual(seen.hidden, ["p/1", "p/2"]);
  assert.deepEqual(Object.keys(seen.sent).sort(), ["BLOG-1/failed.json", "BLOG-1/lessons.md", "BLOG-1/run.json",
    "BLOG-1/sessions/triage-1-1.txt", "BLOG-2/failed.json", "BLOG-2/run.json"]);
  assert.equal(seen.sent["BLOG-1/sessions/triage-1-1.txt"], "SAID: Hello\n");
  // The second one does not go on with the first.
  assert.equal(seen.asked[1].resume, undefined);
  assert.match(seen.asked[1].prompt, /"number": 2/);
  assert.equal(seen.sandboxes, 0);
  assert.deepEqual(result.findings.map(({ check }) => check.verdict), ["confirmed", "refuted"]);
  assert.equal(result.costUsd, 2);
  const { waiting, done: [kept] } = await learned(root, LIMITS);
  assert.deepEqual([waiting, kept], [[], result]);
  assert.equal(existsSync(join(root, "reviews", "2026-12-25T10-00-00-000Z", "checkout")), false);
  assert.equal(await go(), undefined);
  // An issue that was started again is another run.
  keep("BLOG-1", { started: "2026-12-26T00:00:00Z" });
  assert.deepEqual((await learned(root, LIMITS)).waiting, ["BLOG-1"]);
  assert.equal(await isDue(root, LIMITS), false);
  // The next review does not report again what the operator already has.
  const next = review([{ findings: [] }]);
  await next.go();
  assert.equal(next.seen.asked[0].prompt.split('"title": "A defect that is not there"').length, 2);
});

test("no lesson is drawn from a private run", async () => {
  keep("BLOG-1", { secret: { restricted: false } });
  keep("BLOG-2", { stages: { triage: { result: { answer: {} } }, fix: { isVulnerability: true } } });
  const tier = { kinds: ["security"], why: "A guest can run code" };
  keep("BLOG-3", { outcome: { state: "refused" }, stages: { triage: { result: { answer: { tier } } } } });
  assert.deepEqual((await learned(root, LIMITS)).waiting, []);
});

test("a run that was given up is reviewed too, beside the next one on the same issue", async () => {
  const aside = "BLOG-1.2026-12-02T10-00-00-000Z";
  keep(aside, { key: "BLOG-1", outcome: { state: "accepted" } }, { "lessons.md": "Given up" });
  keep("BLOG-1", { started: "2026-12-03T00:00:00Z", outcome: { state: "accepted" } });
  assert.deepEqual((await learned(root, LIMITS)).waiting, ["BLOG-1"]);
  const { seen, go } = review([{ findings: [{ ...FINDING, issues: ["../BLOG-1"] }] },
    { findings: [{ ...FINDING, issues: [aside] }] }, { checks: [checked(1, "confirmed")] }]);
  const { findings: [finding] } = await go();
  assert.match(seen.asked[1].prompt, /"\.\.\/BLOG-1", which is not a folder/);
  assert.deepEqual([finding.runs, finding.issues], [[aside], ["BLOG-1"]]);
  assert.deepEqual(Object.keys(seen.sent).sort(), ["failed.json", "lessons.md", "run.json"]
    .map((name) => `${aside}/${name}`));
  assert.deepEqual((await learned(root, LIMITS)).waiting, []);
});

test("the factory reviews its own code, for one kind of problem after the other", async () => {
  const limits = { ...LIMITS, own: { every: 1 } };
  assert.equal(await isCodeDue(root, limits), false);
  keep("BLOG-1");
  await review([{ findings: [] }]).go();
  assert.deepEqual([await isCodeDue(root, limits), await isCodeDue(root, LIMITS)], [true, false]);
  const found = { title: "The same loop is there twice", evidence: "a and b", change: "One", proof: "The tests" };
  const stopped = await review([new Error("No sandbox")], { own: true }).go();
  assert.deepEqual([stopped.kind, await isCodeDue(root, limits)], ["bug", false]);
  for (const [i, kind] of ["bug", "design", "architecture", "bug"].entries()) {
    const { seen, go } = review([{ findings: [found] }, { checks: [checked(1, "confirmed")] }],
      { own: true, now: () => Date.parse("2026-12-26T10:00:00Z") + i * 1000 });
    const result = await go();
    assert.match(seen.asked[0].prompt, new RegExp(`"kind": "${kind}"`));
    assert.deepEqual([result.kind, result.runs, result.findings[0].kind, result.findings[0].where],
      [kind, [], kind, "program"]);
  }
  assert.equal(await isCodeDue(root, limits), false);
});

test("without a finding nothing is checked, and a review takes only as many runs as allowed", async () => {
  for (let i = 1; i <= 4; i += 1) keep(`BLOG-${i}`);
  const { seen, go } = review([{ findings: [] }]);
  assert.deepEqual((await go()).runs.map(({ key }) => key), ["BLOG-1", "BLOG-2", "BLOG-3"]);
  assert.equal(seen.asked.length, 1);
  assert.deepEqual((await learned(root)).waiting, ["BLOG-4"]);
});

test("a check that misses a finding is asked again in the same session, once", async () => {
  keep("BLOG-1");
  const { seen, go } = review([{ findings: [FINDING] }, { checks: [] }, { checks: [checked(1, "unsure")] }]);
  assert.equal((await go()).findings[0].check.verdict, "unsure");
  assert.equal(seen.asked[2].resume, "s");
  assert.match(seen.asked[2].prompt, /each of the 1 findings once/);
});

test("a review that stops says why, reads its runs again next time, and none starts by itself after it", async () => {
  keep("BLOG-1");
  keep("BLOG-2");
  for (const [answers, reason, costUsd] of [
    [[new Error("No sandbox")], /No sandbox/, 0],
    // The cost of a session that was cut is not known: its cap counts.
    [[{ session: { status: "time cap", costUsd: undefined } }], /time cap/, 6],
    [[{ findings: [FINDING] }, { checks: [] }, { checks: [] }], /each of the 1 findings/, 2],
  ]) {
    const { seen, go } = review(answers);
    const result = await go();
    assert.match(result.stopped, reason);
    assert.equal(result.costUsd, costUsd);
    assert.equal(seen.sandboxes, 0);
    assert.equal(await isDue(root, LIMITS), false);
    assert.equal((await learned(root, LIMITS)).waiting.length, 2);
    rmSync(join(root, "reviews"), { recursive: true });
  }
  assert.equal(await isDue(root), false);
});

test("a transcript has what was said and done, without the pictures nor the end of long texts", () => {
  const event = (type, ...content) => JSON.stringify({ type, message: { content } });
  const told = transcript([
    event("assistant", { type: "tool_use", name: "Bash", input: { command: "ls" } }),
    event("user", { type: "tool_result", content: [{ type: "text", text: "x".repeat(2000) }, { type: "image" }] }),
    event("user", { type: "tool_result", content: "short" }), '{"type":"result"}', '{"type":"assist',
  ].join("\n"));
  assert.equal(told, `DID: Bash {"command":"ls"}\n\nGOT: ${"x".repeat(1500)} [… 508 more]\n\nGOT: short\n`);
});
