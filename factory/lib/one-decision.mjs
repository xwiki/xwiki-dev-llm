// When a single decision of the operator is enough: they see the finished fix with its proof, and the factory then
// publishes it, merges it once its checks pass, and closes the issue. What is not usual still gets a full review.
import { hasNoIssue } from "./no-issue.mjs";
import { expectations } from "./expected.mjs";
import { isReleased } from "./paths.mjs";
import { isFeature } from "./feature.mjs";
import { isHigh, isRisky } from "./plan.mjs";
import { buildFiles } from "./review.mjs";
import { openFindings } from "./reviewer.mjs";
import { shown } from "./show.mjs";
import { notAsked } from "./try.mjs";
import { notRunOf, usesOf } from "./uses.mjs";
import { silencedBy, silencedByOperator } from "./verify.mjs";

/** Whether the work can start without asking, from what the Triage says. */
export const startsAlone = ({ oneDecision }, { work, tier, agreement, waitFor }) =>
  Boolean(oneDecision) && work !== "feature" && !isHigh(tier) && !agreement.recommended && !waitFor;

const RATIO = /^\s*<xwiki\.jacoco\.instructionRatio>([\d.]+)<\/xwiki\.jacoco\.instructionRatio>\s*$/;
const ratioIn = (lines) => lines.length === 1 ? Number(RATIO.exec(lines[0])?.[1]) : NaN;
// A module that only the tests use, of the same project or of one that is released with it.
const TEST_MODULE = new RegExp("^(<dependency><groupId>org\\.xwiki\\.[\\w.]+</groupId><artifactId>[\\w.-]+</artifactId>"
  + "<version>\\$\\{(?:project|commons|rendering|platform)\\.version}</version>(<type>(?:test-jar|pom)</type>)?"
  + "<scope>test</scope>(<type>(?:test-jar|pom)</type>)?"
  + "</dependency>)*$");
/**
 * Whether what changes in the file only comes with the tests of the fix: a higher test coverage to reach, and modules
 * of XWiki that only the tests use, each with a comment or not. Anything else makes it false.
 */
const onlyForTests = ({ added, removed }) => {
  const ratios = added.filter((line) => RATIO.test(line));
  const rest = added.filter((line) => !RATIO.test(line))
    .map((line) => line.trim().replace(/^<!--(?:(?!--).)*-->$/, "")).join("");
  if (ratios.length + removed.length > 0 && !(ratioIn(ratios) > ratioIn(removed))) return false;
  return added.length > 0 && TEST_MODULE.test(rest);
};

/**
 * The lines that are only a comment, by type of file. A wiki page can have a list, which starts with a star too. Any
 * other line counts, such as one inside a comment of an XML file: a count that is too high only asks for more review.
 */
const COMMENTS = [
  [/\.(java|aj|js|mjs|ts|tsx|vue|css|less|scss)$/, /^\s*(\/\/|\/\*(?!.*\*\/.*\S)|\*\/\s*$|\*(\s[^{]*)?$)/],
  [/\.(xml|vm|html)$/, /^\s*(##|<!--.*-->\s*$)/],
  [/\.properties$/, /^\s*#/],
];
const linesOfCode = (path, lines) => {
  const [, comment] = COMMENTS.find(([type]) => type.test(path)) ?? [];
  return lines.filter((line) => line.trim() !== "" && !comment?.test(line));
};
export const codeIn = (path, lines) => linesOfCode(path, lines).length;

/** How many lines of code outside the tests the `changes` of a fix make, which is what the operator reads. */
export const codeSize = (changes) => changes.filter((one) => isReleased(one.path) && !onlyForTests(one))
  .reduce((sum, { path, added, removed }) => sum + codeIn(path, [...added, ...removed]), 0);

/**
 * Whether each line of code of a test is still there, in another place perhaps. What is expected can be on a line of
 * its own, or come from a value set above: any line that is gone can be part of a check, but for an import.
 */
export const keepsChecks = ({ path, added, removed }) => {
  const now = new Set(added.map((line) => line.trim()));
  return linesOfCode(path, removed).every((line) => /^import /.test(line) || now.has(line.trim()));
};

/**
 * Why the operator should review the fix in full, from the `changes` it makes; empty when one decision is enough. A
 * `silent` fix changes nothing in what runs.
 */
export function whyLook({ oneDecision }, data, changes, silent = false) {
  const own = changes.filter((one) => !onlyForTests(one));
  const lines = codeSize(changes);
  const show = shown(data);
  const expects = (mark) => expectations(data, show?.tried).some((one) => one.mark === mark);
  return [
    // What is wrong comes first, then what nobody could check.
    [data.reviewer?.proof?.matches === false, "The reviewer doubts that the test shows the reported bug."],
    [openFindings(data.reviewer?.findings ?? []).some(({ severity }) => severity === "important"),
      "The reviewer found something important that is not corrected."],
    [expects("wrong"), "Something that was expected is not true with it."],
    [usesOf(data).some(({ tone }) => tone === "wrong"), "It breaks another feature."],
    [show?.wrong.length > 0, "Something still looks wrong with the fix in XWiki."],
    [expects("unknown"), "Something that was expected could not be checked."],
    [usesOf(data).some(({ tone }) => tone === "unknown"), "Something else that uses it could not be checked."],
    [notRunOf(data).length > 0, "A functional test that covers it could not run."],
    [data.stages.try?.result?.failed, "It could not be tried in a running XWiki."],
    [show?.failed, "Users may see the change, and no screenshot of it could be taken."],
    [isRisky(data) && !silent, "It is a high-risk change."],
    [isFeature(data) && !hasNoIssue(data), "It is something new."],
    [hasNoIssue(data) && isFeature(data) && !data.stages.fix.result.checked.proven && !silent,
      "No test proves this change: none fails without it, as one does for a fix. Its code is worth reading."],
    [data.stages.triage.result.answer.agreement.recommended, "A proposal on the forum is recommended first."],
    ...changes.filter(({ path, status, grows, adds }) =>
      !silent && !isReleased(path) && status === "M" && !grows && !adds)
      .map((one) => [true, `It changes an existing test, \`${one.path.split("/").at(-1)}\`${
        keepsChecks(one) ? ", and keeps all its checks" : ""}.`]),
    ...changes.flatMap(({ path, added }) => added.flatMap((line) => silencedBy(line) ?? [])
      .filter((rule) => !silencedByOperator(data).includes(rule))
      .map((rule) => [true, `It silences the rule \`${rule}\` of the code analysis in \`${
        path.split("/").at(-1)}\`. The reason is in the comment above it.`])),
    [buildFiles(own).length > 0, "It changes how the project is built."],
    [lines > oneDecision.codeLines, `It changes ${lines} lines of code outside the tests.`],
    [notAsked(show?.tried).length > 0, `It changes something that the ${
      hasNoIssue(data) ? "pull request does not tell" : "issue does not ask for"}.`],
    [data.respond?.replies?.length > 0 && !data.respond.easy, "It comes with replies to people, under your name."],
  ].filter(([applies]) => applies).map(([, why]) => why);
}

const KEPT = /^It changes an existing test, (`[^`]+`), and keeps all its checks\.$/;
/** The reasons of whyLook() as the operator reads them: the tests that keep all their checks are one line. */
export function toRead(look) {
  const kept = look?.filter((why) => KEPT.test(why)) ?? [];
  if (kept.length < 2) return look;
  const all = `It changes ${kept.length} existing tests, and keeps all their checks: ${
    kept.map((why) => KEPT.exec(why)[1]).join(", ")}.`;
  return look.flatMap((why) => why === kept[0] ? [all] : kept.includes(why) ? [] : [why]);
}

/** Whether the operator let the factory merge the fix that is approved now. */
export const mayMerge = ({ review }) => Boolean(review?.approved?.merge);
/** Whether they read all that goes out with it: it is not asked again. */
export const maySend = ({ review }) => Boolean(review?.approved?.merge || review?.approved?.send);
