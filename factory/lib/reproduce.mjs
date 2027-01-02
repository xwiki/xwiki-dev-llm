// The Reproduce stage: a test that fails today because of the bug. The session writes it; this script decides
// whether it counts, by running it in a sandbox where no session ever ran.
import { MODULE, isOf, maven, named } from "./maven.mjs";
import { browserClasses, inBrowser, only } from "./modules.mjs";
import { isPom, isReleased, isScriptTest } from "./paths.mjs";
import { withDownloads } from "./offline.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { buildScripts, inScript, runScriptTests, tailOf } from "./script-tests.mjs";
import { run } from "./sbx.mjs";
import { NEEDS_ACCESS, object, text } from "./schema.mjs";
import {
  buildForTests, functionalTestArgs, obstacleIn, problemWithBuild, problemWithGreen, redCheck, testModulesArgs,
  weakened,
} from "./verify.mjs";
import { asData, brief, stageRules } from "./writing.mjs";

/** The tests that prove a bug, as Maven or pnpm runs them. */
export const PROOF_TESTS = { type: "array", items: object({ module: text, class: text, method: text }) };

export const REPRODUCE_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "not reproducible"] },
  // What the operator reads first. The other texts are the evidence, shown on demand.
  problem: brief,
  scenario: brief,
  result: brief,
  watchOut: { type: "array", items: brief, maxItems: 3 },
  tests: PROOF_TESTS,
  why: text,
  laterChanges: text,
  needsAccess: NEEDS_ACCESS,
});

const CLASS = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*(\$\w+)*$/;
const METHOD = /^[A-Za-z_]\w*$/;

/** Why the answer and the files it changed cannot be a reproduction; undefined when they can. */
export function problemWithFiles(answer, files) {
  if (answer.tests.length === 0) return "You named no test.";
  for (const { module, class: name, method } of answer.tests) {
    if (!MODULE.test(module) || module.split("/").includes("..")) return `Not a module's folder: ${module}`;
    if (inScript({ class: name })) {
      if (!files.some(({ path }) => path === name)) return `You did not change the file of this test: ${name}`;
      if (!method.trim() || method.includes("\n")) return `Not the titles of a test: ${method}`;
      continue;
    }
    if (!CLASS.test(name)) return `Not a full class name: ${name}`;
    if (!METHOD.test(method)) return `Not a method name: ${method}`;
  }
  if (files.length === 0) return "You changed no file.";
  // The page objects of the tests with a browser are not under src/test/.
  const outside = files.filter(({ path }) => isReleased(path) && !isPom(path));
  if (outside.length > 0) {
    return `Only tests can change in this stage, not ${outside.map(({ path }) => path).join(", ")}.`;
  }
  const deleted = files.filter(({ status }) => status === "D");
  if (deleted.length > 0) return `Delete no file: ${deleted.map(({ path }) => path).join(", ")}.`;
  return files.map((file) => weakened(file)).find(Boolean);
}

/** A failure message, with only what differs when it compares two long texts, such as two renderings of a page. */
export function shorten(message) {
  const [, start, expected, actual] = /^([\s\S]*?expected: )<([\s\S]*)> but was: <([\s\S]*)>$/.exec(message) ?? [];
  if (start === undefined || message.length < 500) return message;
  const max = Math.min(expected.length, actual.length);
  let before = 0;
  while (before < max && expected[before] === actual[before]) before++;
  let after = 0;
  while (after < max - before && expected.at(-1 - after) === actual.at(-1 - after)) after++;
  // Some text around the difference tells where it is.
  const [from, to] = [Math.max(0, before - 40), Math.max(0, after - 40)];
  const part = (text) => {
    const middle = text.slice(from, text.length - to);
    return `<${from > 0 ? "…" : ""}${middle.length > 400 ? `${middle.slice(0, 400)}…` : middle}${to > 0 ? "…" : ""}>`;
  };
  return `${start}${part(expected)} but was: ${part(actual)}`;
}

/**
 * Judges a build of the unfixed code with the new tests, whose test failures do not stop Maven. Resolves to
 * `{ failures }` when every named test fails on an assertion and nothing else fails, or to `{ problem }`. The tests of
 * `others`, whole classes when they have no method, may fail too: they are judged elsewhere. When only other tests
 * are wrong, these are in `unexpected`. `mayStop` lets a test stop on an error instead of an assertion.
 */
export function judgeRed(tests, { code, reports, output }, others = [], mayStop = false) {
  const errors = output.split("\n").filter((line) => line.startsWith("[ERROR]")).slice(0, 30).join("\n");
  const failures = [];
  for (const test of tests) {
    const results = reports.filter((result) => isOf(test, result));
    if (results.length === 0) return { problem: `${named(test)} did not run.\n${errors}`.trim() };
    const error = results.find(({ state }) => state === "error");
    if (error && !mayStop) {
      return { problem: `${named(test)} stops on an error, not on an assertion that shows the bug: `
        + `${error.type}: ${error.message}` };
    }
    const failed = results.find(({ state }) => state === "failed") ?? error;
    if (!failed) {
      const [{ state }] = results;
      return { problem: `${named(test)} does not fail on today's code: it ${state}.`, passed: state === "passed" };
    }
    failures.push({ test: named(test), message: shorten(failed.message) });
  }
  // A file says which class a test is in, not which nested one.
  const isOther = (test, result) => {
    const own = test.class.includes("$") || isScriptTest(test.class) ? result
      : { ...result, class: result.class.split("$")[0] };
    return test.method ? isOf(test, own) : test.class === own.class;
  };
  const unexpected = reports.filter((result) => ["failed", "error"].includes(result.state)
    && !tests.some((test) => isOf(test, result)) && !others.some((test) => isOther(test, result)));
  if (unexpected.length > 0) {
    return { failures, unexpected: unexpected.map(named),
      problem: `Other tests fail too: ${unexpected.map(named).join(", ")}.` };
  }
  if (code !== 0) return { problem: `The tests fail as they should, but the build has another error.\n${errors}` };
  return { failures };
}

/**
 * Judges two runs of a class of browser tests, where another test than those of the bug can fail once by chance. When
 * only `older` ones are wrong, twice, their names come with the `failures`.
 */
function judgeTwice(tests, runs, others, mayStop) {
  const verdicts = runs.map((result) => judgeRed(tests, result, others, mayStop));
  const wrong = verdicts.find(({ problem, unexpected }) => problem && !unexpected);
  if (wrong) return wrong;
  const [first, second] = verdicts.map(({ unexpected = [] }) => unexpected);
  const both = first.filter((test) => second.includes(test));
  return { failures: verdicts[0].failures, older: both };
}

/**
 * Runs twice, on the unfixed code, the classes of the `tests` that need a browser. They run whole, as such a test can
 * need what an earlier one of its class did. Of the tests `added` beside them, one that passes must be in `guards`.
 * With a `mistake`, its modules are built first, and a test may stop on an error: a page that is broken often has not
 * what the test waits for, and the test passes without the mistake. Resolves to what checkRed() does.
 */
async function checkRedInBrowser(name, tests,
  { others, added, guards, alone, testModules, knownRed, mistake, say }, runner) {
  let log = "";
  const build = async (args) => {
    const result = await maven(name, CHECKOUT, args, "failsafe", runner);
    log += `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`;
    return result;
  };
  if (alone && mistake) {
    say("building the mistake…");
    try {
      log += await buildForTests(name, { ...mistake, build }, runner);
    } catch ({ message }) {
      return { problem: message, log };
    }
  }
  if (testModules.length > 0) {
    const built = await build(testModulesArgs(testModules, alone, knownRed));
    if (built.code !== 0) {
      return { problem: `The modules of the functional tests: ${problemWithBuild(built, [])}`,
        redCheck: redCheck(built), log };
    }
  }
  const failures = [];
  const older = [];
  for (const { module, select } of browserClasses(tests)) {
    const own = tests.filter((test) => test.module === module && test.class.split(".").at(-1) === select);
    const runs = [];
    for (const time of ["", ", a second time"]) {
      say(`Functional test ${select} ${mistake ? "with the mistake" : "without the fix"}${time}…`);
      const args = functionalTestArgs({ module, select }, { alone });
      const result = await withDownloads({ name, say, build: () => build(args) }, runner);
      const obstacle = obstacleIn(result);
      if (obstacle) return { stop: `The test of the bug needs a browser and could not run here: ${obstacle}`, log };
      // Maven stops on a red test, which is what is wanted: without any result, something else is wrong.
      runs.push({ ...result, code: result.reports.length > 0 ? 0 : result.code });
      const { problem, unexpected, passed } = judgeRed(own, runs.at(-1), others, Boolean(mistake));
      if (problem && !unexpected) {
        return { problem: runs.length > 1 ? `On a second run: ${problem}` : problem, passed, log };
      }
    }
    const verdict = judgeTwice(own, runs, others, Boolean(mistake));
    if (verdict.problem) return { ...verdict, log };
    failures.push(...verdict.failures);
    if (verdict.older.length > 0) older.push({ module, select, tests: verdict.older });
    const problem = problemWithGreen(added.filter((test) => test.class === own[0].class
      && runs[0].reports.some((result) => isOf(test, result) && result.state === "passed")), guards);
    if (problem) return { problem, log };
  }
  const names = older.flatMap((one) => one.tests);
  return names.length === 0 ? { failures, log }
    : { problem: `Other tests fail too, twice: ${names.join(", ")}.`, failures, older, log };
}

/**
 * Runs the new tests on the unfixed code, in the sandbox `name`. Those that need a browser run at the end, and `stop`
 * says why when they cannot run here. `beside` are the other changes in their classes, from browserTestsBeside(),
 * and `testModules` the changed modules that they are in. `packages` are built before the JavaScript tests run.
 * The browser tests of `knownRed` fail without the new tests too. When all that is wrong is that `older` ones fail,
 * only a run without the new tests tells whether these are the cause: the `failures` then come with the `problem`.
 * `redCheck` is the quality check that stopped the build of `testModules`. `mistake` has the `modules` and `packages`
 * to build when a deliberate mistake stands for the bug.
 */
export async function checkRed(name, tests, { others = [], beside = { added: [], corrected: [] }, guards = [],
  alone = false, testModules = [], packages = [], knownRed = [], mistake, say = () => {} } = {}, runner = run) {
  const [browser, scripts] = [tests.filter(inBrowser), tests.filter(inScript)];
  const unit = tests.filter((test) => !inBrowser(test) && !inScript(test));
  const known = knownRed.map((test) => ({ class: test.split("#")[0], method: test.slice(test.indexOf("#") + 1) }));
  let first = unit.length > 0
    ? await checkRedAlone(name, unit, { others: [...others, ...known], alone, mistaken: mistake?.changed }, runner)
    : { failures: [], log: "" };
  if (!first.problem && scripts.length > 0) {
    const red = await checkRedScripts(name, scripts, { others, alone, packages }, runner);
    first = { ...red, failures: [...first.failures, ...red.failures ?? []], log: `${first.log}\n${red.log}` };
  }
  if (first.problem || browser.length === 0) return first;
  const second = await checkRedInBrowser(name, browser, { others: [...beside.added, ...beside.corrected, ...known],
    added: beside.added, guards, alone, testModules, knownRed, mistake, say }, runner);
  const log = `${first.log}\n${second.log}`;
  return { ...second, log, ...second.failures && { failures: [...first.failures, ...second.failures] } };
}

/**
 * Runs the new unit tests: first with all the others of their modules, then alone, since a test that fails only
 * sometimes proves nothing. Built alone, they only meet a deliberate mistake when its modules, `mistaken`, are too.
 */
async function checkRedAlone(name, tests, { others, alone, mistaken = [] }, runner) {
  const modules = [...new Set([...mistaken, ...tests.map(({ module }) => module)])];
  const build = (...options) => maven(name, CHECKOUT,
    ["-Plegacy", "-Dmaven.test.failure.ignore=true", ...only(modules, alone), ...options], "surefire", runner);
  const all = await build();
  const first = judgeRed(tests, all, others);
  if (first.problem) return { ...first, log: all.output };
  const names = tests.map(({ class: name_, method }) => `${name_}#${method}`).join(",");
  const single = await build(`-Dtest=${names}`, "-Dsurefire.failIfNoSpecifiedTests=false");
  const second = judgeRed(tests, single);
  const log = `${all.output}\n\n===== Alone =====\n\n${single.output}`;
  return second.problem ? { ...second, problem: `On a second run, alone: ${second.problem}`, log } : { ...second, log };
}

/** Runs the files of the new JavaScript tests, twice for the same reason. */
async function checkRedScripts(name, tests, { others, alone, packages }, runner) {
  const modules = [...new Set(tests.map(({ module }) => module))];
  const built = await buildScripts(name, { modules, packages, alone }, runner);
  if (built.code !== 0) return { problem: problemWithBuild({ ...built, reports: [] }, []), log: built.output };
  let log = built.output;
  let verdict;
  for (const time of ["", "On a second run: "]) {
    const result = await runScriptTests(name, tests, runner);
    log += result.output;
    verdict = judgeRed(tests, result, others);
    if (verdict.problem) {
      const cause = result.code === 0 ? "" : `\n${tailOf(result.output)}`;
      return { ...verdict, problem: `${time}${verdict.problem}${cause}`, log };
    }
  }
  return { ...verdict, log };
}

/** The evidence behind an answer, as `[title, text]` pairs. */
export function reproduceDetails({ why, laterChanges, tests }, failures) {
  return [
    ["What the check saw", failures.map(({ test, message }) => `${test}: ${message}`).join("\n")],
    ["Why this is the bug", why],
    ["To change with the fix", laterChanges || "Nothing."],
    ["Where", [...new Set(tests.map(({ module }) => module))].join(", ")],
  ];
}

/**
 * What a session is told to write or run a test with a browser itself, in a sandbox that got the Docker images. The
 * modules are built `alone` in a large repository.
 */
export const browserRules = async (alone) => (await stageRules("browser", { alone: true })).replace("COMMAND",
  `mvn clean install -B -ntp ${functionalTestArgs({ module: "MODULE", select: "SELECT" }, { alone })
    .map((arg) => arg.includes("SELECT") ? `'${arg}'` : arg).join(" ")}`);

/** `browser` is what browserRules() says, when only a test with a browser can show the bug. */
export async function reproducePrompt(issue, triage, browser = "") {
  const rules = `${await stageRules("reproduce")}${browser && `\n${browser}`}`;
  return `${rules}\n${asData({ issue, triage })}`;
}
