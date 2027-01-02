import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { wasReopened } from "../../factory/lib/issue-fields.mjs";
import { earlierRuns, readFate, report } from "../../factory/lib/report.mjs";

const MERGE = { commit: "abc123", base: "master", at: "2026-12-24T15:16:07Z" };
let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-report-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function keep(name, data) {
  mkdirSync(join(root, "runs", name), { recursive: true });
  writeFileSync(join(root, "runs", name, "run.json"), typeof data === "string" ? data
    : JSON.stringify({ costUsd: 1, activeMs: 60_000, stages: {}, endedAt: data.started, ...data }));
}
const merged = (more) => ({ publish: { url: "u", ended: "merged" }, after: { merge: MERGE, failures: [], done: "now" },
  stages: { fix: { attempts: 1 } }, ...more });
const build = (fate = { reopened: false, reverted: false }) => report({ root, repositories: { BLOG: "x/y" },
  now: () => Date.parse("2026-12-25T12:00:00Z"), fateOf: async () => {
    if (fate instanceof Error) throw fate;
    return fate;
  } });

test("the time of the operator is that of merged fixes, apart for the usual ones", async () => {
  keep("BLOG-1", merged({ started: "2026-12-01T00:00:00Z", look: [], operatorMs: 60_000 }));
  keep("BLOG-2", merged({ started: "2026-12-02T00:00:00Z", look: [], operatorMs: 180_000 }));
  keep("BLOG-3", merged({ started: "2026-12-03T00:00:00Z", look: ["It is long."], operatorMs: 900_000,
    answers: [{ waitedMs: 60_000 }, {}, { waitedMs: 7_200_000 }] }));
  // From a version that did not measure it.
  keep("BLOG-4", merged({ started: "2026-12-04T00:00:00Z" }));
  keep("BLOG-5", { started: "2026-12-05T00:00:00Z", look: [], operatorMs: 9e9, stages: { fix: { attempts: 1 } } });
  const { issues, totals } = await build();
  assert.deepEqual(totals.usual, { count: 2, medianMs: 120_000 });
  assert.deepEqual(totals.full, { count: 1, medianMs: 900_000 });
  assert.deepEqual(totals.waited, { count: 1, medianMs: 7_260_000 });
  assert.deepEqual([totals.merged, totals.lastWeek, totals.failed, totals.unknown], [4, 4, 0, 0]);
  assert.deepEqual(issues.map(({ key, state }) => `${key} ${state}`), ["BLOG-1 merged", "BLOG-2 merged",
    "BLOG-3 merged", "BLOG-4 merged"].reverse());
  assert.deepEqual([issues[0].operatorMs, issues[0].fullReview], [undefined, true]);
  // Without `oneDecision` in the configuration, every fix gets a full review.
  keep("BLOG-6", merged({ started: "2026-12-06T00:00:00Z", operatorMs: 300_000 }));
  const more = await build();
  assert.deepEqual(more.totals.full, { count: 2, medianMs: 600_000 });
});

test("a merged fix still counts when its issue was taken up again", async () => {
  keep("BLOG-1.2026-12-01T00-00-00-000Z", merged({ started: "2026-12-01T00:00:00Z", costUsd: 20, operatorMs: 60_000,
    look: [], after: { merge: MERGE, failures: ["red"], done: "now" } }));
  const before = (await build()).totals;
  keep("BLOG-1", { started: "2026-12-02T00:00:00Z", costUsd: 2, outcome: { state: "refused", reason: "No" } });
  const { issues, fixes, totals } = await build();
  assert.deepEqual([totals.merged, totals.failed, totals.usual], [before.merged, before.failed, before.usual]);
  assert.deepEqual([totals.merged, totals.costUsd, totals.costPerMerged], [1, 22, 22]);
  assert.deepEqual([issues.map(({ state, costUsd }) => [state, costUsd]), fixes.length], [[["refused", 22]], 1]);
});

test("the runs that were set aside count with the last one, and only the issues that ended are listed", async () => {
  keep("BLOG-1.2026-12-01T00-00-00-000Z", { started: "2026-12-01T00:00:00Z", answers: [{}],
    stages: { fix: { attempts: 2 } }, review: { asked: [{}] } });
  keep("BLOG-1", merged({ started: "2026-12-02T00:00:00Z", costUsd: 3, answers: [{}, {}], review: { asked: [{}] } }));
  keep("BLOG-2", { started: "2026-12-03T00:00:00Z", outcome: { state: "refused", reason: "Closed" },
    endedAt: "2026-12-09T00:00:00Z" });
  keep("BLOG-3.2026-12-04T00-00-00-000Z", { started: "2026-12-04T00:00:00Z", endedAt: "2026-12-01T12:00:00Z" });
  keep("BLOG-4", "{ not JSON");
  keep("BLOG-5", { started: "2026-12-05T00:00:00Z", costUsd: 5 });
  // Merged, and still followed on CI: the board has it.
  keep("BLOG-6", { started: "2026-12-06T00:00:00Z", costUsd: 0, publish: { ended: "merged" }, after: {} });
  const { issues, totals } = await build();
  assert.deepEqual(issues.map(({ key, state, reason, aside }) => [key, state, reason, aside]),
    [["BLOG-2", "refused", "Closed", false], ["BLOG-1", "merged", undefined, false],
      ["BLOG-3", "set aside", undefined, true]]);
  assert.deepEqual([issues[1].costUsd, issues[1].answers], [4, 3]);
  assert.deepEqual(await earlierRuns(root, "BLOG-1"),
    [{ started: "2026-12-01T00:00:00Z", state: "set aside", reason: undefined, costUsd: 1 }]);
  assert.deepEqual([await earlierRuns(root, "BLOG-2"), await earlierRuns(root, "BLOG-9")], [[], []]);
  assert.deepEqual([totals.costUsd, totals.costPerMerged], [11, 3]);
});

test("a fix that went wrong after its merge is counted, and one that could not be checked is not taken for a good one",
  async () => {
    keep("BLOG-1", merged({}));
    assert.equal((await build({ reopened: true, reverted: false })).totals.failed, 1);
    assert.equal((await build({ reopened: false, reverted: true })).totals.failed, 1);
    const { totals } = await build(new Error("offline"));
    assert.deepEqual([totals.failed, totals.unknown], [0, 1]);
    keep("BLOG-1", merged({ after: { merge: MERGE, failures: [{}], done: "now" } }));
    assert.equal((await build()).totals.failed, 1);
  });

test("no run gives an empty report", async () => {
  const { issues, totals } = await build();
  assert.deepEqual([issues, totals.merged, totals.costPerMerged], [[], 0, undefined]);
});

test("what Claude advised is compared with what the operator decided, but for its questions", async () => {
  keep("BLOG-1", merged({ advice: [{ said: "merge", did: "merge" }, { said: "correct", did: "merge" },
    { said: "ask", did: "merge" }] }));
  const { totals } = await build();
  assert.deepEqual(totals.advised, { count: 2, same: 1 });
});

test("an issue is opened again when it loses its resolution after the merge", async () => {
  const change = (created, to) => ({ created, items: [{ field: "resolution", to, toString: to && "Fixed" }] });
  const fate = async (histories, messages = [], ok = true, openedAgain = undefined) => readFate(
    { repository: "x/y", key: "BLOG-1", merge: MERGE, openedAgain },
    (key, at) => wasReopened(key, at,
      async () => ({ ok, status: 503, json: async () => ({ changelog: { histories } }) })),
    async () => ({ code: 0, stdout: JSON.stringify([messages.map((message) => ({ commit: { message } }))]) }));
  const closed = change("2026-12-24T16:18:01.000+0100", "1");
  assert.deepEqual(await fate([closed]), { reopened: false, reverted: false });
  assert.equal((await fate([closed, change("2026-12-25T09:00:00.000+0100", null)])).reopened, true);
  // The factory opened it, to add something to the fix.
  const own = change("2026-12-25T09:00:00.000+0100", null);
  const byFactory = (histories) => fate(histories, [], true, "2026-12-25T08:00:00.000Z");
  assert.equal((await byFactory([closed, own])).reopened, false);
  assert.equal((await byFactory([closed, own, change("2026-12-26T09:00:00.000+0100", null)])).reopened, true);
  // One minute before the merge, in another time zone.
  assert.equal((await fate([change("2026-12-24T16:15:00.000+0100", null)])).reopened, false);
  assert.equal((await fate([closed], ["Revert \"x\"\n\nThis reverts commit abc123."])).reverted, true);
  await assert.rejects(fate([], [], false), /503/);
});

test("what became of a private fix is read in the public repository, not in its fork", async () => {
  const publish = { url: "https://github.com/x/y-ghsa-aaaa-bbbb-cccc/pull/1", ended: "merged" };
  keep("BLOG-1", merged({ started: "2026-12-01T00:00:00Z", repository: "x/y", secret: { restricted: true }, publish }));
  const asked = [];
  await report({ root, fateOf: async ({ repository }) => asked.push(repository) });
  assert.deepEqual(asked, ["x/y"]);
});
