// What the operator reads first about a fix, corrected once everything was checked: its author wrote it before.
import { expectedOf } from "./expected.mjs";
import { askedBefore } from "./review.mjs";
import { list, object, upTo } from "./schema.mjs";
import { shown } from "./show.mjs";
import { asData, stageRules } from "./writing.mjs";

const line = upTo(240);

export const SUM_ANSWER = object({
  effect: upTo(400), change: upTo(300), alike: upTo(400), ifWrong: upTo(300),
  watchOut: list(line, 3), notChecked: list(line, 3),
  checkable: { type: "boolean" },
  corrected: list(object({ said: line, why: line }), 6),
  advice: object({ decision: { type: "string", enum: ["merge", "correct", "ask"] }, why: upTo(400) }),
});

/** What is wrong without the fix of a run too, which another issue can correct. */
export const olderProblems = (data) => [...shown(data)?.old ?? [], ...(data.reviewer?.findings ?? [])
  .filter(({ severity, state }) => severity === "existing" && state === "open").map(({ title }) => title)];

/** All that is known of the fix of a run, from its record. */
export function sumFacts(data, { issue, checks }) {
  const { stages, reviewer = {}, review, talk } = data;
  const { fix: { result: { answer: fix } }, triage: { result: { answer: triaged } }, reproduce } = stages;
  const { views = [], tried } = shown(data) ?? {};
  const answerOf = (check) => check?.at && { answer: talk.said[check.at]?.text,
    onAnEarlierVersion: check.round !== review?.round };
  return {
    issue, written: { effect: fix.effect, change: fix.change, watchOut: fix.watchOut },
    forum: triaged.agreement, operatorAsked: askedBefore(review),
    author: { otherDefects: fix.otherDefects, noFunctionalTest: fix.noFunctionalTest },
    testsOfTheChange: reproduce.result.answer.tests, checks,
    expected: expectedOf({ stages }).map((text, i) =>
      ({ text, reviewer: reviewer.expected?.[i], tester: tried?.expected?.[i] })),
    reviewer: { covered: reviewer.covered, uses: reviewer.uses },
    pictures: views.map(({ title, look, foundBefore, foundAfter }) => ({ title, look, foundBefore, foundAfter })),
    tried: tried?.checks && { checks: tried.checks, angles: tried.angles, notTried: tried.notTried },
    checkedSince: answerOf(talk?.byItself), checkedForTheOperator: answerOf(talk?.looked),
    answeredByAuthor: tried?.wrong?.filter(({ reply }) => reply).map(({ title: sawWrong, reply: answer }) =>
      ({ sawWrong, answer })),
    olderProblems: olderProblems(data),
  };
}

/** What the session is asked, from sumFacts(). */
export const sumPrompt = async (facts) => `${await stageRules("sum")}\n${asData(facts)}`;

/** What is wrong with the answer, for its session to correct; undefined when it can be used. */
export const problemWithSum = ({ effect, change, advice }) =>
  effect.trim() && change.trim() && advice.why.trim() ? undefined
    : "`effect`, `change` and the `why` of `advice` cannot be empty.";

/** What the last reader would do in the operator's place, as the page says it; undefined when it did not say. */
export const adviceOf = ({ stages: { sum } }) => {
  const { failed, answer } = sum?.result ?? {};
  // One that failed left the text of an earlier fix.
  if (failed || !answer?.advice) return undefined;
  const { decision, why } = answer.advice;
  return { decision, why, text: `${{ merge: "Claude would merge it. ", correct: "Claude would correct it first. ",
    ask: "" }[decision]}${why}` };
};

/**
 * Whether Claude looked, for the operator, at what nobody had checked of the fix as it is now, and no session can check
 * what the summary written since still lists.
 */
export const isLookedAt = ({ talk, review, stages: { sum } }) =>
  Boolean(talk?.looked) && talk.looked.round === review?.round && !sum?.result?.answer?.checkable;

/** The message that asks for it, as the operator would write it. */
export const checkThem = (left) => `Check now what nobody checked, in a running XWiki for what shows there:\n\n${
  left.map((one) => `- ${one}`).join("\n")}\n\nFor each one, say what you did and what you saw, or why it cannot be `
  + "checked here. Compare also what the server logs with the fix and without it, above all when something fails. "
  + "When the code of the fix is wrong, propose how to correct it, and nothing else: what is told of the fix is "
  + "corrected from your answer.";

/** The message that asks for the issues of the `older` problems, as the operator would write it. */
export const issuesFor = (older) => `These problems are there without the fix too:\n\n${
  older.map((one) => `- ${one}`).join("\n")}\n\nPrepare the issues for those that nobody reported yet and that are `
  + "worth one, the most harmful first. What has the same cause goes in one issue. Check first, in the code or in a "
  + "running XWiki, what you are not sure of. Say which ones you leave out, and why, with the issue that has it.";

/** What is told of the fix of a run: what its author wrote, as corrected since. */
export function toldOf({ stages }) {
  const { answer } = stages.fix.result;
  const { effect, change, alike, ifWrong, watchOut, notChecked = [] } = stages.sum?.result?.answer ?? answer;
  return { ...answer, effect, change, alike, ifWrong, watchOut, notChecked };
}
