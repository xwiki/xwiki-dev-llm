import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { openBase, ownChange, sendCode } from "../../factory/lib/finish.mjs";
import { makeCommit } from "../../factory/lib/publish.mjs";
import { pushCommit } from "../../factory/lib/pull-request.mjs";

let root;
let checkout;
let author;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const own = (folder, name) => [["user.name", name], ["user.email", "x@example.org"], ["commit.gpgsign", "false"]]
  .forEach(([key, value]) => git(folder, "config", key, value));
const LINES = ["one", "two", "three", "four", "five", "six", "seven"];
const text = (change = {}) => `${LINES.map((line) => change[line] ?? line).join("\n")}\n`;
/** Commits `files` in the clone of the author, and pushes them to `branch`. */
const push = (branch, files) => {
  for (const [file, content] of Object.entries(files)) writeFileSync(join(author, file), content);
  git(author, "add", "--all");
  git(author, "commit", "--quiet", "-m", "Change");
  git(author, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
  return git(author, "rev-parse", "HEAD");
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-finish-test-"));
  const origin = join(root, "origin");
  [author, checkout] = [join(root, "author"), join(root, "checkout")];
  git(root, "init", "--quiet", "--bare", "-b", "master", origin);
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  git(root, "clone", "--quiet", origin, author);
  own(author, "Ann");
  git(author, "checkout", "--quiet", "-b", "master");
  push("master", { "a.txt": text(), "b.txt": "b\n" });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("only what Claude changes is shown, and one commit takes it and the newer main branch to the pull request",
  async () => {
    const start = git(author, "rev-parse", "HEAD");
    const head = push("fix", { "a.txt": text({ one: "ONE" }), "b.txt": "theirs\n" });
    git(author, "checkout", "--quiet", start);
    const main = push("master", { "a.txt": text({ seven: "SEVEN" }) });
    git(root, "clone", "--quiet", "--single-branch", join(root, "origin"), checkout);
    own(checkout, "Op");
    const onto = await openBase({ checkout, base: "master" });
    assert.equal(onto, main);

    // The pull request, with one more line, and without its change of the other file.
    writeFileSync(join(checkout, "a.txt"), text({ one: "ONE", four: "FOUR", seven: "SEVEN" }));
    const patch = execFileSync("git", ["diff", "--binary"], { cwd: checkout });
    git(checkout, "checkout", "--quiet", ".");
    const { own: mine, gone } = await ownChange({ checkout, onto, head, patch });
    const lines = mine.toString().split("\n").filter((line) => /^[+-][^+-]/.test(line));
    assert.deepEqual([lines, gone], [["-four", "+FOUR", "-theirs", "+b"], ["b.txt"]]);

    writeFileSync(join(root, "pull.patch"), patch);
    const sent = await sendCode({ checkout, repository: "x/y", path: (name) => join(root, name),
      code: { onto, head, commit: "X-1: T", model: "Claude" },
      pull: { url: "https://x/3", from: "x/y", branch: "fix" } }, { openBase, makeCommit, pushCommit });
    git(author, "fetch", "--quiet");
    const commit = git(author, "rev-parse", "origin/fix");
    assert.equal(sent, `https://x/3/commits/${commit}`);
    assert.equal(git(author, "log", "-1", "--format=%P|%an|%s", commit), `${head} ${main}|Op|X-1: T`);
    git(author, "checkout", "--quiet", commit);
    assert.equal(readFileSync(join(author, "a.txt"), "utf8"), text({ one: "ONE", four: "FOUR", seven: "SEVEN" }));
  });

test("a pull request that conflicts with the main branch is compared with the markers of git", async () => {
  const start = git(author, "rev-parse", "HEAD");
  const head = push("fix", { "a.txt": text({ one: "THEIRS" }) });
  git(author, "checkout", "--quiet", start);
  push("master", { "a.txt": text({ one: "OURS" }) });
  git(root, "clone", "--quiet", join(root, "origin"), checkout);
  const onto = await openBase({ checkout, base: "master" });
  writeFileSync(join(checkout, "a.txt"), text({ one: "BOTH" }));
  const patch = execFileSync("git", ["diff", "--binary"], { cwd: checkout });
  const { own: mine, gone } = await ownChange({ checkout, onto, head, patch });
  assert.match(mine.toString(), /^-<<<<<<< [^]*^\+BOTH$/m);
  assert.deepEqual(gone, []);
});
