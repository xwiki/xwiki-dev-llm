import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { mergeIntoMain, moveOnto, moveToMain, stillMarked } from "../../factory/lib/conflict.mjs";
import { makeCommit } from "../../factory/lib/publish.mjs";
import { openCopy } from "../../factory/lib/review.mjs";
import { readChanges } from "../../factory/lib/sandbox.mjs";

let root;
let checkout;
let other;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const own = (folder) => [["user.name", "Op"], ["user.email", "op@example.org"], ["commit.gpgsign", "false"]]
  .forEach(([name, value]) => git(folder, "config", name, value));
const push = (files) => {
  for (const [file, text] of Object.entries(files)) writeFileSync(join(other, file), text);
  git(other, "add", "--all");
  git(other, "commit", "--quiet", "-m", "Change");
  git(other, "push", "--quiet", "origin", "HEAD:refs/heads/master");
  return git(other, "rev-parse", "HEAD");
};
/** The patch that writes `files` in the checkout, which stays as it was. */
const patchOf = (files) => {
  for (const [file, text] of Object.entries(files)) writeFileSync(join(checkout, file), text);
  git(checkout, "add", "--all");
  const patch = execFileSync("git", ["diff", "--cached", "--binary"], { cwd: checkout });
  git(checkout, "reset", "--quiet", "--hard");
  return patch;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-conflict-"));
  [checkout, other] = [join(root, "checkout"), join(root, "other")];
  git(root, "init", "--quiet", "--bare", "--initial-branch=master", "server.git");
  git(root, "clone", "--quiet", join(root, "server.git"), other);
  own(other);
  push({ "a.txt": "one\n", "b.txt": "b\n" });
  git(root, "clone", "--quiet", join(root, "server.git"), checkout);
  own(checkout);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("the fix moves to the main branch with its conflicts marked, and its commit is then their merge", async () => {
  const [fix, proof] = [patchOf({ "a.txt": "mine\n", "c.txt": "new\n" }), patchOf({ "t.txt": "test\n" })];
  const first = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  const onto = push({ "a.txt": "theirs\n" });
  const before = git(checkout, "rev-parse", "HEAD");
  const found = await mergeIntoMain({ checkout, patches: [fix, proof] });
  assert.equal(git(checkout, "rev-parse", "HEAD"), before);
  assert.equal(git(checkout, "status", "--short"), "");
  assert.deepEqual([found.onto, found.files], [onto, ["a.txt"]]);
  assert.match(found.said, /CONFLICT \(content\)/);
  writeFileSync(join(root, "moved.patch"), found.patches[1]);
  for (let i = 0; i < 2; i += 1) {
    await moveOnto({ checkout, onto, from: join(root, "moved.patch"), proof: join(root, "proof.patch") });
  }
  assert.deepEqual(readFileSync(join(root, "proof.patch")), found.patches[1]);
  const changes = await readChanges(checkout, "HEAD", found.patches[0]);
  assert.equal(stillMarked(changes), "a.txt");
  assert.deepEqual(changes.map(({ path }) => path), ["a.txt", "c.txt"]);

  const solved = patchOf({ "a.txt": "both\n", "c.txt": "new\n" });
  assert.equal(stillMarked(await readChanges(checkout, "HEAD", solved)), undefined);
  const second = await makeCommit({ checkout, fix: solved, message: "BLOG-1: Bug", parent: first });
  assert.equal(git(checkout, "show", "-s", "--format=%P", second), `${first} ${onto}`);
  // The next one is on top of it, as usual.
  const third = await makeCommit({ checkout, fix: patchOf({ "a.txt": "more\n" }), message: "x", parent: second });
  assert.equal(git(checkout, "show", "-s", "--format=%P", third), second);
});

test("a checkout without any work goes to the tip of the main branch", async () => {
  const tip = push({ "a.txt": "theirs\n" });
  await moveToMain(checkout);
  assert.deepEqual([git(checkout, "rev-parse", "HEAD"), git(checkout, "status", "--short")], [tip, ""]);
});

test("what git can merge alone has no conflict", async () => {
  const fix = patchOf({ "a.txt": "mine\n" });
  push({ "b.txt": "theirs\n" });
  const { files, said, patches } = await mergeIntoMain({ checkout, patches: [fix, Buffer.alloc(0)] });
  assert.deepEqual([files, said, patches[1].length], [[], "", 0]);
  assert.match(patches[0].toString(), /-one\n\+mine/);
});

test("the operator's copy follows the checkout to the main branch", async () => {
  const folder = join(root, "copy");
  const fix = patchOf({ "a.txt": "mine\n" });
  const unsent = join(root, "unsent.patch");
  await openCopy({ checkout, folder, fix, unsent });
  const onto = push({ "a.txt": "theirs\n" });
  git(checkout, "fetch", "--quiet", "origin");
  git(checkout, "checkout", "--quiet", "--detach", onto);
  const solved = patchOf({ "a.txt": "both\n" });
  assert.equal(await openCopy({ checkout, folder, fix: solved, sent: fix, unsent }), false);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "both\n");
  assert.equal(git(folder, "rev-parse", "HEAD"), onto);
});
