import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRed, problemWithFiles } from "../../factory/lib/reproduce.mjs";
import { newTitles, titleMatches } from "../../factory/lib/scripts.mjs";
import { addedTests, checkNewTests, olderClasses, verify } from "../../factory/lib/verify.mjs";

const MODULE = "core/web";
const FOLDER = `${MODULE}/src/main/node`;
const FILE = `${FOLDER}/src/__tests__/load.test.ts`;
const own = { module: MODULE, class: FILE, method: "load > gives the module" };
const other = { ...own, method: "load > keeps the order" };
const WRONG = '<failure message="expected 1 to be 2" type="AssertionError">\n</failure>';
const THROWN = '<failure message="x is not a function" type="TypeError">\n</failure>';
const one = (method, body = "", name = "src/__tests__/load.test.ts") =>
  `<testcase classname="${name}" name="${method.replaceAll(">", "&gt;")}" time="0.1">${body}</testcase>`;

/** A sandbox where Maven builds with `code`, and each run of Vitest writes the next of `runs`. */
function sandbox({ runs, code = 0 }) {
  const seen = { builds: [], files: [] };
  const left = [...runs];
  const runner = async (program, args) => {
    const [script, rest] = [args[5], args.slice(8)];
    const reply = (stdout, exit = 0) => ({ code: exit, stderr: "", stdout: Buffer.from(stdout) });
    if (script.includes("mvn clean")) {
      seen.builds.push(rest);
      return reply(code === 0 ? "BUILD SUCCESS" : "[ERROR] src/a.ts: error TS1: no", code);
    }
    if (script.includes("vitest run")) {
      seen.files.push(rest[0]);
      return reply(left[0] ? "JUNIT report written to /home/agent/one.xml\n" : "Error: no such config\n", 1);
    }
    return reply(script.startsWith("cat --") ? left.shift() : "");
  };
  return { seen, runner };
}

test("a JavaScript test proves a bug when it fails twice on an assertion", async () => {
  const play = async (runs, { tests = [own], code, ...more } = {}) => {
    const { seen, runner } = sandbox({ runs, code });
    return { seen, ...await checkRed("box", tests, { alone: true, packages: ["core/node"], ...more }, runner) };
  };
  const red = one(own.method, WRONG);
  const good = await play([red, red]);
  assert.deepEqual(good.failures, [{ test: `${FILE}#${own.method}`, message: "expected 1 to be 2" }]);
  assert.deepEqual(good.seen.builds, [["-pl", `core/node,${MODULE}`]]);
  assert.deepEqual(good.seen.files, [FILE, FILE]);
  assert.match((await play([red, one(own.method)])).problem, /^On a second run: .*it passed/);
  assert.match((await play([one(own.method, THROWN)])).problem, /stops on an error.*x is not a function/);
  assert.match((await play([undefined])).problem, /did not run\.\n[^]*no such config/);
  assert.match((await play([red], { code: 1 })).problem, /error TS1/);
  // Another file of the package whose path has the same end is not this one.
  assert.match((await play([one(own.method, WRONG, "other/load.test.ts")])).problem, /did not run/);
  const both = red + one(other.method, WRONG);
  assert.match((await play([both])).problem, /Other tests fail too: .*keeps the order/);
  // A test that the fix added since is judged elsewhere.
  const others = [{ class: FILE, method: "keeps the order" }];
  assert.equal((await play([both, both], { others })).failures.length, 1);
});

test("the JavaScript test of the bug must run and pass with the fix", async () => {
  const play = async (run) => {
    const { runner } = sandbox({ runs: [run] });
    return verify("box", { modules: [MODULE], alone: true, proofTests: [own], functionalTests: [], say: () => {},
      scripts: { built: [], packages: [], only: true } }, runner);
  };
  assert.match((await play(one(own.method))).checks[0], /JavaScript tests pass, the new ones included/);
  assert.match((await play(one(own.method, WRONG))).problem, /does not pass with the change: .*expected 1 to be 2/);
  assert.match((await play(one(own.method, "<skipped/>"))).problem, /is skipped/);
  assert.match((await play(one(other.method))).problem, /did not run/);
});

test("the other JavaScript tests of a fix must fail without it", async () => {
  const change = { path: FILE, status: "M", removed: [],
    added: ['  it("keeps the order", async () => {', '  it("gives the module", () => {'] };
  const tests = addedTests([change], [own]);
  assert.deepEqual(tests, [{ class: FILE, method: "keeps the order" }]);
  assert.deepEqual(olderClasses([change]), [{ class: FILE }]);
  const play = (body, guards = []) => checkNewTests("box", { tests, modules: [MODULE], guards, alone: true },
    sandbox({ runs: [one(own.method) + one(other.method, body)] }).runner);
  assert.match((await play(WRONG)).check, /fail too, as they must \(1\)/);
  assert.match((await play("")).problem, /pass without the fix.*keeps the order/);
  for (const name of ["load > keeps the order", "keeps the order", `${FILE}#load > keeps the order`]) {
    assert.match((await play("", [{ test: name, why: "It worked" }])).check, /keep what already works/, name);
  }
  assert.match((await play("", [{ test: `${FILE}#never keeps the order`, why: "It worked" }])).problem, /pass without/);
});

test("the titles that a change adds are found, and match what Vitest prints", () => {
  const titles = (...added) => newTitles({ added, removed: ['  it("old", () => {'] });
  assert.deepEqual(titles('  it("old", async () => {', "  test('it\\'s new', () => {",
    "  it.concurrent(`a (b)`, () => {", "  it(", '    "on its own line",', '  it.each([[1, 2]])("adds %s", (a) => {',
    "  ])(", '    "after a table", () => {',
    '  expect(edit("no")).toBe("title");', '  view.it("no");'),
  ["it's new", "a (b)", "on its own line", "adds %s", "after a table"]);
  assert.ok(titleMatches("adds %s", "math > adds 1"));
  assert.ok(titleMatches("a (b)", "a (b)"));
  assert.ok(!titleMatches("a (b)", "x > a b"));
  assert.ok(!titleMatches("order", "keeps the order"));
});

test("a JavaScript test is named by its file and its titles", () => {
  const files = [{ path: FILE, status: "A", added: [], removed: [] }];
  const check = (more) => problemWithFiles({ tests: [{ ...own, ...more }] }, files);
  assert.equal(check(), undefined);
  assert.match(check({ class: `${FOLDER}/src/other.test.ts` }), /did not change the file/);
  assert.match(check({ method: "a\nb" }), /Not the titles/);
});
