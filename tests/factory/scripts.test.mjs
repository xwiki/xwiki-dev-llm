import assert from "node:assert/strict";
import { test } from "node:test";
import { filedFailures, isNamed, scriptFailures } from "../../factory/lib/scripts.mjs";

/** What a build that goes on prints for a failed task of `module`. */
const task = (module, text) => `[INFO] --- frontend:2.0.2:pnpm (default-pnpm-2) @ ${module} ---\n${text}`
  + "[ERROR] There are test failures.\nFailed to run task: 'pnpm' failed.\n    at a.B.c(B.java:1)\n";
const OLD = "[ERROR]  FAIL  src/a.test.ts > A > old\n[ERROR] AssertionError: expected 1 to be 2\n";
const wrote = (...folders) => folders.map((folder) =>
  `[INFO] JUNIT report written to /home/agent/src/project/${folder}/target/unit-tests.xml\n`).join("");
const nx = (...tasks) => `[ERROR] Failed tasks:\n[ERROR] \n${tasks.map((one) => `[ERROR] - ${one}\n`).join("")}`;
const filed = (folder, ...names) => [`/home/agent/src/project/${folder}/target/unit-tests.xml`,
  names.map((name) => ({ class: name, method: "works", state: "failed", message: "Error: x" }))];

const named = (output) => scriptFailures(output).map(({ name }) => name).filter(isNamed);
const unclear = (output) => scriptFailures(output).filter(({ name }) => !isNamed(name)).length;

test("a failed JavaScript test has the name of its module, and what is wrong with it", () => {
  const output = task("web", OLD) + task("notifications", OLD);
  assert.deepEqual(named(output), ["web: src/a.test.ts > A > old", "notifications: src/a.test.ts > A > old"]);
  assert.equal(unclear(output), 0);
  assert.equal(scriptFailures(output)[0].text,
    "AssertionError: expected 1 to be 2");
  assert.deepEqual(scriptFailures("[INFO] --- frontend:2.0.2:pnpm (a) @ web ---\n[INFO]  ✓ a FAIL  message\n"), []);
});

test("a test of Playwright keeps its name when its line moves", () => {
  const at = (line) => named(task("web",
    `[ERROR]   [chromium] › tests/a.spec.ts:${line}:3 › opens ─────\n`));
  assert.deepEqual(at(10), ["web: tests/a.spec.ts › opens"]);
  assert.deepEqual(at(12), at(10));
});

test("the packages of Nx are told apart by their folders", () => {
  const output = task("node", wrote("node/src/main/node/a", "node/src/main/node/b")
    + nx("@xwiki/a:test", "@xwiki/b:test"))
    + filedFailures([filed("node/src/main/node/a", "src/x.test.ts"), filed("node/src/main/node/b", "src/x.test.ts")]);
  assert.deepEqual(named(output),
    ["node/src/main/node/a: src/x.test.ts > works", "node/src/main/node/b: src/x.test.ts > works"]);
  assert.equal(unclear(output), 0);
  // A module of one package can write its results in a file too.
  const alone = task("web", wrote("web/src/main/node"))
    + filedFailures([filed("web/src/main/node", "src/x.test.ts")]);
  assert.deepEqual([named(alone), unclear(alone)], [["web/src/main/node: src/x.test.ts > works"], 0]);
});

test("what fails without the name of a test can never be taken for an older failure", () => {
  const one = filedFailures([filed("a", "src/x.test.ts")]);
  for (const [what, output] of Object.entries({
    "no test is named": task("web", "[ERROR] Cannot find module './setup'\n"),
    "an error beside a failed test":
      task("web", `${OLD}[ERROR] ⎯⎯ Unhandled Errors ⎯⎯\n[ERROR] TypeError: x\n`),
    "a package that stopped before its tests": task("node", wrote("a") + nx("@xwiki/a:test", "@xwiki/b:test")) + one,
    "a module that only has the failures of another": task("web", wrote("b")) + task("node", wrote("a")) + one,
    "a package that does not build": task("node", wrote("a") + nx("@xwiki/a:test", "@xwiki/b:build")) + one,
    "an error that Vitest gives to no test": task("node", wrote("a") + nx("@xwiki/a:test"))
      + filedFailures([filed("a", "src/x.test.ts", "vitest unhandled errors")]),
  })) assert.equal(unclear(output), 1, what);
});
