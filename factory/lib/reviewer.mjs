// The Review stage: a session that did not write the fix looks for what is wrong with it.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { oneLine, plain } from "./terminal.mjs";

const text = { type: "string" };
const brief = { type: "string", maxLength: 160 };
const list = (items) => ({ type: "array", items });
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const REVIEW_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  proof: object({ matches: { type: "boolean" }, why: brief }),
  earlier: list(object({ number: { type: "integer" }, state: { type: "string", enum: ["solved", "accepted", "open"] },
    why: brief })),
  findings: list(object({
    severity: { type: "string", enum: ["important", "nit", "existing"] },
    title: brief, path: text, line: { type: "integer", minimum: 1 }, detail: text,
  })),
  needsAccess: list(object({ site: text, why: text })),
});

export async function reviewerPrompt(data) {
  const rules = await readFile(new URL("../stages/review.md", import.meta.url), "utf8");
  // The issue cannot close its own block: it cannot know the marker.
  const marker = `DATA-${randomUUID()}`;
  return `${rules}\n${marker}\n${JSON.stringify(data, null, 2)}\n${marker}\n`;
}

/**
 * Adds an answer to the `findings` of the run, which keep their number for good. A finding is `open` until a later
 * review says otherwise. Resolves the new ones.
 */
export function addFindings(findings, answer) {
  for (const { number, state, why } of answer.earlier) {
    const finding = findings.find((one) => one.number === number);
    if (finding) Object.assign(finding, { state, why });
  }
  const added = answer.findings.map((finding, i) => ({ number: findings.length + i + 1, state: "open", ...finding }));
  findings.push(...added);
  return added;
}

/** The open findings, the important ones first. `existing` ones are not about the fix. */
export const openFindings = (findings = []) => ["important", "nit"].flatMap((severity) =>
  findings.filter((finding) => finding.state === "open" && finding.severity === severity));

export const describeFinding = ({ number, severity, title }) => `${number}. ${severity}: ${oneLine(title)}`;

/** The findings for a developer, or for the Fix stage. */
export const findingsText = (findings) => findings.map((finding) =>
  `${describeFinding(finding)}\n${oneLine(finding.path)}:${finding.line}\n${plain(finding.detail)}`).join("\n\n");

/** What the page of the fix says about its review, as `[title, text]` pairs. */
export function reviewerDetails(reviewer) {
  if (!reviewer?.proof) return [];
  const { findings, proof } = reviewer;
  const closed = findings.filter(({ state }) => state !== "open");
  const existing = findings.filter(({ severity, state }) => severity === "existing" && state === "open");
  return [
    ["Review: does the test show the reported bug?", `${proof.matches ? "Yes" : "No"}. ${proof.why}`],
    ["Review: open findings", findingsText(openFindings(findings)) || "None."],
    ...closed.length > 0 ? [["Review: closed findings", closed.map((finding) =>
      `${describeFinding(finding)}\n-> ${finding.state}: ${finding.why}`).join("\n\n")]] : [],
    ["Review: defects that were already there", findingsText(existing) || "None."],
  ];
}
