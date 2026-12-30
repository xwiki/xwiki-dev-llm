import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  headOf, isAgreed, openBranch, pickCommits, problemWithFollow, revertTexts, sameFiles, titleOf,
  withTestsRun,
} from "../../factory/lib/follow-up.mjs";
import { applyPatch } from "../../factory/lib/sandbox.mjs";

let root;
let work;
let clone;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const commit = (branch, files) => {
  git(work, "checkout", "--quiet", branch);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(work, file), text);
  git(work, "add", "--all");
  git(work, "commit", "--quiet", "-m", "Change");
  git(work, "push", "--quiet", "origin", branch);
  return git(work, "rev-parse", "HEAD");
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-follow-"));
  [work, clone] = [join(root, "work"), join(root, "clone")];
  git(root, "init", "--quiet", "--bare", "--initial-branch=master", "server.git");
  git(root, "clone", "--quiet", join(root, "server.git"), work);
  for (const [name, value] of [["user.name", "Op"], ["user.email", "op@example.org"], ["commit.gpgsign", "false"]]) {
    git(work, "config", name, value);
  }
  git(work, "checkout", "--quiet", "--orphan", "first");
  git(work, "commit", "--quiet", "--allow-empty", "-m", "Start");
  git(work, "branch", "master");
  commit("master", { "a.txt": "1\n2\n3\n4\n5\n", "v.txt": "2.0\n" });
  git(work, "push", "--quiet", "origin", "master:stable-1.x");
  git(work, "branch", "stable-1.x");
  git(root, "clone", "--quiet", join(root, "server.git"), clone);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a fix and its correction are picked on an older branch, in the folder of that branch", async () => {
  commit("stable-1.x", { "v.txt": "1.1\n" });
  const fix = commit("master", { "a.txt": "one\n2\n3\n4\n5\n" });
  commit("master", { "v.txt": "2.1\n" });
  const correction = commit("master", { "a.txt": "one\n2\n3\n4\nfive\n" });
  const folder = join(root, "stable");
  await openBranch({ clone, folder, branch: "stable-1.x" });
  const { patch, files, said } = await pickCommits({ checkout: folder, commits: [fix, correction] });
  assert.deepEqual([files, said, git(folder, "status", "--short")], [[], "", ""]);
  await applyPatch(folder, patch);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "one\n2\n3\n4\nfive\n");
  assert.equal(readFileSync(join(folder, "v.txt"), "utf8"), "1.1\n");
  // Prepared again after a stop, it starts from the branch as it is now.
  const tip = commit("stable-1.x", { "v.txt": "1.2\n" });
  await openBranch({ clone, folder, branch: "stable-1.x" });
  assert.deepEqual([git(folder, "rev-parse", "HEAD"), git(folder, "status", "--short")], [tip, ""]);
});

test("a conflict with the older branch is marked", async () => {
  commit("stable-1.x", { "a.txt": "uno\n2\n3\n4\n5\n" });
  const fix = commit("master", { "a.txt": "one\n2\n3\n4\n5\n" });
  const folder = join(root, "stable");
  await openBranch({ clone, folder, branch: "stable-1.x" });
  const { patch, files, said } = await pickCommits({ checkout: folder, commits: [fix] });
  assert.deepEqual(files, ["a.txt"]);
  assert.match(said, /CONFLICT/);
  assert.match(patch.toString(), /\+<<<<<<< /);
});

test("a fix is taken out with its correction, and what came after it stays", async () => {
  const fix = commit("master", { "a.txt": "one\n2\n3\n4\n5\n", "new.txt": "x\n" });
  const correction = commit("master", { "a.txt": "uno\n2\n3\n4\n5\n" });
  commit("master", { "v.txt": "2.1\n" });
  const folder = join(root, "master");
  await openBranch({ clone, folder, branch: "master" });
  const { patch, files } = await pickCommits({ checkout: folder, commits: [fix, correction], revert: true });
  assert.deepEqual(files, []);
  await applyPatch(folder, patch);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "1\n2\n3\n4\n5\n");
  assert.equal(git(folder, "ls-files"), "a.txt\nv.txt");
  assert.equal(readFileSync(join(folder, "v.txt"), "utf8"), "2.1\n");
});

test("git and the factory find from its texts what a commit is about", () => {
  const backport = { kind: "backport", branch: "stable-1.x", number: 1, start: "BLOG-1: ", commits: ["c1"] };
  const good = "BLOG-1: Bug\n\n(cherry picked from commit c1)\n";
  assert.equal(problemWithFollow({ commit: good }, backport), undefined);
  assert.match(problemWithFollow({ commit: "BLOG-1: Bug" }, backport), /cherry picked from commit c1/);
  assert.equal(titleOf(backport, good), "[stable-1.x] BLOG-1: Bug");
  assert.equal(headOf(backport, "BLOG-1"), "backport/stable-1.x/BLOG-1");
  assert.equal(headOf({ ...backport, number: 3, again: true }, "BLOG-1"), "backport/stable-1.x/BLOG-1-3");
  const revert = { ...backport, kind: "revert", branch: "master", number: 2 };
  const texts = revertTexts({ ...revert, first: "BLOG-1: Bug", undone: "https://github.com/x/y/pull/3" });
  assert.equal(problemWithFollow(texts, revert), undefined);
  assert.match(problemWithFollow({ commit: good }, revert), /must start with `Revert "BLOG-1: `/);
  assert.equal(titleOf(revert, texts.commit), 'Revert "BLOG-1: Bug"');
  assert.equal(headOf(revert, "BLOG-1"), "BLOG-1-revert-2");
});

test("the text of the pull request has what the functional tests gave after it was written", () => {
  const text = (...lines) => ["# Changes", "The functional test was not run on Windows. Now it is.", "# Executed Tests",
    ...lines, "# Expected merging strategy", "None"].join("\n\n");
  const checks = ["Build, quality checks and 3 unit tests pass.", "Functional test AllIT$NestedAIT passes (2 tests).",
    "Functional test AllIT$NestedBIT: 4 tests pass. These fail without the change too: c.",
    "Functional test AllIT$NestedCIT could not run here: no disk."];
  const ran = "Functional tests, on this branch:\n\n* `AllIT$NestedAIT` passes (2 tests).\n"
    + "* `AllIT$NestedBIT`: 4 tests pass. These fail without the change too: c.\n"
    + "* `AllIT$NestedCIT` could not run locally.";
  const build = "The build passes:\n\n```\n# Quality\nmvn install\n```";
  const corrected = withTestsRun(text(`${build}\n\nIt is fast. The functional tests were not run locally.`), checks);
  assert.equal(corrected, text(ran, build, "It is fast."));
  assert.equal(withTestsRun(corrected, checks), corrected);
  const apart = text(build, "The functional tests were not run (no browser, e.g. in CI).", "It is fast.");
  assert.equal(withTestsRun(apart, checks), corrected);
  assert.equal(withTestsRun(text("Functional tests were not run."), checks), text(ran));
  assert.equal(withTestsRun(apart, [checks[0]]), apart);
  assert.equal(withTestsRun("# Executed Tests\n\nNone", [checks[1]]),
    "# Executed Tests\n\nFunctional tests, on this branch:\n\n* `AllIT$NestedAIT` passes (2 tests).\n\nNone");
});

test("a backport goes out without asking only when the operator agreed to it and nothing is in doubt", () => {
  const text = (...branches) => ["# Expected merging strategy", "", "* Prefers squash: Yes", "* Backport on branches:",
    ...branches.map((one) => `  * ${one}`), "", "stable-9.x"].join("\n");
  const of = { kind: "backport", branch: "stable-1.x", commits: ["m1"], asMerged: true, answer: { watchOut: [] },
    checks: ["Build, quality checks and 3 unit tests pass.", "Functional test AIT passes (2 tests)."] };
  const agreed = (more, { said = [], branches = ["stable-1.x"] } = {}) =>
    isAgreed({ ...of, ...more }, { talk: { said }, text: text(...branches) });
  assert.equal(agreed({}), true);
  assert.equal(agreed({}, { branches: ["stable-2.x", "`stable-1.x`"], said: [{ by: "operator" }] }), true);
  assert.equal(isAgreed(of, { text: "* Backport on branches: stable-1.x\n" }), true);
  for (const branches of [["None"], ["stable-1.x.y"], ["Not on stable-1.x"], []]) {
    assert.equal(agreed({}, { branches }), false, branches.join());
  }
  assert.equal(agreed({ branch: "stable-9.x" }), false);
  assert.equal(agreed({}, { said: [{ by: "operator", merged: {} }] }), false);
  assert.equal(isAgreed(of, {}), false);
  for (const more of [{ kind: "correction" }, { asMerged: false }, { asMerged: undefined }, { again: true },
    { asked: ["Keep it"] }, { commits: ["m1", "m2"] }, { answer: { watchOut: ["Slower"] } }, { checks: [] },
    ...["Coverage not checked, as it is too low there without any change: a",
      "To look at, as it makes a check weaker: a", "Functional test AIT could not run here: b",
      "Functional test AIT: 2 tests pass. These fail without the change too: c.",
      "Functional test AIT passes on the second try only (2 tests)."].map((one) =>
      ({ checks: [...of.checks, one] }))]) {
    assert.equal(agreed(more), false, JSON.stringify(more));
  }
});

test("two lists of changes give the same files whatever their order", () => {
  const [a, b] = [{ path: "a", status: "M", id: "1", added: ["x"] }, { path: "b", status: "A", id: "2" }];
  assert.equal(sameFiles([a, b], [b, { ...a, added: [] }]), true);
  assert.equal(sameFiles([a, b], [a]), false);
  assert.equal(sameFiles([a], [{ ...a, id: "3" }]), false);
});
