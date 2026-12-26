// The checks of a fix: what its files may not do, then the builds and tests, in a sandbox where no session ran.
import { stillMarked } from "./conflict.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { isHigh } from "./plan.mjs";
import { MODULE, isOf, maven, named } from "./maven.mjs";
import { execIn, run } from "./sbx.mjs";

const isTest = (path) => /(^|\/)src\/test\//.test(path);
const isPom = (path) => /(^|\/)pom\.xml$/.test(path);
/** Modules that only exist with the profiles of the functional tests. */
const isFunctional = (path) => /(^|\/)[\w.-]+-test(s|-docker|-pageobjects)?\//.test(path);
const contentOf = (changes) => JSON.stringify(changes.map(({ path, status, id }) => [path, status, id]));
/** What a fix changes in the released files. It stays the same when only tests, or their page objects, change. */
export const releasedContent = (changes) =>
  contentOf(changes.filter(({ path }) => !isTest(path) && !isFunctional(path)));
/** What a functional test depends on in a fix. It stays the same when only unit tests change. */
export const functionalContent = (changes) =>
  contentOf(changes.filter(({ path }) => !isTest(path) || isFunctional(path)));
/** What users see: wiki pages, templates and skin files. */
export const isUi = (path) => /(^|\/)src\/main\/(resources|webapp|webjar)\/.*\.(xml|vm|js|css|less|html)$/.test(path)
  && !/(^|\/)META-INF\//.test(path);

/** What runs by itself: in CI, in any Maven build, or when an editor opens the project. */
const PROTECTED = /(^|\/)(\.github|\.mvn|\.idea|\.run|\.vscode)\/|(^|\/)Jenkinsfile$/;

const ratioOf = (lines) => lines.map((line) => /<xwiki\.jacoco\.instructionRatio>([\d.]+)</.exec(line)?.[1])
  .filter(Boolean).map(Number)[0];

// Each of these makes a check weaker or silent.
const WEAKER = [
  [isTest, /@Disabled|@Ignore\b|\bassum(e|ing)\w*\(/, "turns a test off"],
  [isPom, /<(\w+\.)*skip\w*>\s*true|\.skip>\s*true|<skipTests>|<testFailureIgnore>/, "skips a check"],
  [isPom, /<(ex|in)cludes?>|<test>|<(excludedG|g)roups>/, "chooses which tests run"],
  [isPom, /revapi/i, "changes what Revapi accepts"],
  [() => true, /NOSONAR|CHECKSTYLE:OFF|@SuppressWarnings/, "silences a check"],
];

/** Why a changed file makes a check weaker; undefined when it does not. */
export function weakened({ path, status, added, removed }) {
  if (isTest(path) && status === "D") return `A test was deleted: ${path}.`;
  for (const [concerns, pattern, what] of WEAKER) {
    const line = concerns(path) && added.find((text) => pattern.test(text));
    if (line) return `${path} ${what}: ${line.trim()}`;
  }
  // One that is only in a comment does not run.
  const count = (lines) => lines.filter((line) => /^\s*@(Test|ParameterizedTest|RepeatedTest)\b/.test(line)).length;
  if (isTest(path) && count(removed) > count(added)) return `${path} has fewer tests than before.`;
  if (isPom(path)) {
    const [before, after] = [ratioOf(removed), ratioOf(added)];
    if (before !== undefined && (after === undefined || after < before)) return `${path} lowers the coverage ratio.`;
  }
  return undefined;
}

/** Whether all of `before` is still in `after`. git can place the same added lines differently, so order is ignored. */
function keepsLines(before, after) {
  const left = [...after];
  return before.filter((line) => line.trim()).every((line) => {
    const at = left.indexOf(line);
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
}

/** Which of the changed files runs by itself, and so no session may change it; undefined when none does. */
export function runsByItself(changes) {
  const path = changes.find((change) => PROTECTED.test(change.path))?.path;
  return path && `${path} cannot change in a fix.`;
}

/** What no change may do, whoever asked for it: touch what runs by itself, or weaken a check. */
export const forbidden = (changes) => runsByItself(changes) ?? changes.map(weakened).find(Boolean);

/**
 * Why the files of a fix cannot be accepted; undefined when they can. `changes` comes from readChanges(), and
 * `proof` holds those of the Reproduce stage: its tests must come back whole, since they prove the fix. Beside them,
 * tests can be added, and older ones corrected. After a review (`reviewed`), all can change. In both cases, the
 * caller proves the bug again. A high-risk change (`high`) needs a functional test even when it does not show in the
 * UI.
 */
export function problemWithFix({ changes, proof, answer, reviewed = false, high = false, testsOnly = false }) {
  const now = new Map(changes.map((change) => [change.path, change]));
  const left = changes.find(({ added }) => added.some((line) => /\bREVIEW:/.test(line)));
  if (left) return `A REVIEW: comment is still in ${left.path}. Act on it, then remove it.`;
  const marked = stillMarked(changes);
  if (marked) return `A conflict is still marked in ${marked}. Solve it, then remove its markers.`;
  for (const { path, id, added } of proof) {
    if (!isTest(path)) continue;
    if (!now.has(path)) return `The Reproduce test is gone: ${path}. Restore it.`;
    if (reviewed || now.get(path).id === id) continue;
    if (!keepsLines(added, now.get(path).added)) {
      return `The Reproduce test changed: ${path}. Restore its lines: you can only add tests, or correct an older one.`;
    }
  }
  const mine = changes.filter(({ path, id }) => !proof.some((file) => file.path === path && file.id === id));
  const code = mine.find(({ path }) => !isTest(path) && !isPom(path));
  if (testsOnly && code) return `The issue only asks for tests: undo what you changed in ${code.path}.`;
  if (!testsOnly && !code) return "Nothing but tests changed.";
  // The Reproduce stage already refused such a change in its own files.
  const refused = forbidden(mine);
  if (refused) return refused;
  for (const { path, status, grows } of mine) {
    if (isTest(path) && status === "M" && !grows && !answer.changedTests.some((test) => test.path === path)) {
      return `You changed an existing test without saying why in changedTests: ${path}.`;
    }
  }
  for (const { module, select } of answer.functionalTests) {
    if (!MODULE.test(module) || module.split("/").includes("..")) return `Not a module's folder: ${module}`;
    if (!/^[A-Za-z_][\w$.#+]*$/.test(select)) return `Not a test to select: ${select}`;
  }
  const selected = (path) => {
    const name = path.split("/").at(-1).replace(".java", "");
    return answer.functionalTests.some(({ select }) => select.includes(name));
  };
  const missing = mine.find(({ path }) => /IT\.java$/.test(path) && !/AllIT\.java$/.test(path) && !selected(path));
  if (missing) return `You changed ${missing.path}: name it in functionalTests.`;
  const shows = mine.some(({ path }) => isUi(path));
  if (answer.functionalTests.length === 0 && !answer.noFunctionalTest && (high || shows)) {
    return `The change ${shows ? "shows in the UI" : "is high risk"}: name in functionalTests the test that covers it, `
      + "or say in noFunctionalTest why there is none.";
  }
  return undefined;
}

/**
 * Why a functional test that the session named cannot run: no such class is in its module, in the commit `base` of
 * `checkout` or in the `changes`. Undefined when all are there. Maven would only say it after the builds.
 */
export async function problemWithNames({ checkout, base, functionalTests, changes }, runner = run) {
  for (const { module, select } of functionalTests) {
    const sources = `${module}/src/test/`;
    const { code, stdout, stderr } = await runner("git", ["-c", "core.hooksPath=/dev/null", "grep", "-E",
      "^[^*/]*class +[A-Za-z_]", base, "--", `:(literal)${sources}`], { cwd: checkout });
    // 1 is for nothing found.
    if (code > 1) throw new Error(`git grep failed (${code}): ${stderr.trim()}`);
    const lines = [...stdout.toString().split("\n").map((line) => line.slice(`${base}:`.length)),
      ...changes.filter(({ path }) => path.startsWith(sources))
        .flatMap(({ path, added }) => added.map((line) => `${path}:${line}`))];
    const classes = lines.flatMap((line) => {
      const [, file, indent, name] = /([^/:]+)\.java:(\s*)[^*/"]*?\bclass +(\w+)/.exec(line) ?? [];
      return name ? [{ name, full: indent ? `${file}$${name}` : name }] : [];
    });
    const wanted = select.split("#")[0].split(".").at(-1);
    if (classes.some(({ full }) => full === wanted)) continue;
    const tests = classes.filter(({ name }) => /IT$/.test(name)).map(({ full }) => full);
    // Those nested in AllIT are the ones that run.
    const nested = tests.filter((name) => name.includes("$"));
    const names = nested.length > 0 ? nested : tests;
    return `There is no test ${select} in ${module}. ${names.length > 0
      ? `It has: ${[...new Set(names)].slice(0, 60).join(", ")}.` : "It has no functional test."}`;
  }
  return undefined;
}

/**
 * What makes the change high risk, as `{ kinds, why }`, from its files whatever the session says; undefined when
 * nothing does beyond `allowed`, the kinds that an approved plan has.
 */
export function raisedRisk({ changes, answer: { tier }, allowed }) {
  const isNew = (kind) => !allowed?.includes(kind);
  if (isHigh(tier) && (allowed === undefined || (tier.kinds ?? []).some(isNew))) {
    return { kinds: tier.kinds ?? [], why: tier.why };
  }
  const migrates = ({ path, added }) => /\.java$/.test(path) && !isTest(path)
    && (/Migration\w*\.java$/.test(path) || added.some((line) => /DataMigration\b/.test(line)));
  for (const [kind, matches, what] of [["legacy", ({ path }) => /-legacy[\w-]*\//.test(path), "a legacy module"],
    ["migration", migrates, "a data migration"]]) {
    const found = isNew(kind) && changes.find(matches);
    if (found) return { kinds: [kind], why: `It touches ${found.path}, ${what}.` };
  }
  return undefined;
}

/** The modules to build for these files: the closest folder with a pom, `exists` telling where one is. */
export function modulesOf(changes, exists) {
  const modules = new Set();
  for (const { path } of changes) {
    if (isFunctional(path)) continue;
    let folder = path;
    do {
      folder = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : ".";
    } while (folder !== "." && !exists(`${folder}/pom.xml`));
    modules.add(folder);
  }
  return modules.has(".") ? ["."] : [...modules].sort();
}

/**
 * The unit tests that a change adds, as `{ class, method }`, without those of `proven`. The names come from the text
 * of the change, so some may be helpers: only a report tells what is a test. One whose signature changed is not new.
 */
export function addedTests(changes, proven) {
  const methodsOf = (lines) =>
    lines.map((line) => /^\s*(?:(?:public|protected|final)\s+)*void\s+(\w+)\s*\(/.exec(line)?.[1]).filter(Boolean);
  return changes.flatMap(({ path, status, added, removed }) => {
    const name = /(?:^|\/)src\/test\/java\/(.+)\.java$/.exec(path)?.[1].replaceAll("/", ".");
    if (!name || status === "D" || isFunctional(path)) return [];
    const [older, newer] = [methodsOf(removed), methodsOf(added)];
    const times = (methods, method) => methods.filter((one) => one === method).length;
    // One that is there as often as before only changed its signature. Once more, and it is an overload. The
    // reports do not tell overloads apart: they are judged together.
    return [...new Set(newer)].filter((method) => times(newer, method) > times(older, method))
      .map((method) => ({ class: name, method }));
  }).filter((test) => !proven.some(({ class: name, method }) => name.split("$")[0] === test.class
    && method === test.method));
}

/** The classes of `proof` that hold older tests. Once corrected, these fail on the unfixed code too. */
export const olderClasses = (proof) => proof.filter(({ status }) => status === "M")
  .map(({ path }) => /(?:^|\/)src\/test\/java\/(.+)\.java$/.exec(path)?.[1].replaceAll("/", ".")).filter(Boolean)
  .map((name) => ({ class: name }));

/** The files to put on the unfixed code to run the new tests there. */
export const testFiles = (changes) => changes.map(({ path }) => path).filter((path) => isTest(path) || isPom(path));

/**
 * Runs the new tests in the sandbox `name`, on the unfixed code, where a test of the fix must fail. One that passes
 * says nothing about the fix, so the session must have said in `guards` what it is for. Resolves to
 * `{ log, check }`, plus `problem` when one was not explained.
 */
export async function checkNewTests(name, { tests, modules, guards }, runner = run) {
  const classes = [...new Set(tests.map((test) => test.class))];
  const { code, output: log, reports } = await maven(name, CHECKOUT,
    ["-Plegacy", "-Dmaven.test.failure.ignore=true", ...modules[0] === "." ? [] : ["-pl", modules.join(",")], "-am",
      `-Dtest=${classes.join(",")}`, "-Dsurefire.failIfNoSpecifiedTests=false"], "surefire", runner);
  const ran = tests.map((test) => ({ test, results: reports.filter((result) =>
    isOf({ ...test, class: result.class }, result) && result.class.split("$")[0] === test.class) }))
    .filter(({ results }) => results.length > 0);
  if (ran.length === 0) {
    return { log, check: code === 0 ? "No new test was found to run on the unfixed code."
      : "Nothing shows that the new tests test the fix: the unfixed code does not build with them." };
  }
  const green = ran.filter(({ results }) => !results.some(failed)).map(({ test }) => test);
  const silent = green.filter((test) => !guards.some((guard) => guard.why && guard.test.endsWith(`#${test.method}`)));
  if (silent.length > 0) {
    return { log, problem: "These new tests pass without the fix, so they do not test it: "
      + `${silent.map(named).join(", ")}. `
      + "Make them fail without it. If one is there to keep what already works, say so in guards." };
  }
  const red = ran.length - green.length;
  return { log, check: green.length > 0
    ? `Without the fix, ${red} of the ${ran.length} other new tests fail; the others keep what already works.`
    : `Without the fix, the other new tests fail too, as they must (${red}).` };
}

const failed = ({ state }) => state === "failed" || state === "error";
const errorsOf = (output) => output.split("\n").filter((line) => line.startsWith("[ERROR]")).slice(0, 40).join("\n");

const describe = (result) => `${named(result)}: ${result.type} ${result.message}`;

/** What is wrong with a build where everything must pass; undefined when nothing is. */
export function problemWithBuild({ code, reports, output, uncovered = [] }, wanted) {
  const red = reports.filter(failed);
  if (red.length > 0) {
    const cause = red.some(({ state }) => state === "error") && output.match(/^Caused by: .*$/gm)?.at(-1);
    return `Tests fail:\n${red.slice(0, 10).map(describe).join("\n")}${cause ? `\n${cause.slice(0, 1000)}` : ""}`;
  }
  if (code !== 0) return `The build fails:\n${errorsOf(output)}`;
  if (uncovered.length > 0) {
    return `Too little is covered by tests:\n${uncovered.map(({ module, why }) => `${module}: ${why}`).join("\n")}`;
  }
  const passed = reports.filter(({ state }) => state === "passed");
  const absent = wanted.filter((test) => !passed.some((result) => isOf(test, result)));
  if (absent.length > 0) return `These did not run: ${absent.map(named).join(", ")}`;
  return passed.length === 0 ? "No test ran." : undefined;
}

/**
 * Maven's arguments for a functional test alone: the unit tests have their own build. `offline` keeps the test from
 * looking for its images on Docker Hub, which is closed; it then downloads no XWiki either.
 */
export const functionalTestArgs = ({ module, select }, { offline = true } = {}) => [
  "-Plegacy,docker,integration-tests", "-pl", module, "-am",
  `-Dit.test=${select}`, "-Dfailsafe.failIfNoSpecifiedTests=false", `-Dxwiki.test.ui.offline=${offline}`,
  "-Dtest=NoUnitTest", "-Dsurefire.failIfNoSpecifiedTests=false",
];

/** Why Docker could not start what a functional test needs, from the output of its build; undefined when it did. */
function withoutDocker(output) {
  const image = /failed to resolve reference \\?"([^"\\]+)/.exec(output)?.[1];
  if (image) {
    return `it needs the Docker image ${image.replace(/^docker\.io\//, "")}, which is not in \`images\` in `
      + "factory/config.json.";
  }
  if (!output.includes("Could not find a valid Docker environment")) return undefined;
  const why = /failed with exception [^\n]*?"message":"([^"]+)"/.exec(output)?.[1];
  return `its version of Testcontainers cannot use Docker${why ? `, which says: ${why}` : ""}.`;
}

/**
 * Runs the checks in the sandbox `name`, the cheapest first, and stops at the first that is red. Resolves to
 * `{ log, checks, notRun }`, plus `problem` when one is. A functional test gets a second chance, and the check then
 * says so. `notRun` are the functional tests that say nothing about the fix, as Docker could not run them here.
 */
export async function verify(name, { modules, proofTests, functionalTests, say }, runner = run) {
  const checks = [];
  const notRun = [];
  let log = "";
  const build = async (args, reports, module) => {
    const result = await maven(name, CHECKOUT, args, reports, runner, module);
    log += `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`;
    return result;
  };
  const target = modules[0] === "." ? [] : ["-pl", modules.join(","), "-am"];
  say("Verify: build, unit tests and quality checks…");
  const unit = await build(["-Plegacy,quality", ...target], "surefire");
  const problem = problemWithBuild(unit, proofTests);
  if (problem) return { problem, log, checks, notRun };
  checks.push(`Build, quality checks and ${unit.reports.length} unit tests pass${
    proofTests.length > 0 ? ", the new ones included" : ""}.`);
  // The first line is not a test.
  const { stdout: left } = await execIn(name, 'tail -n +2 "$HOME/left-out" 2>/dev/null || true', {}, runner);
  const unrun = left.toString().split("\n").filter(Boolean)
    .map((line) => line.replace(".java", "").replaceAll("/", "."));
  if (unrun.length > 0) checks.push(`Not run, as they fail in a sandbox without any change: ${unrun.join(", ")}.${
    unit.unmeasured.length > 0 ? ` Coverage not checked without them: ${unit.unmeasured.join(", ")}.` : ""}`);

  for (const { module, select } of functionalTests) {
    say(`Verify: functional test ${select}…`);
    const args = functionalTestArgs({ module, select });
    // The reports of another functional test are still in its module, and say nothing about this one.
    let result = await build(args, "failsafe", module);
    let red = problemWithBuild(result, []);
    const obstacle = red && withoutDocker(result.output);
    if (obstacle) {
      notRun.push(select);
      checks.push(`Functional test ${select} could not run here: ${obstacle}`);
      continue;
    }
    let tries = 1;
    // Nothing ran: it would be the same again.
    if (red && !/No tests were executed!/.test(result.output)) {
      say("Verify: it is red, trying once more…");
      tries += 1;
      result = await build(args, "failsafe", module);
      red = problemWithBuild(result, []);
    }
    if (red) return { problem: `Functional test ${select}${tries > 1 ? ", twice" : ""}. ${red}`, log, checks, notRun };
    checks.push(`Functional test ${select} passes${tries > 1 ? " on the second try only" : ""} (${
      result.reports.length} tests).`);
  }
  return { log, checks, notRun };
}
