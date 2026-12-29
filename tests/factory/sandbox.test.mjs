import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pipe, run } from "../../factory/lib/sbx.mjs";
import {
  CHECKOUT, applyPatch, createSandbox, sendCommits, sendPatch, takePatch,
} from "../../factory/lib/sandbox.mjs";

const URL = "https://github.com/xwiki-contrib/application-blog.git";
let root;
let project;

const git = (cwd, ...args) => execFileSync("git",
  ["-c", "user.name=a", "-c", "user.email=a@example.org", "-c", "commit.gpgsign=false", ...args], { cwd }).toString();

/** The home folder of the sandbox `name`. */
const homeOf = (name) => {
  const home = join(root, "homes", name);
  mkdirSync(home, { recursive: true });
  return home;
};

/** Runs the sandbox's scripts here, with `<root>/<name>` as the checkout: the scripts are what is tested. */
const local = (program, args, options) => program === "sbx"
  ? run("bash", args.slice(4).map((arg) => arg === CHECKOUT ? join(root, args[2]) : arg),
    { ...options, env: { HOME: homeOf(args[2]) } })
  : run(program, args, options);
const send = (from, [, , , name, ...script]) => pipe(from, ["env", `HOME=${homeOf(name)}`, ...script]);

before(async () => {
  root = mkdtempSync(join(tmpdir(), "factory-sandbox-"));
  project = join(root, "project");
  execFileSync("git", ["init", "--quiet", project]);
  writeFileSync(join(project, "pom.xml"), "<project/>\n");
  writeFileSync(join(project, ".gitignore"), "target\n");
  symlinkSync("pom.xml", join(project, "link"));
  git(project, "add", "--all");
  git(project, "commit", "--quiet", "-m", "Start");
  git(project, "checkout", "--quiet", "-b", "stable");
  git(project, "commit", "--quiet", "--allow-empty", "-m", "Release");
  git(project, "tag", "app-1.0");
  git(project, "checkout", "--quiet", "-");
  writeFileSync(join(project, ".env"), "SECRET");
});

after(() => rmSync(root, { recursive: true, force: true }));

test("commits go in without the untracked files", async () => {
  const head = await sendCommits("in", project, URL, local, send);
  assert.equal(git(join(root, "in"), "rev-parse", "HEAD").trim(), head);
  assert.equal(git(join(root, "in"), "remote", "get-url", "origin").trim(), URL);
  assert.equal(existsSync(join(root, "in", ".env")), false);
  // A release made from another branch comes too.
  assert.equal(git(join(root, "in"), "show", "--no-patch", "--format=%s", "app-1.0").trim(), "Release");
});

test("only what the template lacks is sent, with the same result", async () => {
  const sent = [];
  const watched = (program, args, options) => {
    if (args.includes("bundle")) sent.push(args.at(-1));
    return local(program, args, options);
  };
  const titles = (name) => git(join(root, name), "log", "--format=%s", "--tags", "HEAD").trim().split("\n").sort();
  const never = async () => assert.fail("the history is there");
  try {
    execFileSync("git", ["clone", "--quiet", "--bare", project, join(homeOf("same"), "history")]);
    execFileSync("git", ["clone", "--quiet", "--bare", project, join(homeOf("later"), "history")]);
    // The template is as recent as the checkout: git would refuse to bundle nothing.
    await sendCommits("same", project, URL, watched, never);
    assert.deepEqual([titles("same"), sent], [["Release", "Start"], []]);
    git(project, "commit", "--quiet", "--allow-empty", "-m", "Later");
    git(project, "tag", "app-2.0");
    const head = await sendCommits("later", project, URL, watched, never);
    assert.equal(git(join(root, "later"), "rev-parse", "HEAD", "app-2.0").trim(), `${head}\n${head}`);
    assert.deepEqual([titles("later"), sent], [["Later", "Release", "Start"], ["--stdin"]]);
    assert.equal(git(join(root, "later"), "remote", "get-url", "origin").trim(), URL);
  } finally {
    git(project, "tag", "-d", "app-2.0");
    git(project, "reset", "--quiet", "--hard", "HEAD~1");
  }
});

test("the patch holds committed, uncommitted, new and binary files, and applies elsewhere", async () => {
  const base = await sendCommits("work", project, URL, local, send);
  await sendCommits("checks", project, URL, local, send);
  const work = join(root, "work");
  assert.equal((await takePatch("work", base, project, local)).patch.length, 0);
  writeFileSync(join(work, "pom.xml"), "<project>1</project>\n");
  git(work, "commit", "--quiet", "--all", "-m", "Work in progress");
  const binary = Buffer.from([0, 255, 13, 10, 0]);
  writeFileSync(join(work, "new.bin"), binary);
  writeFileSync(join(work, "target"), "ignored");
  writeFileSync(join(work, "é.txt"), "a\n");
  const { patch, changes } = await takePatch("work", base, project, local);
  assert.deepEqual(changes.map(({ id, ...change }) => change), [
    { status: "A", path: "new.bin", added: [], removed: [] },
    { status: "M", path: "pom.xml", added: ["<project>1</project>"], removed: ["<project/>"] },
    { status: "A", path: "é.txt", added: ["a"], removed: [] },
  ]);
  // The page finds the file by its name.
  assert.match(patch.toString(), /^diff --git a\/é\.txt b\/é\.txt$/m);
  assert.equal(changes[1].id, git(work, "rev-parse", "HEAD:pom.xml").trim());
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
  const base = await sendCommits("links", project, URL, local, send);
  const links = join(root, "links");
  symlinkSync("/etc/passwd", join(links, "added"));
  await assert.rejects(takePatch("links", base, project, local), /symbolic link/);
  rmSync(join(links, "added"));
  rmSync(join(links, "link"));
  symlinkSync("/etc/passwd", join(links, "link"));
  await assert.rejects(takePatch("links", base, project, local), /symbolic link/);
});

test("every way git accepts to write a link in a patch is refused, and nothing is written", async () => {
  const id = git(project, "rev-parse", "HEAD:link").trim();
  const added = (mode) => `diff --git a/l b/l\n${mode}\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+/etc/passwd\n`;
  const hunk = "@@ -1 +1 @@\n-pom.xml\n\\ No newline at end of file\n+/etc/passwd\n\\ No newline at end of file\n";
  const changed = `--- a/link\n+++ b/link\n${hunk}`;
  const patches = {
    plain: added("new file mode 120000"),
    "trailing space": added("new file mode 120000 "),
    "leading zero": added("new file mode 0120000"),
    "two spaces": added("new file mode  120000"),
    submodule: "diff --git a/s b/s\nnew file mode 160000\n--- /dev/null\n+++ b/s\n@@ -0,0 +1 @@\n"
      + `+Subproject commit ${"1".repeat(40)}\n`,
    "changed, no index line": `diff --git a/link b/link\n${changed}`,
    "changed, trailing space": `diff --git a/link b/link\nindex ${id}..${"1".repeat(40)} 120000 \n${changed}`,
    copy: `diff --git a/link b/m\ncopy from link\ncopy to m\n--- a/link\n+++ b/m\n${hunk}`,
    rename: "diff --git a/link b/m\nsimilarity index 100%\nrename from link\nrename to m\n",
  };
  for (const [label, patch] of Object.entries(patches)) {
    await assert.rejects(applyPatch(project, Buffer.from(patch)), /symbolic link|submodule/, label);
    assert.equal(git(project, "status", "--porcelain"), "?? .env\n", label);
  }
});

test("a patch cannot write in .git or outside the checkout", async () => {
  for (const path of [".git/hooks/post-checkout", ".GIT/hooks/post-checkout", "../outside.txt", "link/x"]) {
    const patch = Buffer.from(`diff --git a/${path} b/${path}\nnew file mode 100755\n--- /dev/null\n+++ b/${path}\n`
      + "@@ -0,0 +1 @@\n+x\n");
    await assert.rejects(applyPatch(project, patch), /git apply failed/, path);
    assert.equal(git(project, "status", "--porcelain"), "?? .env\n", path);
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
