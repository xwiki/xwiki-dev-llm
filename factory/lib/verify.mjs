// The checks of a fix: what its files may not do, then the builds and tests, in a sandbox where no session ran.
import { stillMarked } from "./conflict.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { isHigh } from "./plan.mjs";
import { MODULE, buildPackages, isOf, maven, named } from "./maven.mjs";
import { missingArtifacts, missingRanges, withDownloads } from "./offline.mjs";
import { browserClassOf, inBrowser, only } from "./modules.mjs";
import { isFunctional, isPom, isReleased, isScriptTest, isTest, isUi } from "./paths.mjs";
import { execIn, run } from "./sbx.mjs";
import { buildScripts, inScript, problemWithScripts, runScriptTests } from "./script-tests.mjs";
import { isNamed, javaFailures, newTitles, scriptFailures, sourceErrors, titleMatches } from "./scripts.mjs";

const contentOf = (changes) => JSON.stringify(changes.map(({ path, status, id }) => [path, status, id]));
/** What a fix changes in the released files. It stays the same when only tests, or their page objects, change. */
export const releasedContent = (changes) =>
  contentOf(changes.filter(({ path }) => isReleased(path)));
/** What a functional test depends on in a fix. It stays the same when only unit tests change. */
export const functionalContent = (changes) =>
  contentOf(changes.filter(({ path }) => !isTest(path) || isFunctional(path)));

/** What runs by itself: in CI, in any Maven build, or when an editor opens the project. */
const PROTECTED = /(^|\/)(\.github|\.mvn|\.idea|\.run|\.vscode)\/|(^|\/)Jenkinsfile$/;

const ratioOf = (lines) => lines.map((line) => /<xwiki\.jacoco\.instructionRatio>([\d.]+)</.exec(line)?.[1])
  .filter(Boolean).map(Number)[0];

// Each of these makes a check weaker or silent.
const WEAKER = [
  [isTest, /@Disabled|@Enabled\w+|@Ignore\b|\bassum(e|ing)\w*\(/, "turns a test off"],
  // Not after a dot: `editor.fit()` is a call of the code under test.
  [isScriptTest,
    /(?<![\w$.])((it|test|describe|suite)(\.\w+)*\.(skip|skipIf|runIf|todo|fails|fixme)\b|(xit|xtest|xdescribe)\()/,
    "turns a test off"],
  [isScriptTest, /(?<![\w$.])((it|test|describe|suite)(\.\w+)*\.only\b|(fit|fdescribe)\()/,
    "turns the other tests off"],
  [isPom, /<(\w+\.)*skip\w*>\s*true|\.skip>\s*true|<skipTests>|<testFailureIgnore>/, "skips a check"],
  [isPom, /<(ex|in)cludes?>|<test>|<(excludedG|g)roups>/, "chooses which tests run"],
  [isPom, /revapi/i, "changes what Revapi accepts"],
  [() => true, /NOSONAR|CHECKSTYLE:OFF|@SuppressWarnings/, "silences a check"],
];

const RULE = /\b[a-z]+:S\d+\b/g;
/** The rules of an analyser of the code that a text names, such as `java:S2259`. */
export const rulesIn = (text) => [...new Set(text.match(RULE) ?? [])];
/** The rules that a line silences, when it does nothing else; undefined for any other line. */
export const silencedBy = (line) =>
  /^\s*@SuppressWarnings\(\{?\s*"[a-z]+:S\d+"(\s*,\s*"[a-z]+:S\d+")*\s*\}?\)\s*$/.test(line) ? rulesIn(line)
    : undefined;

/** The rules that the added lines of a patch silence. */
export const silencedIn = (patch) => patch.toString().split("\n").filter((line) => line.startsWith("+"))
  .flatMap((line) => silencedBy(line.slice(1)) ?? []);

/** The rules that the operator silences in their own pull request without an issue. */
export const silencedByOperator = ({ taken }) => (taken?.noIssue && taken.silences) || [];
/**
 * The rules that a change without an issue may silence. A text that names one can also ask to correct what it finds:
 * the operator is then told that it was silenced.
 */
export const ownRules = (data) => [...silencedByOperator(data),
  ...data.small ? rulesIn([data.small.title, data.small.body].join("\n")) : []];

/** Why a changed file makes a check weaker; undefined when it does not. It may silence the rules in `silenced`. */
export function weakened({ path, status, added, removed }, silenced = []) {
  if (isTest(path) && status === "D") return `A test was deleted: ${path}.`;
  for (const [concerns, pattern, what] of WEAKER) {
    const line = concerns(path) && added.find((text) => pattern.test(text)
      && !silencedBy(text)?.every((rule) => silenced.includes(rule)));
    if (line) return `${path} ${what}: ${line.trim()}`;
  }
  // One that is only in a comment does not run.
  const declares = isScriptTest(path) ? /^\s*(it|test)(\.\w+)*\s*[(`]/
    : /^\s*@(Test|ParameterizedTest|RepeatedTest)\b/;
  const count = (lines) => lines.filter((line) => declares.test(line)).length;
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

/** What no change may do, whoever asked for it: touch what runs by itself, or weaken a check but for `silenced`. */
export const forbidden = (changes, silenced) => runsByItself(changes)
  ?? changes.map((change) => weakened(change, silenced)).find(Boolean);

/**
 * Why the files of a fix cannot be accepted; undefined when they can. `changes` comes from readChanges(), and
 * `proof` holds those of the Reproduce stage: its tests, and the page objects that they use, must come back whole,
 * since they prove the fix. Beside them, tests can be added, and older ones corrected. After a review (`reviewed`),
 * all can change. In both cases, the caller proves the bug again. A high-risk change (`high`) needs a functional test
 * even when it does not show in the UI. `silenced` has the rules of an analyser that it may silence. A small change
 * without an issue (`noIssue`) can be to anything, and need no test: the operator is told so.
 */
export function problemWithFix({ changes, proof, answer, reviewed = false, high = false, testsOnly = false,
  feature = false, silenced, noIssue = false }) {
  const now = new Map(changes.map((change) => [change.path, change]));
  const left = changes.find(({ added }) => added.some((line) => /\bREVIEW:/.test(line)));
  if (left) return `A REVIEW: comment is still in ${left.path}. Act on it, then remove it.`;
  const marked = stillMarked(changes);
  if (marked) return `A conflict is still marked in ${marked}. Solve it, then remove its markers.`;
  for (const { path, id, added } of proof) {
    if (!isTest(path) && !isFunctional(path)) continue;
    if (!now.has(path)) return `The Reproduce test is gone: ${path}. Restore it.`;
    if (reviewed || now.get(path).id === id) continue;
    if (!keepsLines(added, now.get(path).added)) {
      return `The Reproduce test changed: ${path}. Restore its lines: you can only add tests, or correct an older one.`;
    }
  }
  const mine = changes.filter(({ path, id }) => !proof.some((file) => file.path === path && file.id === id));
  const code = mine.find(({ path }) => isReleased(path) && !isPom(path));
  if (testsOnly && code) return `The issue only asks for tests: undo what you changed in ${code.path}.`;
  if (!testsOnly && !code && !noIssue) return "Nothing but tests changed.";
  if (feature && !noIssue && addedTests(changes, []).length + newBrowserTests(changes).length === 0
    && renderingTests(changes, []).length === 0) {
    return "Nothing tests what is new: add tests that check what is `expected`.";
  }
  // The Reproduce stage already refused such a change in its own files.
  const refused = forbidden(mine, silenced);
  if (refused) return refused;
  for (const { path, status, grows } of mine) {
    if (isTest(path) && status === "M" && !grows && !answer.changedTests.some((test) => test.path === path)) {
      return `You changed an existing test without saying why in changedTests: ${path}.`;
    }
  }
  const wrong = problemWithSelected(answer.functionalTests);
  if (wrong) return wrong;
  const missing = problemWithUnnamed(mine, answer.functionalTests);
  if (missing) return missing;
  const shows = mine.some(({ path }) => isUi(path));
  if (answer.functionalTests.length === 0 && !answer.noFunctionalTest && (high || shows)) {
    return `The change ${shows ? "shows in the UI" : "is high risk"}: name in functionalTests the test that covers it, `
      + "or say in noFunctionalTest why there is none.";
  }
  return undefined;
}

/** The browser test that `changes` touch and that would not run, as `functionalTests` does not name it. */
export function problemWithUnnamed(changes, functionalTests) {
  const isNamed = (path) => functionalTests.some(({ select }) =>
    browserClassOf(select.split("#")[0]) === browserClassOf(path.split("/").at(-1).replace(".java", "")));
  const missing = changes.find(({ path, status }) => status !== "D" && /IT\.java$/.test(path)
    && !/AllIT\.java$/.test(path) && !isNamed(path));
  return missing && `You changed ${missing.path}: name it in functionalTests.`;
}

/** Why Maven cannot be given these functional tests; undefined when it can. */
export function problemWithSelected(functionalTests) {
  for (const { module, select } of functionalTests) {
    if (!MODULE.test(module) || module.split("/").includes("..")) return `Not a module's folder: ${module}.`;
    if (!/^[A-Za-z_][\w$.#+]*$/.test(select)) return `Not a test to select: ${select}.`;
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
  // Its tests, and the coverage that they reach, leave the old API as it is.
  const isLegacy = ({ path, added, removed }) => /-legacy[\w-]*\//.test(path) && isReleased(path)
    && !(ratioOf(added) && [...added, ...removed].every((line) => ratioOf([line])));
  for (const [kind, matches, what] of [["legacy", isLegacy, "a legacy module"],
    ["migration", migrates, "a data migration"]]) {
    const found = isNew(kind) && changes.find(matches);
    if (found) return { kinds: [kind], why: `It touches ${found.path}, ${what}.` };
  }
  return undefined;
}

/** The files with a new test that needs a browser. */
export const newBrowserTests = (changes) => changes.filter((change) => isFunctional(change.path)
  && /IT\.java$/.test(change.path) && newMethods(change).length > 0).map(({ path }) => path);

/** The browser tests that a change adds, as `{ path, method }`. Some may be helpers. */
export const newFunctionalTests = (changes) => changes
  .filter(({ path }) => isFunctional(path) && /IT\.java$/.test(path))
  .flatMap((change) => newMethods(change).map((method) => ({ path: change.path, method })));

/** The names of the methods, without a result as those of tests, that a file gets. */
function newMethods({ added, removed }) {
  const methodsOf = (lines) =>
    lines.map((line) => /^\s*(?:(?:public|protected|final)\s+)*void\s+(\w+)\s*\(/.exec(line)?.[1]).filter(Boolean);
  const [older, newer] = [methodsOf(removed), methodsOf(added)];
  const times = (methods, method) => methods.filter((one) => one === method).length;
  // One that is there as often as before only changed its signature. Once more, and it is an overload. The
  // reports do not tell overloads apart: they are judged together.
  return [...new Set(newer)].filter((method) => times(newer, method) > times(older, method));
}

/**
 * Why the browser tests that a fix adds cannot all be checked without it; undefined when they can: only the classes of
 * the browser tests of the bug, in `proven`, run there.
 */
export function problemWithNewBrowserTests(changes, proven) {
  const names = proven.filter(inBrowser).map((test) => `/${fileNameOf(test)}`);
  const other = names.length > 0
    && newBrowserTests(changes).find((path) => !names.some((name) => path.endsWith(name)));
  return other ? `You added a test with a browser in ${other}, where the factory does not run it without the fix. `
    + "Put it in the class of the Reproduce test." : undefined;
}

/** The file that holds a browser test. */
const fileNameOf = (test) => `${browserClassOf(test.class)}.java`;

/** Whether the file `path` is the one of the class of `test`. */
export function isFileOf(path, test) {
  if (inScript(test)) return path === test.class;
  const name = inBrowser(test) ? fileNameOf(test) : `${test.class.split(".").at(-1).split("$")[0]}.java`;
  return (test.module === "." || path.startsWith(`${test.module}/`)) && path.endsWith(`/${name}`);
}

/**
 * What else a change does to the browser tests in the classes of `proven`, named as in the reports: the methods that
 * it `added`, and the classes that it `corrected`.
 */
export function browserTestsBeside(changes, proven) {
  const own = proven.filter(inBrowser);
  const fileOf = (test) => changes.find(({ path }) => isFileOf(path, test));
  const classes = own.filter((test, i) => own.findIndex((one) => one.class === test.class) === i);
  return {
    added: classes.flatMap((test) => newMethods(fileOf(test) ?? { added: [], removed: [] })
      .filter((method) => !own.some((one) => one.class === test.class && one.method === method))
      .map((method) => ({ class: test.class, method }))),
    corrected: classes.filter((test) => fileOf(test)?.status === "M").map(({ class: name }) => ({ class: name })),
  };
}

/**
 * The unit tests that a change adds, in Java or JavaScript, as `{ class, method }`, without those of `proven`. The
 * names come from the text of the change, so some may be helpers: only a report tells what is a test. One whose
 * signature changed is not new.
 */
export function addedTests(changes, proven) {
  return changes.flatMap(({ path, status, added, removed }) => {
    if (status === "D" || isFunctional(path)) return [];
    if (isScriptTest(path)) return newTitles({ added, removed }).map((method) => ({ class: path, method }));
    const name = /(?:^|\/)src\/test\/java\/(.+)\.java$/.exec(path)?.[1].replaceAll("/", ".");
    if (!name) return [];
    return newMethods({ added, removed }).map((method) => ({ class: name, method }));
  }).filter((test) => !proven.some(({ class: name, method }) => name.split("$")[0] === test.class
    && (isScriptTest(name) ? titleMatches(test.method, method) : method === test.method)));
}

/** The new files of `changes` that a test of XWiki Rendering reads as a test, without those of `proven`. */
export const renderingTests = (changes, proven) => changes.filter(({ path, status }) => status === "A"
  && /(^|\/)src\/test\/resources\/.*\.test$/.test(path) && !proven.some((file) => file.path === path))
  .map(({ path }) => path);

/** The classes of `proof` that hold older tests. Once corrected, these fail on the unfixed code too. */
export const olderClasses = (proof) => proof.filter(({ status }) => status === "M")
  .map(({ path }) => isScriptTest(path) ? path
    : /(?:^|\/)src\/test\/java\/(.+)\.java$/.exec(path)?.[1].replaceAll("/", ".")).filter(Boolean)
  .map((name) => ({ class: name }));

/** What makes the packages of a repository one workspace: a package that it does not name cannot be installed. */
export const WORKSPACE = /^pnpm-(workspace|lock)\.yaml$/;
const isPackage = (path) => /(^|\/)package\.json$/.test(path);
/**
 * The files to put on the unfixed code to run the new tests there. The first tests of a module that are made with
 * Node.js are a package of their own, which the workspace must have. It stays away when it brings something else: it
 * would not match other packages that changed, and a new version of a library can be the fix itself.
 */
export function testFiles(changes) {
  const packages = changes.filter(({ path }) => isPackage(path));
  const isNew = packages.length > 0 && packages.every(({ path, status }) => status === "A" && isTest(path))
    && changes.every(({ path, removed }) => !WORKSPACE.test(path) || removed.length === 0);
  return changes.map(({ path }) => path)
    .filter((path) => isTest(path) || isPom(path) || (isNew && WORKSPACE.test(path)));
}

/** What the operator must look at in the correction of a merged fix, whose plan `allowed` some kinds of risk. */
export function toLookAt(changes, allowed) {
  const risk = raisedRisk({ changes, answer: { tier: { level: "low" } }, allowed });
  const tests = changes.filter(({ path, status, grows }) => isTest(path) && status === "M" && !grows);
  return [risk && `To look at, as the plan did not have it: ${risk.why}`,
    tests.length > 0 && `To look at, as it changes older tests: ${tests.map(({ path }) => path).join(", ")}`,
  ].filter(Boolean);
}

/** What is wrong with new tests that are `green` without the fix; undefined when `guards` says what each one keeps. */
export function problemWithGreen(green, guards, what = "the fix") {
  const isAbout = (guard, test) => inScript(test)
    ? [guard.test, guard.test.replace(/^\S+?#/, "")].some((titles) => titleMatches(test.method, titles))
    : guard.test.endsWith(`#${test.method}`);
  const silent = green.filter((test) => !guards.some((guard) => guard.why && isAbout(guard, test)));
  return silent.length === 0 ? undefined : `These new tests pass without ${what}, so they do not test it: `
    + `${silent.map(named).join(", ")}. `
    + "Make them fail without it. If one is there to keep what already works, say so in guards.";
}

/**
 * Runs the new tests in the sandbox `name`, on the unfixed code, where a test of the fix must fail. One that passes
 * says nothing about the fix, so the session must have said in `guards` what it is for. Resolves to
 * `{ log, check }`, plus `problem` when one was not explained. `what` names the change that is not there, and
 * `packages` are the JavaScript ones to build first. With `mayPass`, none has to be explained. `red` is how many
 * failed.
 */
export async function checkNewTests(name, { tests, modules, guards, alone, packages = [], what = "the fix",
  mayPass = false }, runner = run) {
  const [scripts, java] = [tests.filter(inScript), tests.filter((test) => !inScript(test))];
  const classes = [...new Set(java.map((test) => test.class))];
  const builds = [];
  if (java.length > 0) {
    builds.push(await maven(name, CHECKOUT, ["-Plegacy", "-Dmaven.test.failure.ignore=true", ...only(modules, alone),
      `-Dtest=${classes.join(",")}`, "-Dsurefire.failIfNoSpecifiedTests=false"], "surefire", runner));
  }
  if (scripts.length > 0) {
    const built = await buildScripts(name, { modules, packages, alone }, runner);
    builds.push({ ...built, reports: [] });
    if (built.code === 0) builds.push(await runScriptTests(name, scripts, runner));
  }
  const reports = builds.flatMap((build) => build.reports);
  const log = builds.map(({ output }) => output).join("\n");
  const code = builds.find((build) => build.code !== 0)?.code ?? 0;
  const ran = tests.map((test) => ({ test, results: reports.filter((result) =>
    isOf({ ...test, class: result.class }, result) && result.class.split("$")[0] === test.class) }))
    .filter(({ results }) => results.length > 0);
  if (ran.length === 0) {
    const unbuilt = /COMPILATION ERROR|cannot find symbol/.test(log);
    return { log, unbuilt, check: code === 0 ? "No new test was found to run on the unfixed code."
      : `Nothing shows that the new tests test ${what}: without it, the code does not build with them.` };
  }
  // By class: a method without a result can be one that is no test, such as setUp. So can a class,
  // which Maven never runs.
  const silent = code === 0 ? [] : [...new Set([...classes.filter(isRun), ...scripts.map((test) => test.class)])]
    .filter((name) => !reports.some((result) => result.class.split("$")[0] === name));
  const unknown = silent.length === 0 ? "" : ` These have no result without ${what}, as the build or their file `
    + `failed there, so nothing shows that they test it: ${silent.join(", ")}.`;
  const green = ran.filter(({ results }) => !results.some(failed)).map(({ test }) => test);
  const problem = mayPass ? undefined : problemWithGreen(green, guards, what);
  if (problem) return { log, problem };
  const red = ran.length - green.length;
  if (red === 0) {
    return { log, check: `The other new tests keep what already works, so they pass without ${what} too (${
      ran.length}).${unknown}` };
  }
  return { log, red, check: (green.length > 0
    ? `Of the ${ran.length} other new tests, those that show ${what} fail without it (${
      red}), and those that protect what already works pass (${green.length}).`
    : `Without ${what}, the other new tests fail too, as they must (${red}).`) + unknown };
}

/** Whether Maven runs this class as a unit test, by its name. */
const isRun = (name) => /^(?!Abstract)(Test.*|.*Tests?|.*TestCase)$/.test(name.split(".").at(-1));
const failed = ({ state }) => state === "failed" || state === "error";
const errorsOf = (output) => [...new Set(javaFailures(output)), sourceErrors(output)].filter(Boolean).join("\n")
  || output.split("\n").filter((line) => line.startsWith("[ERROR]")).slice(0, 40).join("\n");

/** How many tests of a build passed: one that is skipped says nothing. */
const passedIn = ({ reports }) => reports.filter(({ state }) => state === "passed").length;

const describe = (result) => `${named(result)}: ${result.type} ${result.message}`;
/** The name of a test in what describe() writes. */
export const testOf = (text) => text.split(": ")[0];
/** What describe() writes, without what differs in each run: Selenium adds its session and its driver below. */
const firstLineOf = (text) => text.split("\n")[0].trim();

/**
 * What is wrong with a build where everything must pass; undefined when nothing is. `mayBeSilent` is true when it can
 * report no test, as one of modules made with Node.js alone, which fails when one of theirs does. `hasOlder` is true
 * when it went on after tests that are not in `reports`, as they fail without the change too: Maven names them.
 */
export function problemWithBuild({ code, reports, output, uncovered = [] }, wanted, mayBeSilent = false,
  hasOlder = false) {
  const red = reports.filter(failed);
  if (red.length > 0) {
    const cause = red.some(({ state }) => state === "error") && output.match(/^Caused by: .*$/gm)?.at(-1);
    return `Tests fail:\n${red.slice(0, 10).map(describe).join("\n")}${cause ? `\n${cause.slice(0, 1000)}` : ""}`;
  }
  // A timeout of Surefire is in no report, and does not stop a build that was told to go on.
  const unread = javaFailures(output).filter((line) => !hasOlder || !line.includes("There are test failures"));
  if (code !== 0 || unread.length > 0) return `The build fails:\n${errorsOf(output)}`;
  if (uncovered.length > 0) {
    return `Too little is covered by tests:\n${uncovered.map(({ module, why }) => `${module}: ${why}`).join("\n")}`;
  }
  const passed = reports.filter(({ state }) => state === "passed");
  const absent = wanted.filter((test) => !passed.some((result) => isOf(test, result)));
  if (absent.length > 0) return `These did not run: ${absent.map(named).join(", ")}`;
  return passed.length === 0 && !mayBeSilent ? "No test ran." : undefined;
}

/**
 * Maven's arguments for a functional test alone: the unit tests have their own build. `offline` keeps the test from
 * looking for its images on Docker Hub, which is closed; it then downloads no XWiki either. A module built `alone`
 * takes the change from what the builds before installed, which a newer snapshot must not replace. The checks of the
 * code are off, as on ci.xwiki.org: a module that the fix does not change can fail them.
 */
const UNCHECKED = ["checkstyle", "surefire.captureconsole", "revapi", "spoon", "enforcer"].map((check) =>
  `-Dxwiki.${check}.skip=true`);
export const functionalTestArgs = ({ module, select }, { offline = true, alone = false } = {}) => [
  "-Plegacy,docker,integration-tests", ...only([module], alone), ...alone ? ["-nsu"] : [],
  `-Dit.test=${select}`, "-Dfailsafe.failIfNoSpecifiedTests=false", `-Dxwiki.test.ui.offline=${offline}`,
  // Nobody watches the video of a test, whose image takes as long to load as a third of a browser.
  "-Dxwiki.test.ui.vnc=false",
  "-Dtest=NoUnitTest", "-Dsurefire.failIfNoSpecifiedTests=false", ...UNCHECKED,
];

/**
 * The result of a functional test without its tests that are `known` to fail without the change too, in `older`. When
 * nothing else fails, they are why Maven stopped.
 */
function withoutKnown(result, known) {
  const isKnown = (one) => failed(one) && known.includes(named(one));
  const [older, reports] = [result.reports.filter(isKnown), result.reports.filter((one) => !isKnown(one))];
  return { ...result, reports, older: older.map(named),
    ...older.length > 0 && !reports.some(failed) && { code: 0, output: "" } };
}

const QUALITY = ["enforcer", "spoon", "checkstyle", "revapi"];
/** What says, among what is known to fail without the change too, that this check of functional tests does. */
export const knownCheck = (check) => `the ${check} check of functional tests`;

/**
 * Maven's arguments to build the modules of functional tests without running any test, with all checks but those of
 * `knownRed`.
 */
export const testModulesArgs = (modules, alone, knownRed = []) =>
  ["-Plegacy,docker,integration-tests", ...only(modules, alone), "-nsu", "-DskipTests",
    ...QUALITY.filter((check) => knownRed.includes(knownCheck(check))).map((check) => `-Dxwiki.${check}.skip=true`)];

/**
 * The quality check that stopped a build, and all that it says: `{ check, text }`, or undefined when it is not one.
 * Only what changes from one build to the next is left out, as the text tells whether two builds fail in the same way.
 */
export function redCheck({ code, output }) {
  const goal = code !== 0 && /^\[ERROR\] Failed to execute goal (\S+)/m.exec(output)?.[1];
  const check = goal && QUALITY.find((one) => goal.includes(`${one}-`));
  return check && { check, text: output.slice(output.lastIndexOf("[INFO] --- ")).split("\n")
    .filter((line) => !/^\[INFO\]|^\[WARNING\] Could not transfer /.test(line)).join("\n") };
}

/** What redCheck() says of these modules of functional tests in the sandbox `name`, without the change. */
export async function checkWithout(name, modules, { alone, knownRed }, runner = run) {
  const built = await maven(name, CHECKOUT, testModulesArgs(modules, alone, knownRed), "failsafe", runner);
  return { log: built.output, without: redCheck(built) };
}

/** Is this test, as describe() writes it, what comes before the methods of a class, such as the start of XWiki? */
const isSetup = (test) => /^[^#]*#(initializationError)?: /.test(test);

/** Why a functional test could not start XWiki here, from the result of its build; undefined when it did. */
export function obstacleIn({ output, reports }) {
  // A test that ran says something of the fix, whatever else was missing.
  if (!reports.every((result) => failed(result) && isSetup(describe(result)))) return undefined;
  const [missing, ...others] = [...missingRanges(output), ...missingArtifacts(output)];
  if (missing) {
    return `it needs ${missing}${others.length > 0 ? ` and ${others.length} more` : ""
    }, which could not be downloaded.`;
  }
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
 * Builds in the sandbox `name` the `modules` that use the changed ones, which were built there before. Resolves to
 * `{ log, count, red, fails, broken }`: how many tests passed, those that did not, what else went wrong, and the
 * modules that Maven says it is in.
 */
export async function buildDependents(name, modules, runner = run) {
  const args = ["-Plegacy", "-fae", "-nsu", "-Dmaven.test.failure.ignore=true", ...only(modules, true)];
  const { code, output, reports } = await maven(name, CHECKOUT, args, "surefire", runner);
  const red = reports.filter(failed).map(describe);
  const scripts = scriptFailures(output);
  // What is in no report, and so cannot be compared with a build without the change.
  const unclear = (red.length === 0 && javaFailures(output).length > 0)
    || scripts.some((one) => !isNamed(one.name));
  return { log: `\n===== mvn ${args.join(" ")} =====\n\n${output}`,
    count: passedIn({ reports }),
    // judgeDependents() has the name of a test before the first ": ".
    red: [...red, ...scripts.map((one) => one.name).filter(isNamed)
      .map((one) => `${one.replaceAll(": ", " ")}: a JavaScript test`)],
    fails: code === 0 && !unclear ? undefined : errorsOf(output),
    broken: [...output.matchAll(/^\[ERROR\] Failed to execute goal (?:.* )?on project ([\w.-]+):/gm)]
      .map(([, module]) => module) };
}

/**
 * What the change breaks in the modules that use it, `after` and `before` being what buildDependents() says with it
 * and without it; `problem` is undefined when it breaks nothing.
 */
export function judgeDependents(after, before) {
  const nameOf = (one) => one.split(": ")[0];
  const known = before.red.map(nameOf);
  const red = after.red.filter((one) => !known.includes(nameOf(one)));
  if (red.length > 0) {
    return { problem: `Tests of modules that use what you changed pass without your change, and fail with it:\n${
      red.slice(0, 10).join("\n")}` };
  }
  const broken = (after.broken ?? []).filter((one) => !before.broken?.includes(one));
  if (after.fails && (!before.fails || broken.length > 0)) {
    return { problem: `Modules that use what you changed no longer build${
      broken.length > 0 ? ` (${broken.join(", ")})` : ""}:\n${after.fails}` };
  }
  return { check: before.fails ? "Some modules that use it do not build in a sandbox without the change either."
    : `These tests of modules that use it fail without the change too: ${known.join(", ")}.` };
}

/**
 * Runs in the sandbox `name`, without the change, the functional tests that are `red` with it, as verify() gives them.
 * Resolves to `{ log, without }`: for each, the tests that fail. The `modules` that the change touches and the
 * JavaScript `packages` before them are built first: the published ones can be of another day. When they do not build,
 * the published ones are used.
 */
export async function redWithout(name, { red, alone, modules = [], packages = [], say }, runner = run) {
  let log = "";
  if (modules.length > 0) {
    say("building what the change touches, without it…");
    const first = await buildForTests(name, { modules, packages, build: async (args, reports) => {
      const built = await maven(name, CHECKOUT, args, reports, runner);
      log += `\n===== mvn ${args.join(" ")} =====\n\n${built.output}`;
      return built;
    } }, runner).catch(({ message }) => `\n${message}\n`);
    log += first;
  }
  const without = [];
  for (const { module, select } of red) {
    const result = await withDownloads({ name, say, build: async () => {
      const args = functionalTestArgs({ module, select }, { alone });
      const built = await maven(name, CHECKOUT, args, "failsafe", runner);
      log += `\n===== mvn ${args.join(" ")} =====\n\n${built.output}`;
      return built;
    } }, runner);
    without.push(result.reports.filter(failed).map(describe));
  }
  return { log, without };
}

/** The JavaScript tests of `modules` that fail in the sandbox `name`, without the change: `{ log, without }`. */
export async function scriptsWithout(name, modules, scripts, runner = run) {
  const first = scripts.packages.length > 0 ? await buildPackages(name, CHECKOUT, only(scripts.packages, true), runner)
    : { output: "" };
  const { output } = await maven(name, CHECKOUT,
    ["-Plegacy", "-fae", "-Dmaven.test.failure.ignore=true", ...only(modules, true)], "surefire", runner);
  return { log: `${first.output}\n${output}`, without: scriptFailures(output).map((one) => one.name).filter(isNamed) };
}

/** The name of a test without its package and parameters, nor its class when `select` already names it. */
function shortName(test, select) {
  const [type, method] = test.replace(/\(.*$/, "").split("#");
  const simple = type.slice(type.lastIndexOf(".") + 1);
  // A failure of the whole class has no method.
  if (!method) return simple;
  return simple === select ? method : `${simple}#${method}`;
}

/**
 * Judges the functional tests that are `red` with the change by what fails `without` it, in the same order. `notRun`
 * are those that nothing can be said of: XWiki did not start without the change, for what may be another reason. One
 * is `touched` when the change is also in functional tests: its failures must then be the same without it, first line
 * of the message included, as a test that was corrected can fail for another reason than before. Anything else is a
 * problem there, XWiki that did not start included.
 */
export function judgeFunctional(red, without) {
  const problems = [];
  const checks = [];
  const notRun = [];
  for (const [i, { select, tests, passed, problem, touched }] of red.entries()) {
    const names = tests.map((one) => shortName(testOf(one), select)).join(", ");
    const before = without[i].map(firstLineOf);
    if (touched && !tests.every((one) => before.includes(firstLineOf(one)))) problems.push(problem);
    else if (!touched && without[i].some(isSetup)) {
      notRun.push(select);
      checks.push(`Functional test ${select}: these fail, and it could not start without the change either: ${names}. `
        + "Nothing tells whether the change is the cause.");
    } else if (tests.every((one) => without[i].map(testOf).includes(testOf(one)))) {
      checks.push(`Functional test ${select}: ${passed} tests pass. These fail without the change too: ${names}.`);
    } else problems.push(problem);
  }
  return problems.length > 0 ? { problem: problems.join("\n") } : { checks, notRun };
}

/**
 * Runs a functional test in the sandbox `name`, a second time when it is red. Resolves to its `result`, why it is
 * `red`, the `obstacle` when it could not start XWiki, and how many `tries` it took.
 */
async function runFunctional(name, test, { alone, knownRed, proof = [], build, say }, runner) {
  const args = functionalTestArgs(test, { alone });
  const first = withoutKnown(await withDownloads({ name, build: () => build(args, "failsafe"), say }, runner),
    knownRed);
  const red = problemWithBuild(first, proof);
  const obstacle = red && obstacleIn(first);
  // Nothing ran: it would be the same again.
  if (!red || obstacle || /No tests were executed!/.test(first.output)) {
    return { result: first, red, obstacle, tries: 1 };
  }
  say("it is red, trying once more…");
  const result = withoutKnown(await build(args, "failsafe"), knownRed);
  return { result, red: problemWithBuild(result, proof), tries: 2 };
}

/**
 * Builds in the sandbox the `modules` and the JavaScript `packages` before them, without any check nor test, so that
 * the XWiki of the functional tests has them. `build(args, reports)` runs Maven. Resolves to the log of the packages.
 */
export async function buildForTests(name, { modules, packages, build }, runner) {
  const first = packages.length > 0 ? await buildPackages(name, CHECKOUT, only(packages, true), runner)
    : { code: 0, output: "" };
  if (first.code !== 0) throw new Error(`The JavaScript packages do not build:\n${errorsOf(first.output)}`);
  const built = await build(["-Plegacy,docker,integration-tests", ...only(modules, true), "-nsu", "-DskipTests",
    ...UNCHECKED], "failsafe");
  if (built.code !== 0) throw new Error(`The change does not build there:\n${errorsOf(built.output)}`);
  return first.output;
}

/**
 * Runs in the sandbox `name`, which has the change and was never used, the functional `tests` of other features. The
 * changed `modules`, those of functional tests and the JavaScript `packages` are built before, without any check: they
 * passed them already. Resolves to `{ log, tests }`, each of these with its `state`: "passed", "notRun", or "red" as
 * for verify().
 */
export async function checkUses(name, { modules, testModules, packages, tests, alone, knownRed = [], say },
  runner = run) {
  let log = "";
  const build = async (args, reports) => {
    const result = await maven(name, CHECKOUT, args, reports, runner);
    log += `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`;
    return result;
  };
  // Each test builds what it needs in a small repository.
  if (alone) {
    say("building the change…");
    const first = await buildForTests(name, { modules: [...modules, ...testModules], packages, build }, runner);
    log += first;
  }
  const done = [];
  for (const test of tests) {
    say(`functional test ${test.select}…`);
    const { result, red, obstacle, tries } = await runFunctional(name, test, { alone, knownRed, build, say }, runner);
    const passed = result.reports.filter(({ state }) => state === "passed").length;
    const failing = result.reports.filter(failed).map(describe);
    if (!red) {
      done.push({ ...test, state: "passed", text: `Functional test ${test.select} passes${
        tries > 1 ? " on the second try only" : ""} (${passed} tests).` });
    } else if (obstacle || failing.length === 0) {
      done.push({ ...test, state: "notRun", text: `Functional test ${test.select} could not run here: ${
        obstacle ?? red}` });
    } else {
      done.push({ ...test, state: "red", tests: failing, passed,
        problem: `Functional test ${test.select}, twice. ${red}` });
    }
  }
  return { log, tests: done };
}

/** How many modules use what the fix changes and were built, for the operator. */
const describeUsers = ({ first, more }) => `${first.length === 1 ? "the module that uses" : `the ${
  first.length} modules that use`} what the fix changes${more > 0 ? `, ${more} others not being built` : ""}`;

/**
 * Runs the checks in the sandbox `name`, the cheapest first, and stops at the first that is red. Resolves to
 * `{ log, checks, notRun }`, plus `problem` when one is, or `stop` when the test of the bug, one of `proofTests`, needs
 * a browser and cannot run here. A functional test gets a second chance, and the check then
 * says so. `notRun` are the functional tests that say nothing about the fix, as they could not run here.
 * `dependents`, from dependentsOf(), are built too: with the `modules`, or, when these are built `alone`, at the end,
 * in which case `used` has what buildDependents() says when something is wrong there. `red` are the functional tests
 * that fail, when none of their failures is in a test of the bug or in one of `newTests`, from
 * newFunctionalTests(): whether they are its fault is only known by a run without it. `scripts`
 * comes from scriptModules(): its packages are built first. When JavaScript tests fail that are not `knownRed`, to fail
 * without the change too, `redScripts` are their names, as `redTests` are those of the unit tests that fail. The Java
 * tests of `knownRed` are left out, as are the
 * quality checks of their modules; `redCheck` is the one that stopped the build of these modules. Without
 * `modules`, only functional tests changed, and the unit tests have nothing to say. With `mayBeSilent`, a build without
 * any unit test is accepted, and told.
 */
export async function verify(name, { modules, proofTests, functionalTests, say, alone = false,
  testModules = [], newTests = [], dependents = { first: [], more: 0 }, scripts, knownRed = [],
  mayBeSilent = false }, runner = run) {
  const checks = [];
  const notRun = [];
  const unsure = [];
  let log = "";
  const build = async (args, reports) => {
    const result = await maven(name, CHECKOUT, args, reports, runner);
    log += `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`;
    return result;
  };
  const users = dependents.first.length > 0 && describeUsers(dependents);
  const target = only(alone || modules[0] === "." ? modules : [...modules, ...dependents.first], alone);
  if (scripts?.packages.length > 0) {
    say("Verify: the JavaScript packages that the modules are built from…");
    const first = await buildPackages(name, CHECKOUT, only(scripts.packages, true), runner);
    log += `\n===== JavaScript packages: ${scripts.packages.join(", ")} =====\n\n${first.output}`;
    if (first.code !== 0) {
      return { problem: `The JavaScript packages do not build:\n${errorsOf(first.output)}`, log, checks, notRun };
    }
  }
  if (modules.length > 0) say("Verify: build, unit tests and quality checks…");
  // A JavaScript test that fails would stop the build before the other checks and the modules that come next.
  // So would an older test that fails without the change too.
  const goesOn = scripts?.packages.length > 0 || scripts?.only || knownRed.length > 0
    ? ["-Dmaven.test.failure.ignore=true"] : [];
  const unit = modules.length === 0 ? { code: 0, output: "", reports: [], unmeasured: [] }
    : await build(["-Plegacy,quality", ...goesOn, ...target], "surefire");
  const isOlder = (one) => failed(one) && knownRed.includes(named(one));
  const older = unit.reports.filter(isOlder).map(named);
  unit.reports = unit.reports.filter((one) => !isOlder(one));
  const failures = scriptFailures(unit.output);
  const redScripts = failures.map((one) => one.name);
  const added = failures.filter((one) => !knownRed.includes(one.name));
  if (added.length > 0) {
    return { problem: `JavaScript tests fail:\n${added.slice(0, 10).map((one) => `${one.name}\n${one.text}`)
      .join("\n\n").slice(0, 6000)}`, redScripts, log, checks, notRun };
  }
  if (redScripts.length > 0) {
    checks.push(`These JavaScript tests fail without the change too: ${redScripts.join(", ")}.`);
  }
  const unitProof = proofTests.filter((test) => !inBrowser(test) && !inScript(test));
  const scriptProof = proofTests.filter(inScript);
  // A module whose bug shows in a browser can have no unit test.
  const problem = problemWithBuild(unit, unitProof,
    scripts?.only || modules.length === 0 || mayBeSilent || proofTests.some(inBrowser), older.length > 0);
  if (problem) return { problem, redTests: unit.reports.filter(failed).map(named), log, checks, notRun };
  if (older.length > 0) checks.push(`These unit tests fail without the change too: ${older.join(", ")}.`);
  if (scriptProof.length > 0) {
    say("Verify: the JavaScript test of the bug…");
    const proof = await runScriptTests(name, scriptProof, runner);
    log += proof.output;
    const wrong = problemWithScripts(scriptProof, proof);
    if (wrong) return { problem: `The JavaScript test of the bug does not pass with the change: ${wrong}`, log, checks,
      notRun };
  }
  const ran = scripts?.only ? `the ${redScripts.length > 0 ? "other " : ""}JavaScript tests`
    : `${passedIn(unit)} unit tests`;
  const isNew = unitProof.length + scriptProof.length > 0;
  if (modules.length > 0 && passedIn(unit) === 0 && !scripts?.only) {
    checks.push("To look at: the build and its quality checks pass, but no unit test ran.");
  } else if (modules.length > 0) {
    checks.push(`Build, quality checks and ${ran} pass${isNew ? ", the new ones included" : ""}${
      users && !alone ? `, with those of ${users}` : ""}.`);
  }
  // The first line is not a test.
  const { stdout: left } = await execIn(name, 'tail -n +2 "$HOME/left-out" 2>/dev/null || true', {}, runner);
  const unrun = left.toString().split("\n").filter(Boolean)
    .map((line) => line.replace(".java", "").replaceAll("/", "."));
  if (unrun.length > 0) checks.push(`Not run, as they fail in a sandbox without any change: ${unrun.join(", ")}.`);
  if (unit.unmeasured.length > 0) {
    checks.push(`Coverage not checked, as it is too low there without any change: ${unit.unmeasured.join(", ")}.`);
  }

  if (testModules.length > 0) {
    say("Verify: quality checks of the functional tests…");
    const tests = await build(testModulesArgs(testModules, alone, knownRed), "failsafe");
    if (tests.code !== 0) {
      return { problem: `The modules of the functional tests: ${problemWithBuild(tests, [])}`,
        redCheck: redCheck(tests), log, checks, notRun };
    }
    const leftOut = QUALITY.filter((check) => knownRed.includes(knownCheck(check)));
    if (leftOut.length > 0) {
      checks.push(`Left out for the modules of the functional tests, as they fail in the same way without the change: ${
        leftOut.join(", ")}.`);
    }
  }
  for (const { module, select } of functionalTests) {
    say(`Verify: functional test ${select}…`);
    const proof = proofTests.filter((test) => inBrowser(test) && test.module === module
      && select.split(".").at(-1) === test.class.split(".").at(-1));
    const { result, red, obstacle, tries } = await runFunctional(name, { module, select },
      { alone, knownRed, proof, build, say: (text) => say(`Verify: ${text}`) }, runner);
    if (obstacle && proof.length > 0) {
      return { stop: `The test of the bug could not run with the fix: ${obstacle}`, log, checks, notRun };
    }
    if (obstacle) {
      notRun.push(select);
      checks.push(`Functional test ${select} could not run here: ${obstacle}`);
      continue;
    }
    if (red) {
      const problem = `Functional test ${select}${tries > 1 ? ", twice" : ""}. ${red}`;
      const ofTest = result.reports.filter(failed);
      const proven = proof.every((test) =>
        result.reports.some((one) => one.state === "passed" && isOf(test, one)));
      const isAdded = (test) => newTests.some(({ path, method }) => path.endsWith(`/${fileNameOf(test)}`)
        && method === test.method.replace(/\W.*$/, ""));
      if (!proven || ofTest.length === 0 || ofTest.some(isAdded)) return { problem, log, checks, notRun };
      unsure.push({ module, select, problem, tests: ofTest.map(describe),
        touched: testModules.length > 0 || proof.length > 0,
        passed: passedIn(result) });
      continue;
    }
    checks.push(`Functional test ${select} passes${tries > 1 ? " on the second try only" : ""} (${
      passedIn(result)} tests${proof.length > 0 ? ", that of the bug included" : ""}).${result.older.length > 0
      ? ` These older ones fail without the change too: ${result.older.join(", ")}.` : ""}`);
  }
  if (users && alone) {
    say(`Verify: ${users}…`);
    const { log: added, ...used } = await buildDependents(name, dependents.first, runner);
    log += added;
    if (used.red.length > 0 || used.fails) return { log, checks, notRun, red: unsure, used };
    checks.push(`Without a change in them, ${used.count} unit tests pass in ${users}.`);
  }
  return { log, checks, notRun, red: unsure };
}
