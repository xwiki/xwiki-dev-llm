// When a single decision of the operator is enough: they see the finished fix with its proof, and the factory then
// publishes it, merges it once its checks pass, and closes the issue. What is not usual still gets a full review.
import { isReleased } from "./paths.mjs";
import { hasPlan, isHigh } from "./plan.mjs";
import { buildFiles } from "./review.mjs";
import { openFindings } from "./reviewer.mjs";
import { shown } from "./show.mjs";

/** Whether the work can start without asking, from what the Triage says. */
export const startsAlone = ({ oneDecision }, { tier, agreement }) =>
  Boolean(oneDecision) && !isHigh(tier) && !agreement.recommended;

const RATIO = /^\s*<xwiki\.jacoco\.instructionRatio>([\d.]+)<\/xwiki\.jacoco\.instructionRatio>\s*$/;
const ratioIn = (lines) => lines.length === 1 ? Number(RATIO.exec(lines[0])?.[1]) : NaN;
/** Whether all that changes in the file is a higher test coverage to reach, as when a fix comes with its tests. */
const onlyCoversMore = ({ added, removed }) => ratioIn(added) > ratioIn(removed);

/**
 * The lines that are only a comment, by type of file. A wiki page can have a list, which starts with a star too. Any
 * other line counts, such as one inside a comment of an XML file: a count that is too high only asks for more review.
 */
const COMMENTS = [
  [/\.(java|aj|js|mjs|ts|tsx|vue|css|less|scss)$/, /^\s*(\/\/|\/\*(?!.*\*\/.*\S)|\*\/\s*$|\*(\s[^{]*)?$)/],
  [/\.(xml|vm|html)$/, /^\s*(##|<!--.*-->\s*$)/],
  [/\.properties$/, /^\s*#/],
];
const codeIn = ({ path, added, removed }) => {
  const [, comment] = COMMENTS.find(([type]) => type.test(path)) ?? [];
  return [...added, ...removed].filter((line) => line.trim() !== "" && !comment?.test(line)).length;
};

/** Why the operator should review the fix in full, from the `changes` it makes; empty when one decision is enough. */
export function whyLook({ oneDecision }, data, changes) {
  const lines = changes.filter(({ path }) => isReleased(path))
    .reduce((sum, one) => sum + codeIn(one), 0);
  const show = shown(data);
  return [
    [hasPlan(data), "It is a high-risk change."],
    [data.stages.triage.result.answer.agreement.recommended, "A proposal on the forum is recommended first."],
    [data.reviewer?.proof?.matches === false, "The reviewer doubts that the test shows the reported bug."],
    [openFindings(data.reviewer?.findings ?? []).some(({ severity }) => severity === "important"),
      "The reviewer found something important that is not corrected."],
    [changes.some(({ path, status, grows }) => !isReleased(path) && status === "M" && !grows),
      "It changes an existing test."],
    [buildFiles(changes.filter((one) => !onlyCoversMore(one))).length > 0, "It changes how the project is built."],
    [lines > oneDecision.codeLines, `It changes ${lines} lines of code outside the tests.`],
    [show?.failed, "Users may see the change, and no screenshot of it could be taken."],
    [show?.wrong.length > 0, "Something still looks wrong with the fix in XWiki."],
    [data.respond?.replies?.length > 0, "It comes with replies to people, under your name."],
    [data.stages.fix.result.checked?.notRun?.length > 0, "A functional test that covers it could not run."],
  ].filter(([applies]) => applies).map(([, why]) => why);
}

/** Whether the operator let the factory merge the fix that is approved now. */
export const mayMerge = ({ review }) => Boolean(review?.approved?.merge);
