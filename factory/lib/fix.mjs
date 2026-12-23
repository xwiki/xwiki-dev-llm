// The Fix stage: what its session is asked, and how its answer is shown.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { reviewPrompt } from "./review.mjs";

const text = { type: "string" };
const brief = { type: "string", maxLength: 160 };
const list = (items) => ({ type: "array", items });
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const FIX_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "cannot"] },
  // What the operator reads first. The other texts are the evidence, shown on demand.
  problem: brief,
  change: brief,
  effect: brief,
  watchOut: { ...list(brief), maxItems: 3 },
  tier: object({ level: { type: "string", enum: ["low", "high"] }, why: text }),
  approach: text,
  changedTests: list(object({ path: text, why: text })),
  guards: list(object({ test: text, why: text })),
  functionalTests: list(object({ module: text, select: text })),
  noFunctionalTest: text,
  otherDefects: text,
  design: text,
  replies: list(object({ comment: brief, reply: brief })),
  needsAccess: list(object({ site: text, why: text })),
});

/** The evidence behind an answer, as `[title, text]` pairs. */
export function fixDetails(answer, checks) {
  const { approach, changedTests, noFunctionalTest, otherDefects, design, replies = [], guards = [] } = answer;
  return [
    ...replies.length > 0
      ? [["Your comments", replies.map(({ comment, reply }) => `${comment}\n-> ${reply}`).join("\n\n")]] : [],
    ["What was checked", checks.join("\n")],
    ["Approach", approach],
    ["Existing tests changed", changedTests.map(({ path, why }) => `${path}: ${why}`).join("\n") || "None."],
    ...guards.length > 0
      ? [["New tests that pass without the fix", guards.map(({ test, why }) => `${test}: ${why}`).join("\n")]] : [],
    ...noFunctionalTest ? [["Why no functional test", noFunctionalTest]] : [],
    ["Other defects, not fixed", otherDefects || "None."],
    ["Design", design || "Nothing to say."],
  ];
}

/** `review` is what is asked after a reading of an earlier fix, which is then in the session's files. */
export async function fixPrompt(data, review) {
  const rules = await readFile(new URL("../stages/fix.md", import.meta.url), "utf8");
  // The issue cannot close its own block: it cannot know the marker.
  const marker = `DATA-${randomUUID()}`;
  const asked = review ? `\nThe review of the fix, to act on:\n\n${reviewPrompt(review)}\n` : "";
  return `${rules}${asked}\n${marker}\n${JSON.stringify(data, null, 2)}\n${marker}\n`;
}
