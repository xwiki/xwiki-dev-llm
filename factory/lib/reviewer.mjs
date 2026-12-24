// The Review stage: a session that did not write the fix looks for what is wrong with it.
import { randomUUID } from "node:crypto";
import { oneLine, plain } from "./terminal.mjs";
import { brief, stageRules } from "./writing.mjs";

const text = { type: "string" };
const list = (items) => ({ type: "array", items });
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** What a fix is checked for, as the operator reads it. */
const DOMAINS = {
  behaviour: "Behaviour", tests: "Tests", security: "Security", performance: "Performance",
  compatibility: "Compatibility", accessibility: "Accessibility", layout: "Layout", translations: "Translations",
  design: "Design", conventions: "XWiki conventions",
};
const HOW = { notChecked: "Not checked", ran: "By running it", read: "By reading the code",
  notConcerned: "Not concerned" };

export const REVIEW_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  proof: object({ matches: { type: "boolean" }, why: brief }),
  earlier: list(object({ number: { type: "integer" }, state: { type: "string", enum: ["solved", "accepted", "open"] },
    why: brief })),
  covered: object(Object.fromEntries(Object.keys(DOMAINS).map((domain) =>
    [domain, object({ how: { type: "string", enum: Object.keys(HOW) }, why: brief })]))),
  findings: list(object({
    severity: { type: "string", enum: ["important", "nit", "existing"] },
    domain: { type: "string", enum: Object.keys(DOMAINS) },
    title: brief, path: text, line: { type: "integer", minimum: 1 }, detail: text,
  })),
  needsAccess: list(object({ site: text, why: text })),
});

export async function reviewerPrompt(data) {
  const rules = await stageRules("review");
  // The issue cannot close its own block: it cannot know the marker.
  const marker = `DATA-${randomUUID()}`;
  return `${rules}\n${marker}\n${JSON.stringify(data, null, 2)}\n${marker}\n`;
}

/** What is missing in an answer: the operator must know why something was not checked, or how it was. */
export function problemWithReview({ covered }) {
  const empty = Object.keys(DOMAINS).filter((domain) => !(covered[domain]?.why.trim().length >= 15));
  return empty.length > 0 ? `\`covered\` does not say what was checked, or why not, for: ${empty.join(", ")}.`
    : undefined;
}

/** What was checked in the fix, what was not first: `{ name, how, why, open }`, `open` being its open findings. */
export const coverage = ({ covered, findings } = {}) => Object.keys(HOW).flatMap((how) =>
  Object.keys(DOMAINS).filter((domain) => covered?.[domain].how === how).map((domain) => ({
    name: DOMAINS[domain], how: HOW[how], why: covered[domain].why,
    open: openFindings(findings).filter((finding) => finding.domain === domain).length })));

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
  [describeFinding(finding), `${oneLine(finding.path)}:${finding.line}`, plain(finding.detail),
    finding.why && `Why it is still open: ${oneLine(finding.why)}`].filter(Boolean).join("\n")).join("\n\n");

/** What the page of the fix says about its review, as `[title, text]` pairs. */
export function reviewerDetails(reviewer) {
  if (!reviewer?.proof) return [];
  const { findings, proof } = reviewer;
  const closed = findings.filter(({ state }) => state !== "open");
  const existing = findings.filter(({ severity, state }) => severity === "existing" && state === "open");
  return [
    ["Review: does the test show the reported bug?", `${proof.matches ? "Yes" : "No"}. ${proof.why}`],
    ...reviewer.covered ? [["Review: what was checked", coverage(reviewer).map(({ name, how, why }) =>
      `${name}: ${how}. ${why}`).join("\n")]] : [],
    ["Review: open findings", findingsText(openFindings(findings)) || "None."],
    ...closed.length > 0 ? [["Review: closed findings", closed.map((finding) =>
      `${describeFinding(finding)}\n-> ${finding.state}: ${finding.why}`).join("\n\n")]] : [],
    ["Review: defects that were already there", findingsText(existing) || "None."],
  ];
}
