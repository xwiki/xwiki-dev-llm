import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeMistake, problemWithMistake, splitMistake } from "../../factory/lib/only-tests.mjs";
import { problemWithFix } from "../../factory/lib/verify.mjs";

const change = (path, more = {}) => ({ path, status: "M", id: path, added: ["b"], removed: ["a"], ...more });
const CODE = change("a/src/main/java/A.java");
const TEST = change("a/src/test/java/ATest.java", { status: "A" });

test("the mistake is told apart from the tests and their pom", () => {
  const page = change("a/a-test/a-test-pageobjects/src/main/java/P.java");
  const { tests, mistake } = splitMistake([CODE, TEST, change("a/pom.xml"), page]);
  assert.deepEqual([tests.map(({ path }) => path), mistake], [[TEST.path, "a/pom.xml", page.path], [CODE]]);
});

test("the mistake that the Triage describes becomes a patch, when its text is there once", async (t) => {
  const checkout = mkdtempSync(join(tmpdir(), "factory-mistake-"));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: checkout }).toString();
  const path = "a/src/main/java/A.java";
  mkdirSync(join(checkout, "a/src/main/java"), { recursive: true });
  writeFileSync(join(checkout, path), "int a = 1;\nint b = 1;\n");
  git("init", "--quiet");
  git("add", "--all");
  git("-c", "user.name=O", "-c", "user.email=o@example.org", "-c", "commit.gpgsign=false", "commit", "--quiet",
    "-m", "A");
  const patch = await makeMistake(checkout, { path, from: "int b = 1;", to: "int b = $&2;" });
  assert.match(patch.toString(), /^-int b = 1;\n\+int b = \$&2;$/m);
  // The checkout itself does not change.
  assert.equal(git("status", "--short"), "");
  for (const more of [{ from: "= 1;" }, { from: "" }, { from: "int c" }, { to: "int b = 1;" }, { path: "../a" },
    { path: "no.java" }]) {
    assert.equal(await makeMistake(checkout, { path, from: "int b = 1;", to: "x", ...more }).catch(() => undefined),
      undefined);
  }
});

test("a mistake is a few lines of existing code", () => {
  assert.equal(problemWithMistake([CODE]), undefined);
  assert.match(problemWithMistake([]), /Leave the deliberate mistake/);
  assert.match(problemWithMistake([{ ...CODE, status: "D" }]), /existing file/);
  assert.match(problemWithMistake([change("README.md")]), /existing file under/);
  assert.match(problemWithMistake([{ ...CODE, added: Array(16).fill("x") }]), /16 lines/);
});

test("nothing but tests changes for an issue that only asks for tests", () => {
  const given = { proof: [], answer: { functionalTests: [], changedTests: [] }, testsOnly: true };
  assert.equal(problemWithFix({ ...given, changes: [TEST] }), undefined);
  assert.match(problemWithFix({ ...given, changes: [TEST, CODE] }), /undo what you changed in a\/src\/main/);
});
