import assert from "node:assert/strict";
import { test } from "node:test";
import { problemWithMistake, splitMistake } from "../../factory/lib/only-tests.mjs";
import { problemWithFix } from "../../factory/lib/verify.mjs";

const change = (path, more = {}) => ({ path, status: "M", id: path, added: ["b"], removed: ["a"], ...more });
const CODE = change("a/src/main/java/A.java");
const TEST = change("a/src/test/java/ATest.java", { status: "A" });

test("the mistake is told apart from the tests and their pom", () => {
  const { tests, mistake } = splitMistake([CODE, TEST, change("a/pom.xml")]);
  assert.deepEqual([tests.map(({ path }) => path), mistake], [[TEST.path, "a/pom.xml"], [CODE]]);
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
