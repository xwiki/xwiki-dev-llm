// Whether a change does what it must: its test fails without it, the other new ones too, and all the checks pass with
// it, in the modules that it touches and in those that use them. Each question gets a clean sandbox, which no session
// used.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { neededImages } from "./images.mjs";
import { named } from "./maven.mjs";
import {
  inBrowser, isLarge, modulesOf, readModules, runningWith, testModulesOf, withBrowserTests,
} from "./modules.mjs";
import { MISTAKE, caughtBy, onlyTests, problemWithMistake, splitMistake } from "./only-tests.mjs";
import { problemWithFiles } from "./reproduce.mjs";
import { imagesFor } from "./sandbox.mjs";
import { inScript } from "./script-tests.mjs";
import {
  WORKSPACE, addedTests, judgeDependents, judgeFunctional, knownCheck, newFunctionalTests, releasedContent, testFiles,
  testOf,
} from "./verify.mjs";

/** How many of the modules that use the changed ones are built too. */
const MOST_DEPENDENTS = 15;

/**
 * Runs `action` with a sandbox that has the patch and that no session has used. Keeps its `log`. `unfixed` is for what
 * must fail there: when the issue only asks for tests, the sandbox then has the deliberate mistake too.
 */
async function inCleanSandbox({ record, folder, url, patch, logName, unfixed = false }, action, outside) {
  const name = `factory-${record.data.key.toLowerCase()}-check`;
  await outside.prepare(name, { folder, url, plugin: false });
  try {
    if (patch) await outside.sendPatch(name, patch);
    if (unfixed && onlyTests(record.data)) await outside.sendPatch(name, await readFile(record.path(MISTAKE)));
    const { log, ...verdict } = await action(name);
    await writeFile(record.path(logName), log);
    return verdict;
  } finally {
    await outside.removeSandbox(name);
  }
}

/** Puts in the sandbox `name` what the tests with a browser start from: Docker images, and what earlier ones missed. */
export const loadBrowser = async (name, config, outside) => {
  const images = new Set([...imagesFor(config.images), ...await outside.knownImages()]);
  await outside.sendImages(name, neededImages([...images], await outside.browsersIn(name)));
  await outside.giveDownloads(name);
};

/** The JavaScript packages to build before the `modules` of `tests`, when some are in JavaScript. */
const packagesOf = async ({ folder, tests, modules, alone }, outside) => alone && tests.some(inScript)
  ? (await outside.scriptModules(folder, [...new Set(modules)])).packages : [];

/**
 * Runs in a clean sandbox, without any change, the functional tests that are `red`: what fails, in the same order.
 * `modules` and `packages` are those of the change, which a large repository would not build for them.
 */
const redBefore = async ({ record, config, folder, url, logName, red, modules = [], packages, say }, outside) =>
  (await inCleanSandbox({ record, folder, url, logName }, async (clean) => {
    await loadBrowser(clean, config, outside);
    const alone = isLarge(config, record.data.repository);
    // A module that the change adds is not there without it.
    const there = alone ? modules.filter((module) => existsSync(join(folder, module, "pom.xml"))) : [];
    return outside.redWithout(clean, { red, alone, modules: there, packages, say });
  }, outside)).without;

/** Adds to what is known to fail without the change, which the next checks then leave out. */
const addKnownRed = ({ data }, tests) => {
  data.knownRed = [...new Set([...data.knownRed ?? [], ...tests])];
};

/**
 * What `runChecks` resolves to, given what is known to fail without the change. When a quality check of the
 * `testModules` of functional tests stops it, and says the same without the change, it runs again without this check.
 * That is not kept for the next time: the change can then break that check too.
 */
async function pastOlderChecks(
  runChecks, { record, folder, url, logName, testModules, alone, say }, outside) {
  let known = record.data.knownRed;
  // Another check can be behind the first.
  for (;;) {
    const { redCheck, ...result } = await runChecks(known);
    if (!redCheck || known?.includes(knownCheck(redCheck.check))
      || !testModules.every((module) => existsSync(join(folder, module, "pom.xml")))) return result;
    const { check, text } = redCheck;
    say(`the ${check} check of the functional tests is red, looking whether it is without the change…`);
    const { without } = await inCleanSandbox({ record, folder, url, logName: logName.replace(".log", `-${check}.log`) },
      (clean) => outside.checkWithout(clean, testModules, { alone, knownRed: known }), outside);
    if (without?.check !== check || without.text !== text) return result;
    known = [...known ?? [], knownCheck(check)];
  }
}

/**
 * Whether the unit tests `red` of these `modules` of a large repository all fail without the change too. They are then
 * known to. No list of such tests is made for all its modules, unlike for a small one.
 */
async function wereRed({ record, folder, url, logName, red, modules }, outside) {
  const there = [...new Set(modules)].filter((module) => existsSync(join(folder, module, "pom.xml")));
  if (red.length === 0 || there.length === 0) return false;
  const before = await inCleanSandbox({ record, folder, url, logName },
    (clean) => outside.buildDependents(clean, there), outside);
  const names = before.red.map(testOf);
  if (!red.every((one) => names.includes(one))) return false;
  addKnownRed(record, red);
  return true;
}

/**
 * What to build for a test to meet the deliberate mistake: the modules `changed` by it and, with a `browser`, the
 * `modules` and `packages` that XWiki needs to run it.
 */
async function mistakeModules({ record, folder, browser }, outside) {
  const patch = await readFile(record.path(MISTAKE), "utf8");
  const files = [...patch.matchAll(/^(?:--- a|\+\+\+ b)\/(.+)$/gm)].map(([, path]) => ({ path }));
  const changed = modulesOf(files, poms(folder, []), true);
  if (!browser) return { changed };
  const { packages } = await outside.scriptModules(folder, changed);
  return { changed, modules: runningWith(changed, await readModules(folder)), packages };
}

/**
 * Proves in a clean sandbox that the `tests` of the bug fail on the unfixed code, where the `patch` puts them. When
 * older tests of the same classes fail with them, they are run without the patch: they are its fault or are left out.
 * So is a quality check of their modules, for this proof alone: what the fix adds is still to be checked. Older tests
 * with a browser may fail with a deliberate mistake: a class is one scenario, which goes no further once it is broken.
 */
export async function proveRed(
  { term, record, config, folder, url, patch, changes, logName, unfixed, tests, ...more }, outside) {
  const alone = isLarge(config, record.data.repository);
  const testModules = testModulesOf(changes, poms(folder, changes));
  const mistake = unfixed && onlyTests(record.data) && alone
    ? await mistakeModules({ record, folder, browser: tests.some(inBrowser) }, outside) : undefined;
  const runChecks = (knownRed) => inCleanSandbox({ record, folder, url, patch, logName, unfixed },
    async (clean) => {
      if (tests.some(inBrowser)) await loadBrowser(clean, config, outside);
      const packages = await packagesOf({ folder, tests, alone, modules: tests.map(({ module }) => module) }, outside);
      return outside.checkRed(clean, tests, { ...more, packages, knownRed, mistake,
        testModules, alone, say: term.step });
    }, outside);
  const { older, ...result } = await pastOlderChecks(runChecks, { record, folder, url, logName, testModules, alone,
    say: (text) => term.step(`Proof of the bug: ${text}`) }, outside);
  const { unexpected } = result;
  if (unexpected && alone && !onlyTests(record.data) && !record.data.knownRed?.includes(unexpected[0])) {
    term.step("Proof of the bug: other unit tests are red, looking whether they are without the new one too…");
    if (await wereRed({ record, folder, url, red: unexpected, modules: tests.map(({ module }) => module),
      logName: logName.replace(".log", "-unit.log") }, outside)) {
      return proveRed({ term, record, config, folder, url, patch, changes, logName, unfixed, tests, ...more }, outside);
    }
  }
  if (!older) return result;
  if (unfixed && onlyTests(record.data)) {
    return { failures: result.failures, caughtToo: older.flatMap((one) => one.tests) };
  }
  term.step("Older tests of the class fail too, looking whether they do without the new one…");
  const without = await redBefore({ record, config, folder, url, red: older, say: term.step,
    logName: logName.replace(".log", "-older.log") }, outside);
  if (!older.every(({ tests: names }, i) => names.every((one) => without[i].map(testOf).includes(one)))) return result;
  addKnownRed(record, older.flatMap((one) => one.tests));
  return { failures: result.failures };
}

/** Whether there is this pom.xml in the checkout `folder` with the `changes` that a fix makes in it. */
export const poms = (folder, changes) => (pom) => existsSync(join(folder, pom))
  || changes.some(({ path }) => path === pom);

/**
 * Runs the checks of a change in a clean sandbox, and the tests of the modules that use what it changes. When some of
 * these fail, or functional tests that it did not add, or JavaScript tests, or a quality check of the modules of
 * functional tests, they run without the change too: only a difference is its fault.
 */
export async function verifyChange({ term, record, config, folder, url, patch, changes, logName, modules: changed,
  ...asked }, outside) {
  const alone = isLarge(config, record.data.repository);
  const scripts = alone ? await outside.scriptModules(folder, changed) : undefined;
  const modules = [...changed, ...scripts?.built ?? []];
  const testModules = testModulesOf(changes, poms(folder, changes));
  // Tests that change break no other module.
  const dependents = releasedContent(changes) === "[]" ? undefined
    : await outside.dependentsOf({ folder, modules, changes, most: MOST_DEPENDENTS });
  const loadImages = async (clean) => loadBrowser(clean, config, outside);
  const runOnce = (knownRed) => inCleanSandbox({ record, folder, url, patch, logName }, async (clean) => {
    if (asked.functionalTests.length > 0) await loadImages(clean);
    return outside.verify(clean, { modules, alone, dependents, testModules, scripts,
      newTests: newFunctionalTests(changes), knownRed, ...asked, say: term.step });
  }, outside);
  const runChecks = () => pastOlderChecks(runOnce, { record, folder, url, logName, testModules, alone,
    say: (text) => term.step(`Verify: ${text}`) }, outside);
  let { used, red = [], redScripts = [], redTests = [], ...result } = await runChecks();
  if (alone && redScripts.length > 0) {
    term.step("Verify: JavaScript tests are red, looking whether they are without the change too…");
    const { without } = await inCleanSandbox({ record, folder, url, logName: logName.replace(".log", "-scripts.log") },
      (clean) => outside.scriptsWithout(clean, modules, scripts), outside);
    if (redScripts.some((one) => !without.includes(one))) return result;
    addKnownRed(record, without);
    ({ used, red = [], redScripts = [], redTests = [], ...result } = await runChecks());
  }
  // The tests of this change cannot fail without it: nothing is left to look at then.
  const classOf = (test) => test.replace(/\$[^#]*/, "");
  const own = [...asked.proofTests, ...addedTests(changes, [])].map((test) => classOf(named(test)));
  if (alone && redTests.length > 0 && !redTests.some((test) => own.includes(classOf(test)))) {
    term.step("Verify: unit tests are red, looking whether they are without the change too…");
    if (!await wereRed({ record, folder, url, red: redTests, modules, logName: logName.replace(".log", "-unit.log") },
      outside)) return result;
    ({ used, red = [], redScripts = [], redTests = [], ...result } = await runChecks());
  }
  if (red.length > 0) {
    term.step("Verify: older functional tests are red, looking whether they are without it…");
    const without = await redBefore({ record, config, folder, url, red, modules, packages: scripts?.packages,
      logName: logName.replace(".log", "-functional.log"), say: (text) => term.step(`Verify: ${text}`) }, outside);
    const { problem, checks, notRun } = judgeFunctional(red, without);
    if (problem) return { ...result, problem };
    Object.assign(result, { checks: [...result.checks, ...checks], notRun: [...result.notRun ?? [], ...notRun],
      red: red.map(({ select }) => select) });
  }
  if (!used) return result;
  term.step("Verify: something is wrong in modules that use the change, looking whether it is without it too…");
  const before = await inCleanSandbox({ record, folder, url, logName: logName.replace(".log", "-users.log") },
    (clean) => outside.buildDependents(clean, dependents.first), outside);
  const { problem, check } = judgeDependents(used, before);
  return problem ? { ...result, problem } : { ...result, checks: [...result.checks, check] };
}

/**
 * Runs the functional `tests` of other features with the change, and those that fail without it too: only a difference
 * is its fault. Resolves to them, each with its `state`, one of "passed", "before", "broken" and "notRun", and a
 * `text` about it.
 */
export async function runUses({ term, record, config, folder, url, patch, changes, tests }, outside) {
  const alone = isLarge(config, record.data.repository);
  const say = (text) => term.step(`Other uses: ${text}`);
  const changed = modulesOf(changes, poms(folder, changes), alone);
  const scripts = alone ? await outside.scriptModules(folder, changed) : undefined;
  const packages = scripts?.packages ?? [];
  const modules = [...changed, ...scripts?.built ?? []];
  const { tests: ran } = await inCleanSandbox({ record, folder, url, patch, logName: "uses.log" }, async (clean) => {
    await loadBrowser(clean, config, outside);
    return outside.checkUses(clean, { modules, alone, tests, say,
      testModules: testModulesOf(changes, poms(folder, changes)), packages,
      knownRed: record.data.knownRed });
  }, outside);
  const red = ran.filter(({ state }) => state === "red");
  if (red.length === 0) return ran;
  say("some are red, looking whether they are without the change…");
  const without = await redBefore({ record, config, folder, url, red, modules, packages, say,
    logName: "uses-before.log" }, outside);
  return ran.map((one) => {
    const at = red.indexOf(one);
    if (at < 0) return one;
    const { problem, checks, notRun } = judgeFunctional([one], [without[at]]);
    const state = problem ? "broken" : notRun.length > 0 ? "notRun" : "before";
    return { module: one.module, select: one.select, state, text: problem ?? checks[0] };
  });
}

/** Whether the new tests catch the mistake, alone, and everything passes without it. */
export async function checkOnlyTests({ term, record, config, folder, url, base, patch, changes, answer, round },
  outside) {
  const { tests, mistake } = splitMistake(changes);
  const wrong = problemWithFiles(answer, tests) ?? problemWithMistake(mistake);
  if (wrong) return { problem: wrong };
  const only = (files) => outside.limitPatch(folder, base, patch, files.map(({ path }) => path));
  return proveCaught({ term, record, config, folder, url, proof: await only(tests), mistake: await only(mistake),
    changes: tests, tests: answer.tests, round }, outside);
}

/** Whether the new `tests`, whose patch is `proof`, catch the `mistake`, and everything passes without it. */
export async function proveCaught({ term, record, config, folder, url, proof, mistake, changes, tests, round },
  outside) {
  await writeFile(record.path("reproduce.patch"), proof);
  await writeFile(record.path(MISTAKE), mistake);
  term.step("Test: checking in a clean sandbox that the new test catches the mistake…");
  const red = await proveRed({ term, record, config, folder, url, patch: proof, changes, unfixed: true,
    logName: `reproduce-check-${round}.log`, tests }, outside);
  if (red.stop) return red;
  if (red.problem) return { problem: `With your mistake in the code: ${red.problem}` };
  const { problem, stop, checks, notRun } = await verifyChange({ term, record, config, folder, url, patch: proof,
    changes, logName: `fix-check-${round}.log`,
    modules: modulesOf(changes, poms(folder, changes), isLarge(config, record.data.repository)), proofTests: tests,
    functionalTests: withBrowserTests([], tests) }, outside);
  if (stop) return { stop };
  if (problem) return { problem: `Without your mistake: ${problem}` };
  const { failures, caughtToo } = red;
  return { failures, caughtToo, notRun, checks: [caughtBy(tests, caughtToo), ...checks] };
}

/**
 * Proves in a clean sandbox that the tests of a fix beside the `proven` ones fail without it, but for its `guards`.
 * `what` names it when it is not the fix of the issue, whose deliberate mistake, if any, then has no part in this.
 */
export async function proveNewTests({ term, record, config, folder, url, base, patch, changes, round, proven,
  guards = [], what, mayPass }, outside) {
  const tests = addedTests(changes, proven);
  const files = testFiles(changes);
  // A correction of tests alone is all there without it.
  if (tests.length === 0 || (what && files.length === changes.length)) return {};
  term.step(what ? `Follow: checking that its new tests fail without ${what}…`
    : "Fix: checking that the other new tests fail without the fix…");
  const newTests = await outside.limitPatch(folder, base, patch, files);
  const alone = isLarge(config, record.data.repository);
  // The workspace is no module: with it, all of them would be built.
  const inModules = changes.filter(({ path }) => files.includes(path) && !WORKSPACE.test(path));
  const modules = modulesOf(inModules, poms(folder, changes), alone);
  return inCleanSandbox({ record, folder, url, patch: newTests,
    logName: `${what ? "follow" : "fix"}-without-${round}.log`, unfixed: !what },
    async (clean) => outside.checkNewTests(clean, { tests, modules, guards, alone, what, mayPass,
      packages: await packagesOf({ folder, tests, modules, alone }, outside) }), outside);
}
