// The checks of a fix: what its files may not do, then the builds and tests, in a sandbox where no session ran.
import { CHECKOUT } from "./sandbox.mjs";
import { MODULE, isOf, maven, named } from "./maven.mjs";
import { run } from "./sbx.mjs";

const isTest = (path) => /(^|\/)src\/test\//.test(path);
const isPom = (path) => /(^|\/)pom\.xml$/.test(path);
/** Modules that only exist with the profiles of the functional tests. */
const isFunctional = (path) => /(^|\/)[\w.-]+-test(s|-docker|-pageobjects)?\//.test(path);
/** What users see: wiki pages, templates and skin files. */
const isUi = (path) => /(^|\/)src\/main\/(resources|webapp|webjar)\/.*\.(xml|vm|js|css|less|html)$/.test(path)
  && !/(^|\/)META-INF\//.test(path);

/** What runs by itself: in CI, in any Maven build, or when an editor opens the project. */
const PROTECTED = /(^|\/)(\.github|\.mvn|\.idea|\.run|\.vscode)\/|(^|\/)Jenkinsfile$/;

const ratioOf = (lines) => lines.map((line) => /<xwiki\.jacoco\.instructionRatio>([\d.]+)</.exec(line)?.[1])
  .filter(Boolean).map(Number)[0];

// Each of these makes a check weaker or silent.
const WEAKER = [
  [isTest, /@Disabled|@Ignore\b|\bassum(e|ing)\w*\(/, "turns a test off"],
  [isPom, /<(\w+\.)*skip\w*>\s*true|\.skip>\s*true|<skipTests>|<testFailureIgnore>|<excludes?>/, "skips a check"],
  [isPom, /revapi/i, "changes what Revapi accepts"],
  [() => true, /NOSONAR|CHECKSTYLE:OFF|@SuppressWarnings/, "silences a check"],
];

/**
 * Why the files of a fix cannot be accepted; undefined when they can. `changes` comes from readChanges(), and
 * `proof` holds those of the Reproduce stage: its tests must come back untouched, since they prove the fix. After a
 * review (`reviewed`) they can change, and the caller proves them again.
 */
export function problemWithFix({ changes, proof, answer, reviewed = false }) {
  const now = new Map(changes.map((change) => [change.path, change]));
  const left = changes.find(({ added }) => added.some((line) => /\bREVIEW:/.test(line)));
  if (left) return `A REVIEW: comment is still in ${left.path}. Act on it, then remove it.`;
  for (const { path, id } of proof) {
    if (!isTest(path)) continue;
    if (!now.has(path)) return `The Reproduce test is gone: ${path}. Restore it.`;
    if (!reviewed && now.get(path).id !== id) return `The Reproduce test changed: ${path}. Restore it.`;
  }
  const mine = changes.filter(({ path, id }) => !proof.some((file) => file.path === path && file.id === id));
  if (!mine.some(({ path }) => !isTest(path) && !isPom(path))) return "Nothing but tests changed.";
  for (const { path, status, added, removed } of mine) {
    if (PROTECTED.test(path)) return `${path} cannot change in a fix.`;
    if (isTest(path) && status === "D") return `A test was deleted: ${path}.`;
    for (const [concerns, pattern, what] of WEAKER) {
      const line = concerns(path) && added.find((text) => pattern.test(text));
      if (line) return `${path} ${what}: ${line.trim()}`;
    }
    const count = (lines) => lines.filter((line) => /@(Test|ParameterizedTest|RepeatedTest)\b/.test(line)).length;
    if (isTest(path) && count(removed) > count(added)) return `${path} has fewer tests than before.`;
    if (isPom(path)) {
      const [before, after] = [ratioOf(removed), ratioOf(added)];
      if (before !== undefined && (after === undefined || after < before)) return `${path} lowers the coverage ratio.`;
    }
    if (isTest(path) && status === "M" && !answer.changedTests.some((test) => test.path === path)) {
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
  if (answer.functionalTests.length === 0 && !answer.noFunctionalTest && mine.some(({ path }) => isUi(path))) {
    return "The change shows in the UI: name in functionalTests the test that covers it, or say in noFunctionalTest "
      + "why there is none.";
  }
  return undefined;
}

/** What makes the change high risk whatever the session says; undefined when nothing does. */
export function raisedTier({ changes, answer }) {
  if (answer.tier.level !== "low") return answer.tier.why;
  const found = changes.find(({ path, added }) => /-legacy[\w-]*\//.test(path)
    || (/\.java$/.test(path) && !isTest(path) && added.some((line) => /DataMigration\b/.test(line))));
  return found && `It touches ${found.path}, a legacy module or a data migration.`;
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

const failed = ({ state }) => state === "failed" || state === "error";
const errorsOf = (output) => output.split("\n").filter((line) => line.startsWith("[ERROR]")).slice(0, 40).join("\n");

const describe = (result) => `${named(result)}: ${result.type} ${result.message}`;

/** What is wrong with a build where everything must pass; undefined when nothing is. */
export function problemWithBuild({ code, reports, output }, wanted) {
  const red = reports.filter(failed);
  if (red.length > 0) {
    const cause = red.some(({ state }) => state === "error") && output.match(/^Caused by: .*$/gm)?.at(-1);
    return `Tests fail:\n${red.slice(0, 10).map(describe).join("\n")}${cause ? `\n${cause.slice(0, 1000)}` : ""}`;
  }
  if (code !== 0) return `The build fails:\n${errorsOf(output)}`;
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

/**
 * Runs the checks in the sandbox `name`, the cheapest first, and stops at the first that is red. Resolves to
 * `{ log, checks }`, plus `problem` when one is. A functional test gets a second chance, and the check then says so.
 */
export async function verify(name, { modules, proofTests, functionalTests, say }, runner = run) {
  const checks = [];
  let log = "";
  const build = async (args, reports) => {
    const result = await maven(name, CHECKOUT, args, reports, runner);
    log += `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`;
    return result;
  };
  const target = modules[0] === "." ? [] : ["-pl", modules.join(","), "-am"];
  say("Verify: build, unit tests and quality checks…");
  const unit = await build(["-Plegacy,quality", ...target], "surefire");
  const problem = problemWithBuild(unit, proofTests);
  if (problem) return { problem, log, checks };
  checks.push(`Build, quality checks and ${unit.reports.length} unit tests pass, the new ones included.`);

  for (const { module, select } of functionalTests) {
    say(`Verify: functional test ${select}…`);
    const args = functionalTestArgs({ module, select });
    let result = await build(args, "failsafe");
    let red = problemWithBuild(result, []);
    let note = "";
    if (red) {
      say("Verify: it is red, trying once more…");
      note = " on the second try only";
      result = await build(args, "failsafe");
      red = problemWithBuild(result, []);
    }
    if (red) return { problem: `Functional test ${select}, twice. ${red}`, log, checks };
    checks.push(`Functional test ${select} passes${note} (${result.reports.length} tests).`);
  }
  return { log, checks };
}
