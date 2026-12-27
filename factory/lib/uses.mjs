// What else works with what a fix touches: the reviewer names it, and the factory runs the functional tests that cover
// it, as a fix that breaks another feature passes its own tests.
import { list, object, text } from "./schema.mjs";
import { problemWithSelected } from "./verify.mjs";
import { brief } from "./writing.mjs";

export const USES = list(object({ who: brief, test: object({ module: text, select: text }),
  how: { type: "string", enum: ["ran", "read", "notChecked"] }, why: brief }), 6);

const idOf = ({ module, select }) => `${module} ${select}`;
const named = (uses) => uses.map(({ test }) => test).filter(({ select }) => select);

/** Why the tests that the reviewer names cannot run; undefined when they can. `exist` says it of their names. */
export async function problemWithUses(uses = [], exist) {
  const tests = named(uses);
  const problem = problemWithSelected(tests) ?? (tests.length > 0 ? await exist(tests) : undefined);
  return problem && `In \`uses\`: ${problem} Leave \`module\` and \`select\` empty when no functional test covers it.`;
}

/** The functional tests to run for them, at most `most`, without those that ran with the fix. */
export function testsOfUses({ reviewer, stages }, most) {
  const own = stages.fix.result.answer.functionalTests.map(idOf);
  const tests = new Map(named(reviewer?.uses ?? []).map((test) => [idOf(test), test]));
  return [...tests.values()].filter((test) => !own.includes(idOf(test))).slice(0, most);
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

/** What else uses what the fix of a run touches, what is wrong first: `{ who, tone, how, why, test }`. */
export function usesOf({ reviewer, stages }) {
  const own = stages.fix?.result;
  const covered = (own?.answer?.functionalTests ?? []).filter(({ select }) => !own.checked?.notRun?.includes(select));
  const results = stages.uses?.result?.tests ?? [];
  const all = (reviewer?.uses ?? []).map(({ who, test, how, why }) => {
    const result = test.select && (results.find((one) => idOf(one) === idOf(test))
      ?? (covered.some((one) => idOf(one) === idOf(test)) ? { state: "passed" } : undefined));
    const said = RESULTS[result ? result.state : how];
    return { who, ...said, test: result ? test.select : undefined,
      why: result?.text ? `${why}\n\n${result.text}` : why };
  });
  return ["wrong", "unknown", "right"].flatMap((tone) => all.filter((one) => one.tone === tone));
}

/** What broke, for the session that wrote the fix. */
export const brokenUses = ({ stages }) =>
  (stages.uses?.result?.tests ?? []).filter(({ state }) => state === "broken").map(({ text: said }) => said);

/** The functional tests of other features that pass with the fix, and what the factory says of them. */
export const passedUses = ({ stages }) => (stages.uses?.result?.tests ?? []).filter(({ state }) => state === "passed")
  .map(({ module, select }) => ({ module, select }));
export const checksOfUses = ({ stages }) => (stages.uses?.result?.tests ?? []).map(({ text: said }) => said);
