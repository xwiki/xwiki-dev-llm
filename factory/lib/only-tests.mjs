// An issue that asks for a test: nothing is wrong today, so no test can fail on the code as it is. The session also
// makes a deliberate mistake in the code, which no test catches so far. That code then stands for the "unfixed" one:
// the new tests must fail there, alone, and everything must pass without the mistake, which goes nowhere else.
import { asData } from "./learn.mjs";
import { isPom, isTest } from "./paths.mjs";
import { isHigh } from "./plan.mjs";
import { stageRules } from "./writing.mjs";

/** The file of the run that has the mistake. */
export const MISTAKE = "mistake.patch";
const MAX_LINES = 15;
/** What the factory checked of the new tests, for the operator. */
export const CAUGHT = "With a deliberate mistake in the code, each new test fails, and every other test of its "
  + "module that passes without it still passes.";

/** Whether the issue of the run asks for tests only, as the Triage says. */
export const onlyTests = ({ stages }) => stages?.triage?.result?.answer?.work === "test";

/** Why the Triage cannot say so of an issue of this `tier`; undefined when it can. */
export const problemWithWork = (work, tier) => work === "test" && isHigh(tier)
  ? "An issue that only asks for tests changes no other code: its `tier` is `low`, without `kinds`. When other code "
    + "must change, `work` is `bug`." : undefined;

const ofTests = ({ path }) => isTest(path) || isPom(path);

/** The `changes` of the session: its tests, and the mistake. */
export const splitMistake = (changes) =>
  ({ tests: changes.filter(ofTests), mistake: changes.filter((change) => !ofTests(change)) });

/** Why these changes cannot be the mistake; undefined when they can. */
export function problemWithMistake(mistake) {
  if (mistake.length === 0) return "Leave the deliberate mistake in the code, outside the tests: without it, nothing "
    + "shows that your test catches anything.";
  const odd = mistake.find(({ path, status }) => status !== "M" || !/(^|\/)src\/main\//.test(path));
  if (odd) return `The mistake is made in an existing file under \`src/main/\`, not in \`${odd.path}\`.`;
  const lines = mistake.reduce((sum, { added, removed }) => sum + Math.max(added.length, removed.length), 0);
  return lines > MAX_LINES ? `The mistake changes ${lines} lines. Make one that a developer could make unseen, of ${
    MAX_LINES} lines at most.` : undefined;
}

/** What the stages after the test get in place of the answer of the Fix stage, which has nothing to do. */
export const asFix = ({ answer: { scenario, result, watchOut, why }, checked }, { background, picture, tier }) => ({
  attempts: 0, refusals: [], result: { checked, answer: { outcome: "done", problem: "", background, picture,
    change: scenario, effect: result, watchOut, tier, approach: why, changedTests: [], guards: [],
    functionalTests: [], noFunctionalTest: "", otherDefects: "", affects: "", design: "", replies: [],
    needsAccess: [] } } });

export const onlyTestsPrompt = async (issue, triage) =>
  `${await stageRules("only-tests")}\n${asData({ issue, triage })}`;
