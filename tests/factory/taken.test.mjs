import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { joinPull, problemWithTaken, readTaken } from "../../factory/lib/taken.mjs";

const REPO = { full_name: "x/y", private: false, default_branch: "master" };
const PULL = { title: "BLOG-1: A bug", body: null, html_url: "https://github.com/x/y/pull/3", state: "open",
  draft: false, user: { login: "op" }, base: { ref: "master", repo: REPO },
  head: { ref: "my-fix", sha: "h", repo: { full_name: "x/y" } } };
const FILES = ["a/src/main/java/A.java", "a/src/test/java/ATest.java"];
const read = (pull, files = FILES) => readTaken("gh:x/y#3", async (command, [, path]) => ({ code: 0, stderr: "",
  stdout: JSON.stringify(path === "user" ? { login: "op" }
    : path.includes("/files") ? [files.map((filename) => ({ filename }))] : { ...PULL, ...pull }) }));

test("a pull request of the operator is taken with its issue", async () => {
  assert.deepEqual(await read({}), { key: "BLOG-1", repository: "x/y", number: 3, url: PULL.html_url,
    branch: "my-fix", head: "h", author: "op", code: true, body: "" });
  assert.equal((await read({}, ["pom.xml", FILES[1], "a/a-test/a-test-pageobjects/src/main/java/P.java"])).code, false);
});

test("one without an issue is taken with its title, and what its files are does not matter", async () => {
  const { key, title, noIssue } = await read({ title: "[Misc] Simplify" });
  assert.deepEqual([key, title, noIssue], ["MISC-3", "[Misc] Simplify", true]);
  assert.equal(problemWithTaken("feature", { code: false, noIssue }), undefined);
});

test("what the factory cannot finish is not taken", async () => {
  const base = (more) => ({ base: { ref: "master", repo: { ...REPO, ...more } } });
  for (const [pull, why] of [
    [base({ private: true }), /private/], [base({ private: undefined }), /private/],
    [{ state: "closed" }, /not open/], [{ draft: true }, /draft/], [{ user: { login: "ann" } }, /of ann/],
    [{ head: { ...PULL.head, repo: { full_name: "op/y" } } }, /fork/], [{ head: { ...PULL.head, repo: null } }, /fork/],
    [{ base: { ref: "stable-1.x", repo: REPO } }, /into stable-1\.x/], [{ title: "A bug" }, /key of an issue/],
    [{ title: "BLOG-1, 2: Two bugs" }, /key of an issue/],
  ]) await assert.rejects(read(pull), why);
  assert.deepEqual(["test", "bug"].map((work, i) => problemWithTaken(work, { code: i === 1 })), [undefined, undefined]);
  // A run that was started before this was kept.
  assert.equal(problemWithTaken("bug", {}), undefined);
  assert.match(problemWithTaken("test", { code: true }), /also changes other code/);
  assert.match(problemWithTaken("bug", { code: false }), /asks for more than tests/);
  await assert.rejects(readTaken("jira:BLOG-1"), /not a pull request/);
});

test("the change of the pull request joins the main branch and the test, with its conflicts marked", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "factory-taken-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const other = join(root, "other");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString()
    .trim();
  const push = (branch, files) => {
    for (const [file, text] of Object.entries(files)) writeFileSync(join(other, file), text);
    git(other, "add", "--all");
    git(other, "-c", "user.name=Op", "-c", "user.email=op@example.org", "-c", "commit.gpgsign=false", "commit",
      "--quiet", "-m", "Change");
    git(other, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
    return git(other, "rev-parse", "HEAD");
  };
  git(root, "init", "--quiet", "--bare", "--initial-branch=master", "server.git");
  git(root, "clone", "--quiet", join(root, "server.git"), other);
  const first = push("master", { "a.txt": "one\n", "b.txt": "b\n" });
  const head = push("my-fix", { "a.txt": "mine\n", "t.txt": "test\n" });
  git(other, "checkout", "--quiet", "--detach", first);
  push("master", { "b.txt": "newer\n" });
  git(root, "clone", "--quiet", "--single-branch", join(root, "server.git"), checkout);
  const proofOf = (text) => {
    writeFileSync(join(checkout, "t.txt"), text);
    git(checkout, "add", "--all");
    const patch = execFileSync("git", ["diff", "--cached", "--binary"], { cwd: checkout });
    git(checkout, "reset", "--quiet", "--hard");
    return patch;
  };
  const alone = await joinPull({ checkout, head, proof: Buffer.alloc(0) });
  assert.deepEqual(alone.files, []);
  assert.deepEqual(alone.start, alone.pull);
  assert.match(alone.pull.toString(), /\+mine/);
  // What came on the main branch since is not in the change.
  assert.doesNotMatch(alone.pull.toString(), /b\.txt/);
  const same = await joinPull({ checkout, head, proof: proofOf("test\n") });
  assert.deepEqual([same.files, same.start], [[], alone.pull]);
  const differs = await joinPull({ checkout, head, proof: proofOf("another\n") });
  assert.deepEqual(differs.files, ["t.txt"]);
  assert.match(differs.start.toString(), /\+<<<<<<< /);
  assert.equal(git(checkout, "status", "--short"), "");
});
