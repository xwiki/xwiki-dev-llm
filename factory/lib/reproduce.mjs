// The Reproduce stage: a test that fails today because of the bug. The session writes it; this script decides
// whether it counts, by running it in a sandbox where no session ever ran.
import { randomUUID } from "node:crypto";
import { MODULE, isOf, maven, named } from "./maven.mjs";
import { only } from "./modules.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { weakened } from "./verify.mjs";
import { brief, stageRules } from "./writing.mjs";

const text = { type: "string" };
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
  return files.map(weakened).find(Boolean);
}

/**
 * Judges a build of the unfixed code with the new tests, whose test failures do not stop Maven. Resolves to
 * `{ failures }` when every named test fails on an assertion and nothing else fails, or to `{ problem }`. The tests of
 * `others`, whole classes when they have no method, may fail too: they are judged elsewhere.
 */
export function judgeRed(tests, { code, reports, output }, others = []) {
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
    if (!failed) {
      const [{ state }] = results;
      return { problem: `${named(test)} does not fail on today's code: it ${state}.`, passed: state === "passed" };
    }
    failures.push({ test: named(test), message: failed.message });
  }
  const unexpected = reports.filter((result) => ["failed", "error"].includes(result.state)
    && ![...tests, ...others].some((test) => test.method ? isOf(test, result) : test.class === result.class));
  if (unexpected.length > 0) return { problem: `Other tests fail too: ${unexpected.map(named).join(", ")}.` };
  if (code !== 0) return { problem: `The tests fail as they should, but the build has another error.\n${errors}` };
  return { failures };
}

/**
 * Runs the new tests on the unfixed code, in the sandbox `name`: first with all the others of their modules,
 * then alone, since a test that fails only sometimes proves nothing.
 */
export async function checkRed(name, tests, { others = [], alone = false } = {}, runner = run) {
  const modules = [...new Set(tests.map(({ module }) => module))];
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
  const rules = await stageRules("reproduce");
  // The issue cannot close its own block: it cannot know the marker.
  const marker = `DATA-${randomUUID()}`;
  return `${rules}\n${marker}\n${JSON.stringify({ issue, triage }, null, 2)}\n${marker}\n`;
}
