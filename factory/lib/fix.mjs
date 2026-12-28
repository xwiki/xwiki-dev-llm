// The Fix stage: what its session is asked, and how its answer is shown.
import { TIER } from "./plan.mjs";
import { PROOF_TESTS } from "./reproduce.mjs";
import { reviewPrompt } from "./review.mjs";
import { NEEDS_ACCESS, list, object, text } from "./schema.mjs";
import { BACKGROUND, PICTURE, asData, brief, stageRules } from "./writing.mjs";

export const FIX_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "cannot"] },
  // What the operator reads first. The other texts are the evidence, shown on demand.
  problem: brief,
  background: BACKGROUND,
  picture: PICTURE,
  change: brief,
  effect: brief,
  watchOut: { ...list(brief), maxItems: 3 },
  tier: TIER,
  approach: text,
  changedTests: list(object({ path: text, why: text })),
  guards: list(object({ test: text, why: text })),
  proof: PROOF_TESTS,
  functionalTests: list(object({ module: text, select: text })),
  noFunctionalTest: text,
  otherDefects: text,
  affects: text,
  design: text,
  replies: list(object({ comment: brief, reply: brief })),
  needsAccess: NEEDS_ACCESS,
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

/** For the session that wrote the fix: it knows everything else. */
export const correctPrompt = (review) => "The fix goes back to you. Your files hold it, with what the operator changed "
  + `in it, if anything.${review.onto ? " The main branch changed since: they are those of its tip, with your fix "
    + "merged into them." : ""} ` + "The rules of the Fix stage still hold, those about a review first. Answer in "
  + `\`fix\`, with every field, for the fix as a whole. What to act on:\n\n${reviewPrompt(review)}\n`;

/**
 * `review` is what is asked after a reading of an earlier fix, which is then in the session's files, and `browser`
 * what browserRules() says, when the test of the bug needs one.
 */
export async function fixPrompt(data, review, browser = "") {
  const rules = `${await stageRules("fix")}${browser && `\n${browser}`}`;
  const asked = review ? `\nThe review of the fix, to act on:\n\n${reviewPrompt(review)}\n` : "";
  return `${rules}${asked}\n${asData(data)}`;
}
