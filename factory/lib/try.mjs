// The Manual test stage: a session that has not seen the code uses XWiki with the fix, as its users do, and says what
// is wrong. It works in the sandbox of the screenshots, once they are taken.
import { SEEN, problemWithFound } from "./expected.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn } from "./sbx.mjs";
import { NEEDS_ACCESS, object } from "./schema.mjs";
import { oneLine } from "./terminal.mjs";
import { asData, brief, stageRules } from "./writing.mjs";

/** The ways to use a page that a tester forgets, each of which breaks by itself. */
const ANGLES = { rights: "few rights", language: "another language", narrow: "a narrow screen",
  accessibility: "the keyboard and WCAG", subwiki: "a subwiki", older: "older content",
  failure: "an action that fails" };

export const TRY_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  expected: SEEN,
  checks: { type: "array", maxItems: 20, items: object({
    what: { type: "string", maxLength: 120 }, before: { type: "string", maxLength: 160 },
    after: { type: "string", maxLength: 160 }, change: { type: "string", enum: ["asked", "other", "none"] },
    result: { type: "string", enum: ["right", "wrong"] } }) },
  wrong: { type: "array", maxItems: 5, items: object({
    cause: { type: "string", enum: ["fix", "before"] }, title: { type: "string", maxLength: 120 },
    what: brief, steps: { type: "string", maxLength: 800 },
    picture: { type: "string", pattern: "^(tried-[a-z0-9-]{1,30}\\.png)?$" } }) },
  angles: object(Object.fromEntries(Object.keys(ANGLES).map((angle) =>
    [angle, object({ how: { type: "string", enum: ["ran", "notConcerned", "notChecked"] }, why: brief })]))),
  notTried: { type: "array", maxItems: 5, items: brief },
  needsAccess: NEEDS_ACCESS,
});

/** What the session is asked: what the users get, and nothing about the code. `earlier` is what one before it did. */
export async function tryPrompt({ issue, fix, expected, sites, earlier }) {
  const { background, effect, watchOut } = fix;
  return `${await stageRules("try")}\n${sites}\n\n${
    asData({ issue, fix: { background, effect, watchOut }, expected, earlier })}`;
}

/** Removes the code from the sandbox `name`, with what the session of the screenshots said of it. */
export async function hideCode(name, runner) {
  const { code, stderr } = await execIn(name, `
    find "$1" -mindepth 1 -delete && rm -rf "$HOME/built" "$HOME/.claude/projects"`, { args: [CHECKOUT] }, runner);
  if (code !== 0) throw new Error(`The code could not be removed: ${oneLine(stderr)}`);
}

export const picturesTried = ({ wrong }) => [...new Set(wrong.map(({ picture }) => picture).filter(Boolean))];

/**
 * What is wrong with an answer on what is `expected`, whose `pictures` were taken from the sandbox; undefined when it
 * can be used.
 */
export function problemWithTry(answer, pictures, expected = []) {
  if (answer.checks.length + expected.length === 0) return "`checks` does not say what you tried.";
  const unsaid = problemWithFound(expected, answer.expected);
  if (unsaid) return unsaid;
  const silent = Object.entries(answer.angles ?? {}).filter(([, { why }]) => !why.trim()).map(([angle]) => angle);
  if (silent.length > 0) return `\`angles\` does not say what you saw, or why not, for: ${silent.join(", ")}.`;
  const same = answer.checks.find(({ change, before, after }) => change !== "none"
    && (!before.trim() || !after.trim() || before.trim() === after.trim()));
  if (same) return `\`before\` and \`after\` do not say what changes in this: ${oneLine(same.what)}`;
  const broken = answer.expected?.findIndex(({ holds, how }) => how !== "notChecked" && !holds) ?? -1;
  if (broken >= 0 && answer.wrong.length === 0) {
    return `\`wrong\` does not say what is wrong with this, which was expected: ${expected[broken]}`;
  }
  const wrong = answer.checks.find(({ result }) => result === "wrong");
  if (wrong && answer.wrong.length === 0) {
    return `\`wrong\` does not say what is wrong with this: ${oneLine(wrong.what)}`;
  }
  const missing = picturesTried(answer).find((file) => !pictures[file]);
  if (missing) return `There is no PNG picture of less than 3 MB in \`~/shots/${missing}\`.`;
  const vague = answer.wrong.find(({ steps }) => !steps.trim());
  return vague && `\`steps\` does not say how to see this: ${oneLine(vague.title)}`;
}

/** What was tried and seen, in one text. An older version of the factory kept it all in `what`. */
export function describeCheck({ what, before, after, change }) {
  if (after === undefined) return what;
  const now = [what.replace(/[.:]?$/, ":"), after].join(" ").trim();
  return change === "none" ? now : `${now} Without the fix: ${before}`;
}

/** From what other angles the fix was `tried`: `{ name, how, why }`; none when an older version of the factory did. */
export const anglesOf = (tried) => Object.entries(tried?.angles ?? {})
  .map(([angle, found]) => ({ name: ANGLES[angle], ...found }));

/** What changes for users that the issue does not ask for, from what was `tried`. */
export const notAsked = (tried) => tried?.checks?.filter(({ change }) => change === "other") ?? [];

/** What is wrong, in one text that its author can act on. */
export const describeWrong = ({ title, what, steps }) => `${title} ${what} To see it: ${steps}`;
