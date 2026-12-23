// The Reproduce stage: a test that fails today because of the bug. The session writes it; this script decides
// whether it counts, by running it in a sandbox where no session ever ran.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn, run } from "./sbx.mjs";

const text = { type: "string" };
const brief = { type: "string", maxLength: 160 };
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const REPRODUCE_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "not reproducible"] },
  // What the operator reads first. The other texts are the evidence, shown on demand.
  problem: brief,
  scenario: brief,
  result: brief,
  watchOut: { type: "array", items: brief, maxItems: 3 },
  tests: { type: "array", items: object({ module: text, class: text, method: text }) },
  why: text,
  laterChanges: text,
  needsAccess: { type: "array", items: object({ site: text, why: text }) },
});

const MODULE = /^(?!-)[\w.-]+(\/[\w.-]+)*$/;
const CLASS = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*(\$\w+)*$/;
const METHOD = /^[A-Za-z_]\w*$/;

/** Why the answer and the files it changed cannot be a reproduction; undefined when they can. */
export function problemWithFiles(answer, files) {
  if (answer.tests.length === 0) return "You named no test.";
  for (const { module, class: name, method } of answer.tests) {
    if (!MODULE.test(module) || module.split("/").includes("..")) return `Not a module's folder: ${module}`;
    if (!CLASS.test(name)) return `Not a full class name: ${name}`;
    if (!METHOD.test(method)) return `Not a method name: ${method}`;
  }
  if (files.length === 0) return "You changed no file.";
  const outside = files.filter(({ path }) => !/(^|\/)src\/test\//.test(path) && !/(^|\/)pom\.xml$/.test(path));
  if (outside.length > 0) {
    return `Only tests can change in this stage, not ${outside.map(({ path }) => path).join(", ")}.`;
  }
  const deleted = files.filter(({ status }) => status === "D");
  if (deleted.length > 0) return `Delete no file: ${deleted.map(({ path }) => path).join(", ")}.`;
  return undefined;
}

const ENTITIES = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const unescape = (value) => value.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) => {
  if (name) return ENTITIES[name] ?? all;
  const code = decimal ? Number(decimal) : parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
const attribute = (tag, name) => unescape(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");

/**
 * Reads Surefire's XML reports. `state` is `passed`, `failed` (an assertion that does not hold), `error` (anything
 * else that was thrown) or `skipped`.
 */
export function readReports(xml) {
  // What a test printed can look like a report.
  const clean = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const cases = clean.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g);
  return [...cases].map(([, tag, body]) => {
    const found = /<(failure|error|skipped)\b((?:[^>"]|"[^"]*")*)>/.exec(body ?? "");
    return {
      class: attribute(tag, "classname"),
      method: attribute(tag, "name"),
      state: { failure: "failed", error: "error", skipped: "skipped" }[found?.[1]] ?? "passed",
      type: attribute(found?.[2] ?? "", "type"),
      message: attribute(found?.[2] ?? "", "message"),
    };
  });
}

/** Is `result` of the test method `test`, or of one of its parameter sets? */
const isOf = (test, result) => result.class === test.class
  && (result.method === test.method || /^[({[]/.test(result.method.slice(test.method.length)))
  && result.method.startsWith(test.method);

const named = ({ class: name, method }) => `${name}#${method}`;

/**
 * Judges a build of the unfixed code with the new tests, whose test failures do not stop Maven. Resolves to
 * `{ failures }` when every named test fails on an assertion and nothing else fails, or to `{ problem }`.
 */
export function judgeRed(tests, { code, reports, output }) {
  const errors = output.split("\n").filter((line) => line.startsWith("[ERROR]")).slice(0, 30).join("\n");
  const failures = [];
  for (const test of tests) {
    const results = reports.filter((result) => isOf(test, result));
    if (results.length === 0) return { problem: `${named(test)} did not run.\n${errors}`.trim() };
    const error = results.find(({ state }) => state === "error");
    if (error) {
      return { problem: `${named(test)} stops on an error, not on an assertion that shows the bug: `
        + `${error.type}: ${error.message}` };
    }
    const failed = results.find(({ state }) => state === "failed");
    if (!failed) return { problem: `${named(test)} does not fail on today's code: it ${results[0].state}.` };
    failures.push({ test: named(test), message: failed.message });
  }
  const others = reports.filter((result) => ["failed", "error"].includes(result.state)
    && !tests.some((test) => isOf(test, result)));
  if (others.length > 0) return { problem: `Other tests fail too: ${others.map(named).join(", ")}.` };
  if (code !== 0) return { problem: `The tests fail as they should, but the build has another error.\n${errors}` };
  return { failures };
}

/** Runs Maven in the check's sandbox, and reads the exit code and the reports outside it. */
async function build(name, modules, options, runner) {
  const { code, stdout } = await execIn(name, `
    . "$HOME/env.sh"
    cd "$1"
    modules="$2"
    shift 2
    exec mvn clean verify -B -ntp -Plegacy -Dmaven.test.failure.ignore=true -pl "$modules" -am "$@"`,
  { args: [CHECKOUT, modules.join(","), ...options], timeout: 1_200_000 }, runner);
  const reports = await execIn(name, `
    cd "$1"
    find . -path '*/target/surefire-reports/TEST-*.xml' -exec cat {} +`, { args: [CHECKOUT] }, runner);
  if (reports.code !== 0) throw new Error(`The test reports could not be read: ${reports.stderr.trim()}`);
  return { code, output: stdout.toString(), reports: readReports(reports.stdout.toString()) };
}

/**
 * Runs the new tests on the unfixed code, in the sandbox `name`: first with all the others of their modules,
 * then alone, since a test that fails only sometimes proves nothing.
 */
export async function checkRed(name, tests, runner = run) {
  const modules = [...new Set(tests.map(({ module }) => module))];
  const all = await build(name, modules, [], runner);
  const first = judgeRed(tests, all);
  if (first.problem) return { ...first, log: all.output };
  const only = tests.map(({ class: name_, method }) => `${name_}#${method}`).join(",");
  const alone = await build(name, modules, [`-Dtest=${only}`, "-Dsurefire.failIfNoSpecifiedTests=false"], runner);
  const second = judgeRed(tests, alone);
  const log = `${all.output}\n\n===== Alone =====\n\n${alone.output}`;
  return second.problem ? { problem: `On a second run, alone: ${second.problem}`, log } : { ...second, log };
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

export async function reproducePrompt(issue, triage) {
  const rules = await readFile(new URL("../stages/reproduce.md", import.meta.url), "utf8");
  // The issue cannot close its own block: it cannot know the marker.
  const marker = `DATA-${randomUUID()}`;
  return `${rules}\n${marker}\n${JSON.stringify({ issue, triage }, null, 2)}\n${marker}\n`;
}
