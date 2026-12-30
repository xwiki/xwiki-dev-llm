// What else works with what a fix touches: the reviewer names it, and the factory runs the functional tests that cover
// it, as a fix that breaks another feature passes its own tests.
import { list, object, text } from "./schema.mjs";
import { problemWithSelected } from "./verify.mjs";
import { brief } from "./writing.mjs";

export const USES = list(object({ who: brief, test: object({ module: text, select: text }),
  how: { type: "string", enum: ["ran", "read", "notChecked"] }, why: brief }), 6);

export const idOf = ({ module, select }) => `${module} ${select}`;
const named = (uses) => uses.map(({ test }) => test).filter(({ select }) => select);

/** Why the tests that the reviewer names cannot run; undefined when they can. `exist` says it of their names. */
export async function problemWithUses(uses = [], exist) {
  const tests = named(uses);
  const problem = problemWithSelected(tests) ?? (tests.length > 0 ? await exist(tests) : undefined);
  return problem && `In \`uses\`: ${problem} Leave \`module\` and \`select\` empty when no functional test covers it.`;
}

const isNotRun = ({ checked }) => ({ select }) => Boolean(checked?.notRun?.includes(select));

/**
 * The functional tests to run for them, at most `most`, without those that ran with the fix. Those of the fix that
 * could not run come first: what they missed may be there now.
 */
export function testsOfUses({ reviewer, stages }, most) {
  const { result } = stages.fix;
  const own = result.answer.functionalTests.map(({ module, select }) => ({ module, select }));
  const tests = new Map(named(reviewer?.uses ?? []).map((test) => [idOf(test), test]));
  return [...own.filter(isNotRun(result)),
    ...[...tests.values()].filter((test) => !own.map(idOf).includes(idOf(test))).slice(0, most)];
}

/**
 * Moves to what was checked of the fix its own tests that could not run before, and that say now that it is right. What
 * was said of those tried again goes away.
 */
export function settleOwn({ stages: { fix: { result }, uses } }) {
  const { tests } = uses.result;
  const retried = tests.filter(isNotRun(result));
  if (retried.length === 0) return;
  const settled = retried.filter(({ state }) => ["passed", "before"].includes(state));
  uses.result.tests = tests.filter((test) => !settled.includes(test));
  const { checked } = result;
  checked.notRun = checked.notRun.filter((select) => !settled.some((test) => test.select === select));
  const red = settled.filter(({ state }) => state === "before").map(({ select }) => select);
  if (red.length > 0) checked.red = [...checked.red ?? [], ...red];
  const isOld = (one) => retried.some(({ select }) =>
    [" ", ":"].some((next) => one.startsWith(`Functional test ${select}${next}`)));
  checked.checks = [...checked.checks.filter((one) => !isOld(one)), ...settled.map(({ text: said }) => said)];
}

const RESULTS = {
  passed: { tone: "right", how: "Its functional test passes" },
  broken: { tone: "wrong", how: "Broken by the fix" },
  before: { tone: "right", how: "Its functional test fails in the same way without the fix" },
  notRun: { tone: "unknown", how: "Its functional test could not run" },
  read: { tone: "right", how: "By reading the code" },
  ran: { tone: "right", how: "By running it" },
  notChecked: { tone: "unknown", how: "Not checked" },
};

/**
 * What else uses what the fix of a run touches, what is wrong first: `{ who, tone, how, why, test, passed }`, where
 * `passed` tells that its functional test shows that it still works. A test of the fix itself that could not run in its
 * checks, and that it then breaks, is one too.
 */
export function usesOf({ reviewer, stages }) {
  const own = stages.fix?.result;
  const covered = (own?.answer?.functionalTests ?? []).filter(({ select }) => !own.checked?.notRun?.includes(select));
  const stateOf = ({ select }) => own.checked?.red?.includes(select) ? "before" : "passed";
  const results = stages.uses?.result?.tests ?? [];
  const isNamed = (test) => named(reviewer?.uses ?? []).some((one) => idOf(one) === idOf(test));
  const others = results.filter((test) => test.state === "broken" && !isNamed(test))
    .map(({ select, text: why }) => ({ who: "What a test of the fix does", ...RESULTS.broken, test: select, why }));
  const all = (reviewer?.uses ?? []).map(({ who, test, how, why }) => {
    const result = test.select && (results.find((one) => idOf(one) === idOf(test))
      ?? (covered.some((one) => idOf(one) === idOf(test)) ? { state: stateOf(test) } : undefined));
    const said = RESULTS[result ? result.state : how];
    return { who, ...said, test: result ? test.select : undefined, passed: result?.state === "passed",
      why: result?.text ? `${why}\n\n${result.text}` : why };
  });
  return ["wrong", "unknown", "right"].flatMap((tone) => [...others, ...all].filter((one) => one.tone === tone));
}

/** The functional tests of the fix that could not run, in its checks nor after. */
export const notRunOf = ({ stages }) => (stages.fix?.result?.checked?.notRun ?? [])
  .filter((select) => !stages.uses?.result?.tests.some((one) => one.select === select && one.state === "broken"));

/** What broke, for the session that wrote the fix. */
export const brokenUses = ({ stages }) =>
  (stages.uses?.result?.tests ?? []).filter(({ state }) => state === "broken").map(({ text: said }) => said);

/** The functional tests of other features that pass with the fix, and what the factory says of them. */
export const passedUses = ({ stages }) => (stages.uses?.result?.tests ?? []).filter(({ state }) => state === "passed")
  .map(({ module, select }) => ({ module, select }));
export const checksOfUses = ({ stages }) => (stages.uses?.result?.tests ?? []).map(({ text: said }) => said);
