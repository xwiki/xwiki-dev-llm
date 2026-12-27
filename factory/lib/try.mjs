// The Manual test stage: a session that has not seen the code uses XWiki with the fix, as its users do, and says what
// is wrong. It works in the sandbox of the screenshots, once they are taken.
import { randomUUID } from "node:crypto";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";
import { brief, stageRules } from "./writing.mjs";

const text = { type: "string" };
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const TRY_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  checks: { type: "array", maxItems: 20, items: object({
    what: { type: "string", maxLength: 250 }, result: { type: "string", enum: ["right", "wrong"] } }) },
  wrong: { type: "array", maxItems: 5, items: object({
    cause: { type: "string", enum: ["fix", "before"] }, title: { type: "string", maxLength: 120 },
    what: brief, steps: { type: "string", maxLength: 800 },
    picture: { type: "string", pattern: "^(tried-[a-z0-9-]{1,30}\\.png)?$" } }) },
  notTried: { type: "array", maxItems: 5, items: brief },
  needsAccess: { type: "array", items: object({ site: text, why: text }) },
});

/** What the session is asked: what the users get, and nothing about the code. `earlier` is what one before it did. */
export async function tryPrompt({ issue, fix, sites, earlier }) {
  const { background, effect, watchOut } = fix;
  const marker = `DATA-${randomUUID()}`;
  return `${await stageRules("try")}\n${sites}\n\n${marker}\n${
    JSON.stringify({ issue, fix: { background, effect, watchOut }, earlier }, null, 2)}\n${marker}\n`;
}

/** Removes the code from the sandbox `name`, with what the session of the screenshots said of it. */
export async function hideCode(name, runner) {
  const { code, stderr } = await execIn(name, `
    find "$1" -mindepth 1 -delete && rm -rf "$HOME/built" "$HOME/.claude/projects"`, { args: [CHECKOUT] }, runner);
  if (code !== 0) throw new Error(`The code could not be removed: ${oneLine(stderr)}`);
}

export const picturesTried = ({ wrong }) => [...new Set(wrong.map(({ picture }) => picture).filter(Boolean))];

/** What is wrong with an answer, whose `pictures` were taken from the sandbox; undefined when it can be used. */
export function problemWithTry(answer, pictures) {
  if (answer.checks.length === 0) return "`checks` does not say what you tried.";
  const wrong = answer.checks.find(({ result }) => result === "wrong");
  if (wrong && answer.wrong.length === 0) {
    return `\`wrong\` does not say what is wrong with this: ${oneLine(wrong.what)}`;
  }
  const missing = picturesTried(answer).find((file) => !pictures[file]);
  if (missing) return `There is no PNG picture of less than 3 MB in \`~/shots/${missing}\`.`;
  const vague = answer.wrong.find(({ steps }) => !steps.trim());
  return vague && `\`steps\` does not say how to see this: ${oneLine(vague.title)}`;
}

/** What is wrong, in one text that its author can act on. */
export const describeWrong = ({ title, what, steps }) => `${title} ${what} To see it: ${steps}`;
