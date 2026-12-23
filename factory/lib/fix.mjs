// The Fix stage: what its session is asked, and how its answer is shown.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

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
  functionalTests: list(object({ module: text, select: text })),
  noFunctionalTest: text,
  otherDefects: text,
  design: text,
  needsAccess: list(object({ site: text, why: text })),
});

/** The evidence behind an answer, as `[title, text]` pairs. */
export function fixDetails({ approach, changedTests, noFunctionalTest, otherDefects, design }, checks) {
  return [
    ["What was checked", checks.join("\n")],
    ["Approach", approach],
    ["Existing tests changed", changedTests.map(({ path, why }) => `${path}: ${why}`).join("\n") || "None."],
    ...noFunctionalTest ? [["Why no functional test", noFunctionalTest]] : [],
    ["Other defects, not fixed", otherDefects || "None."],
    ["Design", design || "Nothing to say."],
  ];
}

export async function fixPrompt(data) {
  const rules = await readFile(new URL("../stages/fix.md", import.meta.url), "utf8");
  // The issue cannot close its own block: it cannot know the marker.
  const marker = `DATA-${randomUUID()}`;
  return `${rules}\n${marker}\n${JSON.stringify(data, null, 2)}\n${marker}\n`;
}
