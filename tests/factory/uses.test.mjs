import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checksOfUses, notRunOf, passedUses, problemWithUses, settleOwn, testsOfUses, usesOf,
} from "../../factory/lib/uses.mjs";
import { checkUses, redWithout } from "../../factory/lib/verify.mjs";

const at = (name) => ({ module: `${name}-test`, select: `AllIT$Nested${name}IT` });
const NO_TEST = { module: "", select: "" };
const use = (who, test_, how = "read") => ({ who, test: test_, how, why: `${who} calls it.` });
/** A run whose reviewer named `uses`, whose fix ran the tests `own`, and where the factory ran the `tests`. */
const dataOf = (uses, { own = [], notRun = [], tests } = {}) => ({ reviewer: { uses }, stages: {
  fix: { result: { answer: { functionalTests: own }, checked: { notRun } } },
  ...tests && { uses: { result: { tests } } } } });

test("the tests of what else uses a change run once each, but for those that ran with it", () => {
  const data = dataOf([use("A", at("A")), use("B", NO_TEST), use("C", at("C")), use("again", at("A")),
    use("D", at("D"))], { own: [at("C")] });
  assert.deepEqual(testsOfUses(data, 9), [at("A"), at("D")]);
  assert.deepEqual(testsOfUses(data, 1), [at("A")]);
  // The review of an older version of the factory did not say it.
  assert.deepEqual([testsOfUses({ stages: data.stages }, 9), usesOf({ stages: data.stages })], [[], []]);
});

test("a test of the fix that could not run is tried again, and counts as its own once it says something", () => {
  const ran = (state) => ({ ...at("C"), state, text: `Functional test ${at("C").select} says ${state}.` });
  const retried = (state, said = " could not run here: x.") => {
    const data = dataOf([use("A", at("A"))], { own: [at("B"), at("C")], notRun: [at("C").select],
      tests: [ran(state), { ...at("A"), state: "passed", text: "A" }] });
    data.stages.fix.result.checked.checks = ["Build passes.",
      `Functional test ${at("C").select}${said}`];
    settleOwn(data);
    return data;
  };
  assert.deepEqual(testsOfUses(dataOf([use("A", at("A"))], { own: [at("B"), at("C")], notRun: [at("C").select] }), 1),
    [at("C"), at("A")]);
  for (const state of ["passed", "before"]) {
    const { stages } = retried(state);
    assert.deepEqual(stages.fix.result.checked, { notRun: [], checks: ["Build passes.", ran(state).text],
      ...state === "before" && { red: [at("C").select] } });
    assert.deepEqual(stages.uses.result.tests.map(({ select }) => select), [at("A").select]);
  }
  const { stages: { fix } } = retried("passed", ": these fail, and it could not start without the change either: a.");
  assert.deepEqual(fix.result.checked.checks, ["Build passes.", ran("passed").text]);
  for (const state of ["broken", "notRun"]) {
    const { stages } = retried(state);
    assert.deepEqual([stages.fix.result.checked, stages.uses.result.tests.length],
      [{ notRun: [at("C").select], checks: ["Build passes."] }, 2]);
  }
});

test("the operator sees what breaks, then what was not checked, then what is right", () => {
  const text = (name) => `About ${name}`;
  const data = dataOf([use("read", NO_TEST), use("passes", at("A")), use("ran with the fix", at("B")),
    use("left out", at("C"), "notChecked"), use("broken", at("D")), use("could not run", at("E")),
    use("not with the fix either", at("F"))], { own: [at("B"), at("F")], notRun: [at("F").select], tests: [
    { ...at("A"), state: "passed", text: text("A") }, { ...at("D"), state: "broken", text: text("D") },
    { ...at("E"), state: "notRun", text: text("E") }] });
  const uses = usesOf(data);
  assert.deepEqual(uses.map(({ who, tone, test: name }) => [who, tone, name]), [["broken", "wrong", at("D").select],
    ["left out", "unknown", undefined], ["could not run", "unknown", at("E").select], ["read", "right", undefined],
    ["passes", "right", at("A").select], ["ran with the fix", "right", at("B").select],
    ["not with the fix either", "right", undefined]]);
  assert.equal(uses[0].why, "broken calls it.\n\nAbout D");
  assert.deepEqual([passedUses(data), checksOfUses(data).length], [[at("A")], 3]);
});

test("a test of the fix is never said to pass when it fails, nor to be unable to run when the fix breaks it", () => {
  const data = dataOf([use("A", at("A"))], { own: [at("A"), at("C")], notRun: [at("C").select],
    tests: [{ ...at("C"), state: "broken", text: "It fails." }] });
  data.stages.fix.result.checked.red = [at("A").select];
  assert.deepEqual(usesOf(data).map(({ who, tone, how }) => [who, tone, how]), [
    ["What a test of the fix does", "wrong", "Broken by the fix"],
    ["A", "right", "Its functional test fails in the same way without the fix"]]);
  assert.deepEqual(notRunOf(data), []);
  data.stages.uses.result.tests[0].state = "notRun";
  assert.deepEqual([notRunOf(data), usesOf(data).length], [[at("C").select], 1]);
});

test("a test that cannot run is refused before anything is built", async () => {
  const exist = async (tests) => tests.some(({ select }) => select.includes("Gone"))
    ? "There is no such test." : undefined;
  assert.equal(await problemWithUses([use("A", at("A")), use("B", NO_TEST)], exist), undefined);
  assert.equal(await problemWithUses(undefined, exist), undefined);
  assert.match(await problemWithUses([use("A", at("Gone"))], exist), /^In `uses`: There is no such test\. Leave /);
  assert.match(await problemWithUses([use("A", { module: "", select: "AllIT" })], exist), /Not a module's folder: \./);
});

test("the change is built once, then each test says whether it passes, fails or cannot run", async () => {
  const builds = [];
  const green = '<testcase name="t" classname="a.IT"/>';
  const red = '<testcase name="t" classname="a.IT"><failure message="m" type="t"></failure></testcase>';
  const reports = { A: [green], B: [red, red], C: [""], D: [red, green] };
  let last;
  const runner = async (program, args) => {
    if (/dependency:get|_remote\.repositories|jobs\/status/.test(args[5])) {
      return { code: 0, stdout: Buffer.from(""), stderr: "" };
    }
    const isBuild = args[5].includes("mvn");
    if (isBuild) {
      builds.push(args.slice(7).join(" "));
      last = /Nested(\w)IT/.exec(args.join(" "))?.[1];
      return { code: 0, stdout: Buffer.from(last === "C" ? "No tests were executed!" : "log"), stderr: "" };
    }
    return { code: 0, stdout: Buffer.from(last ? reports[last].shift() : ""), stderr: "" };
  };
  const run = (alone) => checkUses("box", { modules: ["core"], testModules: ["objects"], packages: [], alone,
    tests: ["A", "B", "C", "D"].map(at), say: () => {} }, runner);
  const { tests, log } = await run(true);
  assert.match(log, /DskipTests[^]*NestedAIT/);
  assert.match(builds[0], /-Plegacy,docker,integration-tests -pl core,objects .*-DskipTests .*checkstyle\.skip=true/);
  assert.deepEqual(tests.map(({ state }) => state), ["passed", "red", "notRun", "passed"]);
  assert.match(tests[0].text, /^Functional test AllIT\$NestedAIT passes \(1 tests\)\.$/);
  assert.match(tests[1].problem, /twice\. Tests fail:\na\.IT#t/);
  assert.match(tests[3].text, /on the second try only/);
  // The one that is red runs twice.
  assert.equal(builds.length, 1 + 6);
});

test("what the change touches is built without it before the tests that are red with it", async () => {
  const builds = [];
  let code = 0;
  const runner = async (program, args) => {
    if (args[5].includes("mvn")) {
      builds.push(args.slice(7).join(" "));
      return { code: builds.at(-1).includes("-DskipTests") ? code : 0, stdout: Buffer.from("log"), stderr: "" };
    }
    return { code: 0, stdout: Buffer.from(""), stderr: "" };
  };
  const run = (modules) => redWithout("box", { red: [at("A")], alone: true, modules, say: () => {} }, runner);
  const { log } = await run(["core"]);
  assert.match(builds[0], /-pl core .*-DskipTests/);
  assert.match(builds[1], /NestedAIT/);
  assert.match(log, /DskipTests[^]*NestedAIT/);
  // What does not build is left as it is published.
  code = 1;
  assert.equal((await run(["core"])).without.length, 1);
  assert.equal(builds.length, 4);
  await run([]);
  assert.equal(builds.length, 5);
});
