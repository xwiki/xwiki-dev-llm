import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { leaveOut, leftOut, reviewsBy, sort, takeBack } from "../../factory/lib/usual.mjs";

const CONFIG = { oneDecision: { codeLines: 40 } };
const SIZE = "It changes 73 lines of code outside the tests.";
const KEPT = "It changes an existing test, `A.java`, and keeps all its checks.";
const FINE = { reopened: false, reverted: false };
const day = (i) => new Date(Date.UTC(2026, 11, i)).toISOString();
/** The merged fix `i`, started on that day of December. */
const fixed = (i, more) => ({ key: `BLOG-${i}`, state: "merged", started: day(i), reasons: [SIZE], asked: false,
  redAfter: false, fate: FINE, ...more });
const ten = Array.from({ length: 10 }, (_, i) => fixed(i + 1));
let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-usual-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const of = async (lines, id = "size") => (await reviewsBy(root, lines, CONFIG)).find((one) => one.id === id);

test("a full review counts for each of its reasons, until one that was needed", async () => {
  const lines = [fixed(1), fixed(2, { asked: true }), fixed(3, { reasons: [SIZE, KEPT] }), fixed(4),
    // These say nothing: not merged, not known, another reason, or far longer.
    fixed(5, { state: "closed" }), fixed(6, { fate: undefined }), fixed(7, { reasons: ["It is a high-risk change."] }),
    fixed(8, { reasons: ["It changes 81 lines of code outside the tests."] })];
  const { reviews, changed, inRow } = await of(lines);
  assert.deepEqual([reviews, changed, inRow], [4, ["BLOG-2"], 2]);
  assert.deepEqual((await of(lines, "kept")).reviews, 1);
  // Without a full review, one only tells that it was needed.
  assert.deepEqual((await of([...lines, fixed(9, { spared: [SIZE] })])).inRow, 2);
  assert.deepEqual((await of([...lines, fixed(9, { spared: [SIZE], redAfter: true })])).changed, ["BLOG-9", "BLOG-2"]);
  for (const more of [{ redAfter: true }, { redAfter: true, fate: undefined }, { fate: { reopened: true } },
    { fate: { reverted: true } }]) {
    assert.equal((await of([...lines, fixed(9, more)])).inRow, 0, JSON.stringify(more));
  }
});

test("a reason is left out only when enough reviews changed nothing, and for no other fix", async () => {
  const all = (lines) => reviewsBy(root, lines, CONFIG);
  assert.match(await leaveOut(root, "size", await all(ten.slice(1)), Date.parse(day(11))), /Only 9 reviews in a row/);
  assert.match(await leaveOut(root, "risk", await all(ten), Date.parse(day(11))), /no such reason/);
  assert.deepEqual(await leftOut(root), {});
  assert.equal(await leaveOut(root, "size", await all(ten), Date.parse(day(11))), undefined);
  const long = "It changes 81 lines of code outside the tests.";
  const checks = "It changes an existing test, `A.java`.";
  assert.deepEqual(sort([SIZE, KEPT, long, checks, "It is a high-risk change."], CONFIG, await leftOut(root)),
    { look: [KEPT, long, checks, "It is a high-risk change."], spared: [SIZE] });
  assert.equal(await leaveOut(root, "size", await all(ten)), undefined);
  assert.deepEqual(await leftOut(root), {});
});

test("a reason is back after the first fix that needed it, and not because of an older one", async () => {
  await leaveOut(root, "size", await reviewsBy(root, ten, CONFIG), Date.parse(day(11)));
  // It went wrong since, but the operator had the full review of that one.
  const older = [...ten.slice(1), fixed(1, { fate: { reopened: true } })];
  assert.deepEqual(await takeBack(root, await reviewsBy(root, [...older, fixed(12)], CONFIG)), []);
  assert.ok((await leftOut(root)).size);
  const back = await takeBack(root, await reviewsBy(root, [...older, fixed(12, { fate: { reverted: true } })], CONFIG));
  assert.deepEqual(back.map(({ id, changed }) => [id, changed[0]]), [["size", "BLOG-12"]]);
  assert.deepEqual(await leftOut(root), {});
});
