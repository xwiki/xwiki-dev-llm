import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { run } from "../../factory/lib/sbx.mjs";
import {
  CHECKOUT, applyPatch, createSandbox, sendCommits, sendPatch, takePatch,
} from "../../factory/lib/sandbox.mjs";

const URL = "https://github.com/xwiki-contrib/application-blog.git";
let root;
let project;

const git = (cwd, ...args) => execFileSync("git",
  ["-c", "user.name=a", "-c", "user.email=a@example.org", "-c", "commit.gpgsign=false", ...args], { cwd }).toString();

/** Runs the sandbox's scripts here, with `<root>/<name>` as the checkout: the scripts are what is tested. */
const local = (program, args, options) => program === "sbx"
  ? run("bash", args.slice(4).map((arg) => arg === CHECKOUT ? join(root, args[2]) : arg), options)
  : run(program, args, options);

before(async () => {
  root = mkdtempSync(join(tmpdir(), "factory-sandbox-"));
  project = join(root, "project");
  execFileSync("git", ["init", "--quiet", project]);
  writeFileSync(join(project, "pom.xml"), "<project/>\n");
  writeFileSync(join(project, ".gitignore"), "target\n");
  symlinkSync("pom.xml", join(project, "link"));
  git(project, "add", "--all");
  git(project, "commit", "--quiet", "-m", "Start");
  writeFileSync(join(project, ".env"), "SECRET");
});

after(() => rmSync(root, { recursive: true, force: true }));

test("commits go in without the untracked files", async () => {
  const head = await sendCommits("in", project, URL, local);
  assert.equal(git(join(root, "in"), "rev-parse", "HEAD").trim(), head);
  assert.equal(git(join(root, "in"), "remote", "get-url", "origin").trim(), URL);
  assert.equal(existsSync(join(root, "in", ".env")), false);
});

test("the patch holds committed, uncommitted, new and binary files, and applies elsewhere", async () => {
  const base = await sendCommits("work", project, URL, local);
  await sendCommits("checks", project, URL, local);
  const work = join(root, "work");
  assert.equal((await takePatch("work", base, local)).length, 0);
  writeFileSync(join(work, "pom.xml"), "<project>1</project>\n");
  git(work, "commit", "--quiet", "--all", "-m", "Work in progress");
  const binary = Buffer.from([0, 255, 13, 10, 0]);
  writeFileSync(join(work, "new.bin"), binary);
  writeFileSync(join(work, "target"), "ignored");
  const patch = await takePatch("work", base, local);
  await sendPatch("checks", patch, local);
  await applyPatch(project, patch);
  for (const checkout of [join(root, "checks"), project]) {
    assert.equal(readFileSync(join(checkout, "pom.xml"), "utf8"), "<project>1</project>\n");
    assert.deepEqual(readFileSync(join(checkout, "new.bin")), binary);
    assert.equal(existsSync(join(checkout, "target")), false);
  }
  git(project, "reset", "--quiet", "--hard");
});

test("a patch with a new or changed symbolic link is refused", async () => {
  const base = await sendCommits("links", project, URL, local);
  const links = join(root, "links");
  symlinkSync("/etc/passwd", join(links, "added"));
  await assert.rejects(takePatch("links", base, local), /symbolic link/);
  rmSync(join(links, "added"));
  rmSync(join(links, "link"));
  symlinkSync("/etc/passwd", join(links, "link"));
  await assert.rejects(takePatch("links", base, local), /symbolic link/);
});

test("a patch cannot write in .git or outside the checkout", async () => {
  for (const path of [".git/hooks/post-checkout", "../outside.txt"]) {
    const patch = Buffer.from(`diff --git a/${path} b/${path}\nnew file mode 100755\n--- /dev/null\n+++ b/${path}\n`
      + "@@ -0,0 +1 @@\n+x\n");
    await assert.rejects(applyPatch(project, patch), /invalid path/);
  }
});

test("a sandbox that cannot be locked completely is removed", async () => {
  const calls = [];
  const runner = async (program, args) => {
    calls.push(args.slice(1).join(" "));
    const failed = args.includes("allow");
    return { code: failed ? 1 : 0, stdout: Buffer.from(args.includes("ls") ? "[]" : ""), stderr: "refused" };
  };
  await assert.rejects(createSandbox("box", {}, runner), /policy allow network failed/);
  assert.equal(calls.at(-1), "rm --force box");
});

test("an existing sandbox is neither reused nor removed", async () => {
  const calls = [];
  const runner = async (program, args) => {
    calls.push(args[1]);
    return { code: 0, stdout: Buffer.from('[{"name":"box"}]'), stderr: "" };
  };
  await assert.rejects(createSandbox("box", {}, runner), /already exists/);
  assert.deepEqual(calls, ["ls"]);
});
