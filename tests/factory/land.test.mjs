import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { land } from "../../factory/lib/land.mjs";
import { checkBase, makeCommit } from "../../factory/lib/publish.mjs";
import { run } from "../../factory/lib/sbx.mjs";

let folder;
let checkout;
let other;
let fork;
let commit;
const git = (where, ...args) => execFileSync("git", ["-c", "user.name=Ann", "-c", "user.email=a@b.c", ...args],
  { cwd: where, encoding: "utf8", stdio: "pipe" }).trim();
const onMain = (...args) => git(join(folder, "origin.git"), ...args, "main");
/** Someone changes `file` on the public branch. */
function push(file, text, message = "Another change") {
  git(other, "pull", "-q", "origin", "main");
  writeFileSync(join(other, file), text);
  git(other, "add", ".");
  git(other, "commit", "-q", "-m", message);
  git(other, "push", "-q", "origin", "HEAD:main");
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "land-"));
  for (const name of ["origin.git", "fork.git"]) git(folder, "init", "-q", "--bare", "-b", "main", name);
  [checkout, other, fork] = ["checkout", "other", "fork.git"].map((name) => join(folder, name));
  git(folder, "init", "-q", "-b", "main", "other");
  git(other, "remote", "add", "origin", join(folder, "origin.git"));
  writeFileSync(join(other, "a"), "old\n");
  writeFileSync(join(other, "b"), "b\n");
  git(other, "add", ".");
  git(other, "commit", "-q", "-m", "First");
  git(other, "push", "-q", "origin", "main");
  git(folder, "clone", "-q", join(folder, "origin.git"), "checkout");
  for (const [name, value] of [["user.name", "Op"], ["user.email", "o@b.c"], ["commit.gpgsign", "false"]]) {
    git(checkout, "config", name, value);
  }
  git(checkout, "checkout", "-q", "--detach");
  writeFileSync(join(checkout, "a"), "new\n");
  git(checkout, "commit", "-q", "-a", "-m", "A telling message");
  commit = git(checkout, "rev-parse", "HEAD");
  git(checkout, "push", "-q", fork, "HEAD:refs/heads/BLOG-1");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const MESSAGE = "BLOG-1: Read it once\n\n* Once\n";
const merge = (runner, more = {}) => land({ checkout, branch: "main", commit, message: MESSAGE,
  from: { remote: fork, branch: "BLOG-1" }, ...more }, runner);

test("a private fix gets to the public branch as one commit, with only the message that was read", async () => {
  push("b", "changed\n");
  const landed = await merge();
  assert.deepEqual([landed.base, landed.commit], ["main", onMain("rev-parse")]);
  assert.ok(Date.parse(landed.at));
  assert.equal(onMain("log", "--format=%s|%an"), "BLOG-1: Read it once|Op\nAnother change|Ann\nFirst|Ann");
  assert.deepEqual([onMain("show").includes("telling"), git(other, "ls-remote", "origin").includes("BLOG-1")],
    [false, false]);
  assert.equal(git(join(folder, "origin.git"), "show", "main:b"), "changed");
  // It is known when it is tried again, also once others pushed.
  push("c", "c\n");
  assert.equal((await merge()).commit, landed.commit);
  assert.equal(onMain("rev-list", "--count"), "4");
});

test("what others push at the same time is kept", async () => {
  let pushed = 0;
  const landed = await merge(async (command, args, options) => {
    if (args[0] === "push" && pushed++ === 0) push("b", "just now\n");
    return run(command, args, options);
  });
  assert.deepEqual([pushed, landed.commit], [2, onMain("rev-parse")]);
  assert.equal(git(join(folder, "origin.git"), "show", "main:b"), "just now");
});

test("nothing is merged when it conflicts, or when someone changed what the operator read", async () => {
  push("a", "theirs\n");
  assert.deepEqual(await merge(), { conflict: true });
  git(checkout, "push", "-q", "--force", fork, "origin/main:refs/heads/BLOG-1");
  await assert.rejects(merge(), /Someone changed the pull request/);
  assert.equal(onMain("rev-list", "--count"), "2");
});

test("the same change under another name is told, and a push that is refused too", async () => {
  await assert.rejects(merge((command, args, options) => args[0] === "push"
    ? { code: 1, stdout: "", stderr: "remote: Permission denied" } : run(command, args, options)), /Permission denied/);
  push("a", "new\n", "By hand");
  await assert.rejects(merge(), /has the change already, in a commit that is not named/);
});

test("a private commit that git dropped from the clone is read again from its fork", async () => {
  git(checkout, "checkout", "-q", "--detach", "origin/main");
  writeFileSync(join(checkout, "a"), "private\n");
  const fix = Buffer.from(`${git(checkout, "diff")}\n`);
  git(checkout, "checkout", "-q", "--", "a");
  const mine = await makeCommit({ checkout, fix, message: "BLOG-1: One\n" });
  git(checkout, "push", "-q", fork, `${mine}:refs/heads/BLOG-2`);
  const drop = () => git(checkout, "gc", "-q", "--prune=now");
  drop();
  // It is no conflict.
  await assert.rejects(checkBase({ checkout, commit: mine }));
  assert.deepEqual(await checkBase({ checkout, commit: mine, from: fork }), { base: "main", problem: "" });
  drop();
  const next = await makeCommit({ checkout, fix, message: "BLOG-1: Two\n", parent: mine, from: fork });
  assert.equal(git(checkout, "rev-parse", `${next}^`), mine);
});
