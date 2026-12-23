import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  checkBase, commitMessage, makeCommit, modelName, pullRequestText, quiet, sendPullRequest,
} from "../../factory/lib/publish.mjs";
import { run } from "../../factory/lib/sbx.mjs";

let root;
let server;
let checkout;
let fix;
let calls;
let open;

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();

/** git is real, against a repository of this folder; gh is not. */
const runner = async (program, args, options) => {
  if (program !== "gh") return run(program, args, options);
  calls.push(args);
  const stdout = args[1] === "list" ? JSON.stringify(open.map((url) => ({ url })))
    : "Creating…\nhttps://github.com/x/y/pull/1\n";
  return { code: 0, stdout: Buffer.from(stdout), stderr: "" };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-publish-"));
  server = join(root, "server.git");
  checkout = join(root, "checkout");
  calls = [];
  open = [];
  git(root, "init", "--quiet", "--bare", "--initial-branch=master", server);
  git(root, "clone", "--quiet", server, checkout);
  for (const [name, value] of [["user.name", "Op"], ["user.email", "op@example.org"], ["commit.gpgsign", "false"]]) {
    git(checkout, "config", name, value);
  }
  writeFileSync(join(checkout, "a.txt"), "one\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Start");
  git(checkout, "push", "--quiet", "origin", "HEAD:refs/heads/master");
  writeFileSync(join(checkout, "a.txt"), "two\n");
  fix = execFileSync("git", ["diff", "--binary"], { cwd: checkout });
  git(checkout, "checkout", "--quiet", "a.txt");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const send = (commit) => sendPullRequest({ checkout, repository: "x/y", commit, branch: "BLOG-1", base: "master",
  title: "BLOG-1: Bug", bodyFile: "body.md" }, runner);

test("the commit holds the fix alone, by the operator, and the checkout is untouched", async () => {
  const message = commitMessage({ key: "BLOG-1", title: "Bug", change: "Use @Inject, see #12",
    model: "Claude Opus 5.6" });
  writeFileSync(join(checkout, "secret.txt"), "not mine to send");
  const commit = await makeCommit({ checkout, fix, message });
  assert.equal(git(checkout, "show", "--format=%an|%s", "--name-only", commit), "Op|BLOG-1: Bug\n\na.txt");
  assert.match(git(checkout, "show", "-s", "--format=%b", commit),
    /\* Use `@Inject`, see `#12`\n\nCo-Authored-By: Claude Opus/);
  assert.equal(git(checkout, "status", "--short"), "?? secret.txt");
});

test("the branch is created and the pull request opened, once even when the run stopped in between", async () => {
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  assert.equal(await send(commit), "https://github.com/x/y/pull/1");
  assert.equal(git(server, "rev-parse", "BLOG-1"), commit);
  assert.equal(git(server, "log", "--format=%s", "master"), "Start");
  open = ["https://github.com/x/y/pull/1"];
  assert.equal(await send(commit), open[0]);
  assert.equal(calls.filter((args) => args[1] === "create").length, 1);
});

test("a branch that someone else created is never overwritten", async () => {
  git(checkout, "push", "--quiet", "origin", "HEAD:refs/heads/BLOG-1");
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  await assert.rejects(send(commit), /already exists/);
  assert.notEqual(git(server, "rev-parse", "BLOG-1"), commit);
  assert.equal(calls.length, 0);
});

test("a main branch that moved is a problem only when the fix no longer merges", async () => {
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  const other = join(root, "other");
  git(root, "clone", "--quiet", server, other);
  const push = (file, text) => {
    writeFileSync(join(other, file), text);
    git(other, "add", "--all");
    git(other, "-c", "user.name=b", "-c", "user.email=b@example.org", "-c", "commit.gpgsign=false",
      "commit", "--quiet", "-m", file);
    git(other, "push", "--quiet", "origin", "master");
  };
  push("b.txt", "new\n");
  assert.deepEqual(await checkBase({ checkout, commit }), { base: "master", problem: "" });
  push("a.txt", "three\n");
  assert.match((await checkBase({ checkout, commit })).problem, /no longer merges into master/);
});

test("names and numbers that GitHub would link are put in backticks, once", () => {
  assert.equal(quiet("@since and `@param` in #12, not a@b.c nor #deleteCategory"),
    "`@since` and `@param` in `#12`, not a@b.c nor #deleteCategory");
});

test("the model is named as in the log of its session", () => {
  assert.equal(modelName('{"model":"claude-opus-5-6"}'), "Claude Opus 5.6");
  assert.equal(modelName('{"model":"claude-haiku-5-5-20260901"}'), "Claude Haiku 5.5");
  assert.equal(modelName('{"model":"claude-sonnet-6-20270101"}'), "Claude Sonnet 6");
  assert.equal(modelName(""), "Claude");
});

test("the pull request says why an existing test changed, and how to run the checks", () => {
  const text = pullRequestText({ key: "BLOG-1", modules: ["ui"], checks: ["Build passes."],
    proof: [{ class: "a.B", method: "c" }], fix: { change: "Changes", effect: "Works", watchOut: [],
      changedTests: [{ path: "x/src/test/java/OldIT.java", why: "It expected the bug" }],
      functionalTests: [{ module: "it", select: "AllIT$X" }] } });
  assert.match(text, /## Clarifications\n\n\* `OldIT\.java` changed: It expected the bug/);
  assert.match(text, /-pl ui -am\nmvn .*-pl it -am '-Dit\.test=AllIT\$X'/);
});
