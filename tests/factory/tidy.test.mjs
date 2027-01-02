import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { openRecord } from "../../factory/lib/record.mjs";
import { bringCode, diskUse, dropCode, tidyRuns } from "../../factory/lib/tidy.mjs";
import { spaceOf } from "../../factory/web/board.js";

let root;
let clone;
const git = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "user.name=a", "-c", "user.email=a@b.c",
  ...args], { encoding: "utf8" }).trim();
/** A clone whose main branch went on since the runs started, with the code of the run `name`. */
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "factory-tidy-test-")));
  const origin = join(root, "origin");
  mkdirSync(origin);
  git(origin, "init", "--quiet", "--initial-branch=master");
  writeFileSync(join(origin, "A.java"), "one\n");
  git(origin, "add", ".");
  git(origin, "commit", "--quiet", "-m", "one");
  clone = join(root, "clone");
  execFileSync("git", ["clone", "--quiet", "--no-checkout", origin, clone]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const add = (folder) => git(clone, "worktree", "add", "--quiet", "--detach", folder, "origin/HEAD");
async function runOf(name, data) {
  const folder = join(root, "runs", name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "run.json"), JSON.stringify({ key: name.split(".")[0], stages: {}, ...data }));
  add(join(folder, "checkout"));
  return folder;
}
const OVER = { publish: { ended: "merged" }, after: { done: true }, endedAt: "2026-12-30T10:00:00Z" };

test("the code of a run that is over goes, and comes back at the same commit", async () => {
  const folder = await runOf("BLOG-1", { ...OVER, repository: "x/y" });
  const head = git(clone, "rev-parse", "origin/HEAD");
  for (const name of ["review", "follow-1"]) add(join(folder, name));
  writeFileSync(join(folder, "review", "A.java"), "mine\n");
  writeFileSync(join(folder, "follow-1.patch"), "kept");
  await tidyRuns(root);
  for (const name of ["checkout", "review", "follow-1"]) assert.equal(existsSync(join(folder, name)), false);
  assert.match(readFileSync(join(folder, "review-last.patch"), "utf8"), /\+mine/);
  assert.equal(existsSync(join(folder, "follow-1.patch")), true);
  assert.equal(git(clone, "worktree", "list").split("\n").length, 1);

  // The main branch goes on meanwhile.
  writeFileSync(join(root, "origin", "A.java"), "two\n");
  git(join(root, "origin"), "commit", "--quiet", "-am", "two");
  git(clone, "fetch", "--quiet");
  const record = await openRecord("BLOG-1", root);
  assert.deepEqual(record.data.code, { head });
  const outside = { checkout: async (repository, target) => add(target) };
  await bringCode(record, outside);
  assert.equal(readFileSync(join(folder, "checkout", "A.java"), "utf8"), "one\n");
  // It is there: nothing is done again.
  await bringCode(record, { checkout: () => assert.fail("It is there") });
});

test("a run that goes on keeps its code, and one that was set aside does not", async () => {
  const going = await runOf("BLOG-1", { publish: { ended: "merged" }, after: {} });
  const aside = await runOf("BLOG-1.2026-12-30T10-00-00-000Z", {});
  const file = join(aside, "run.json");
  const ended = new Date("2026-12-02T10:00:00Z");
  utimesSync(file, ended, ended);
  await tidyRuns(root);
  // Its end is still the last time that it was written before.
  assert.equal(JSON.parse(readFileSync(file, "utf8")).endedAt, ended.toISOString());
  assert.deepEqual([going, aside].map((folder) => existsSync(join(folder, "checkout"))), [true, false]);
});

test("the code stays when GitHub does not have its commit, and one that fails does not keep the others", async () => {
  const folder = await runOf("BLOG-1", OVER);
  writeFileSync(join(folder, "checkout", "A.java"), "local\n");
  git(join(folder, "checkout"), "commit", "--quiet", "-am", "local");
  assert.equal(await dropCode(folder), undefined);
  assert.equal(existsSync(join(folder, "checkout")), true);
  await runOf("BLOG-2", OVER);
  const seen = [];
  await tidyRuns(root, async (one) => {
    seen.push(one.split("/").at(-1));
    throw new Error("No space");
  });
  assert.deepEqual(seen.sort(), ["BLOG-1", "BLOG-2"]);
});

test("the page says what the factory takes on the disk", async () => {
  mkdirSync(join(root, "runs"));
  const GB = 1024 ** 2;
  const sizes = { [root]: 9 * GB, [join(root, "runs")]: 5.2 * GB, [clone]: 15 * GB };
  const use = await diskUse(root, { free: async () => 31, sandboxes: clone,
    runner: async (_, [, path]) => ({ code: 0, stdout: Buffer.from(`${Math.round(sizes[path])}\t${path}\n`) }) });
  assert.equal(spaceOf(use), "On this disk, the factory takes 24 GB: its sandboxes 15 GB, the issues 5 GB, "
    + "what they share 4 GB. 31 GB are free, and it waits for 15 before it builds. The code of an issue is removed "
    + "when the issue ends.");
  assert.match(spaceOf({ issues: 0.1, shared: 0.2, images: 0, free: 3, needed: 15 }),
    /takes less than 1 GB: the issues/);
});
