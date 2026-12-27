// What a build says of the JavaScript tests. They are in no report of Maven's, and Maven is told to go on after one
// that fails, so all that went wrong must be found in its output: what cannot be told is a failure of its own.
import { dirname } from "node:path";
import { CHECKOUT } from "./sandbox.mjs";

const MARK = /^\[(?:ERROR|INFO|WARNING)\] ?/;
/** How maven() starts what it adds to the output: the failed tests of the packages that only write them in a file. */
const FILED = "===== Failed tests of the JavaScript packages =====";
const UNKNOWN = "something else than a named test, in ";
/** What Vitest calls the errors that it cannot give to a test. */
const NO_TEST = /^\S+: vitest unhandled errors\b/;

/** What each task of Maven wrote, with its name first. */
const tasksOf = (output) => output.split(/^(?=\[INFO\] --- |===== Failed tests of )/m);
const RUNS_JAVA_TESTS = /^\[INFO\] --- (?:surefire|failsafe):/;
const HAS_FAILURES = /^\[ERROR\] There are test failures/m;

/** What the Java tests end with when something is wrong with them that Maven was told to go on after. */
export const javaFailures = (output) => tasksOf(output).filter((part) => RUNS_JAVA_TESTS.test(part))
  .flatMap((part) => part.split("\n").filter((line) => /There are test failures|There was a timeout/.test(line)));

/** The files in which packages wrote the results of their tests. */
export const reportFiles = (output) =>
  [...output.matchAll(/JUNIT report written to (\/\S+\.xml)$/gm)].map(([, file]) => file);

/** The folder of the package that wrote this report. */
const folderOf = (file) => dirname(dirname(file)).replace(`${CHECKOUT}/`, "");

/** The failed tests of `results`, `[file, tests]` for each of reportFiles(), as Vitest prints them, with the folder. */
export function filedFailures(results) {
  const failed = results.flatMap(([file, tests]) => tests.filter(({ state }) => state === "failed" || state === "error")
    .map((one) => ` FAIL  ${folderOf(file)}: ${one.class} > ${one.method}\n${
      one.message}\n`));
  return failed.length > 0 ? `\n${FILED}\n\n${failed.join("\n")}` : "";
}

/** Each failed test in a part of the output, `{ name, text }`. The place of a test in its file is not in its name. */
function failuresIn(part) {
  const lines = part.split(/^\[ERROR\] There are test failures/m)[0].split("\n").map((line) => line.replace(MARK, ""));
  const found = lines.flatMap((line, at) => {
    const name = /^\s*FAIL\s+(\S.*?)\s*$/.exec(line)?.[1]
      ?? /^\s+\[\w+\] › (.*?)[\s─]*$/.exec(line)?.[1].replace(/:\d+:\d+(?= ›)/, "");
    return name ? [{ name, at }] : [];
  });
  return found.map(({ name, at }, i) => ({ name,
    text: lines.slice(at + 1, Math.min(at + 40, found[i + 1]?.at ?? Infinity)).join("\n").trim() }));
}

/**
 * The JavaScript tests that failed in a build that went on after them, `{ name, text }`, each with its module. What
 * failed without being told apart is one of them, for which isNamed() is false: an error outside of the tests, a
 * package that stopped before its tests, or something else than tests.
 */
export function scriptFailures(output) {
  const parts = tasksOf(output);
  const filed = parts.filter((part) => part.startsWith(FILED)).flatMap(failuresIn);
  const all = parts.filter((part) => HAS_FAILURES.test(part) && !RUNS_JAVA_TESTS.test(part)).flatMap((part) => {
    const module = /@ (\S+) ---/.exec(part)?.[1];
    const named = failuresIn(part);
    const explained = new Set(reportFiles(part).map(folderOf).filter((folder) =>
      filed.some(({ name }) => name.startsWith(`${folder}: `)))).size + (named.length > 0 ? 1 : 0);
    // Nx runs the tests of many packages, and only names these packages.
    const tasks = [...part.matchAll(/^\[ERROR\] - (\S+:\S+)$/gm)].map(([, task]) => task);
    const isUnclear = tasks.some((task) => !task.endsWith(":test")) || Math.max(tasks.length, 1) > explained;
    return [...named.map(({ name, text }) => ({ name: `${module}: ${name}`, text })),
      ...isUnclear || /Unhandled (Errors|Rejection)/.test(part) ? [{ name: `${UNKNOWN}${module}`,
        text: part.split("\n").filter((line) => line.startsWith("[ERROR]")).slice(-40).join("\n") }] : []];
  });
  const errors = filed.some(({ name }) => NO_TEST.test(name));
  return [...filed.filter(({ name }) => !NO_TEST.test(name)), ...all,
    ...errors ? [{ name: `${UNKNOWN}a package`, text: filed.filter(({ name }) => NO_TEST.test(name))
      .map(({ text }) => text).join("\n") }] : []];
}

/** What a title is written with for each of several cases: `%s`, `$name` or `${name}`. */
const FILLED = /%[a-z%#$]|\$\{[^}]*\}|\$[\w.]+/gi;

/** Does `title` name the test that has these `titles`, joined by Vitest: all of them, or the last ones? */
export function titleMatches(title, titles) {
  const words = title.split(FILLED).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return titles === title || new RegExp(`(^| > )${words.join(".*")}$`, "s").test(titles);
}

/** The titles of the tests that a change adds to a file. One that moved, or whose title was kept, is not new. */
export function newTitles({ added, removed }) {
  const titlesOf = (lines) => [...lines.join("\n").matchAll(
    /(?:(?<![\w$.])(?:it|test)(?:\.\w+)*(?:\([^"'`]*?\))?|^\s*\]\))\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/gm)]
    .map(([, , title]) => title.replace(/\\(.)/g, "$1"));
  const old = titlesOf(removed);
  return titlesOf(added).filter((title) => !old.includes(title));
}

/** Can a failure be the same as one of another build? Not when it was not told apart. */
export const isNamed = (name) => !name.startsWith(UNKNOWN);

/** The errors of the compiler and of the linter in the JavaScript of a build that failed; empty without any. */
export const sourceErrors = (output) => output.split("\n").map((line) => line.replace(MARK, ""))
  .filter((line) => /: error TS\d+: |^\s+\d+:\d+\s+error\s/.test(line)).slice(0, 40).join("\n");
