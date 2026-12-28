// One session that does the work of the Triage, Reproduce and Fix stages as it sees fit, when `oneSession` is on in
// factory/config.json. Its answer is cut into what each of these stages gives, so the checks, the reviews and the
// pages that follow are the same.
import { FIX_ANSWER } from "./fix.mjs";
import { startsAlone } from "./one-decision.mjs";
import { REPRODUCE_ANSWER } from "./reproduce.mjs";
import { NEEDS_ACCESS, object } from "./schema.mjs";
import { TRIAGE_ANSWER, refusalFromAnswer } from "./triage.mjs";
import { asData, brief, stageRules } from "./writing.mjs";

const without = ({ properties }, names) =>
  object(Object.fromEntries(Object.entries(properties).filter(([name]) => !names.includes(name))));

const ALL = object({
  outcome: { type: "string", enum: ["done", "blocked", "cannot"] },
  problem: brief,
  needsAccess: NEEDS_ACCESS,
  triage: without(TRIAGE_ANSWER, ["outcome", "needsAccess", "reply"]),
  reproduce: without(REPRODUCE_ANSWER, ["outcome", "problem", "needsAccess"]),
  fix: without(FIX_ANSWER, ["outcome", "problem", "needsAccess", "background", "picture", "tier", "proof", "replies"]),
});
/** Without `reproduce` and `fix`, it changed nothing: the operator decides first. */
export const SOLVE_ANSWER = { ...ALL, required: ["outcome", "problem", "needsAccess", "triage"] };

/** The answer as those of the three stages; `reproduce` and `fix` are undefined when it has them not. */
export function splitAnswer({ triage, reproduce, fix }) {
  const done = { outcome: "done", problem: "", needsAccess: [] };
  const { background, picture, tier } = triage;
  return { triage: { ...triage, outcome: "done", needsAccess: [], reply: "" },
    reproduce: reproduce && { ...done, ...reproduce },
    // The tests that prove the bug are checked as those that an operator asks for in place of the first ones.
    fix: fix && reproduce && { ...done, ...fix, background, picture, tier, proof: reproduce.tests, replies: [] } };
}

/**
 * Whether the session goes on to the tests and the fix once it knows what `triage` says: nobody has to decide
 * anything, and it can run the test of the bug. The other issues go through the stages.
 */
export const goesOn = (config, triage, noBrowser) => !refusalFromAnswer(triage, noBrowser)
  && startsAlone(config, triage) && triage.work === "bug" && !triage.failingCheck.needsUiTest;

/** `project`, `mentionedIn` and `operator` are those of triagePrompt(). */
export const solvePrompt = async (issue, project, mentionedIn = [], operator = "") =>
  `${await stageRules("solve", { and: "triage-answer" })}\n${asData({ issue, project, mentionedIn, operator })}`;
