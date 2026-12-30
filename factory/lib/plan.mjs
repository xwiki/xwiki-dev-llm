// What makes a change high risk, and the plan that the operator approves before any code of such a change is written.
import { isFeature } from "./feature.mjs";
import { hasNoIssue } from "./no-issue.mjs";
import { HOW_TO_REPLY, HOW_TO_SHOW } from "./made.mjs";
import { NEEDS_ACCESS, list, object, text } from "./schema.mjs";
import { mayBeSecurity } from "./secret.mjs";
import { BACKGROUND, PICTURE, REPLY, asData, brief, stageRules } from "./writing.mjs";

/** What each kind of risk is, for the operator. */
const KINDS = {
  api: "it changes a public API",
  legacy: "it touches a legacy module",
  migration: "it changes a data migration",
  ui: "it changes how the UI is meant to work",
  protection: "it loosens what protects XWiki",
  security: "it is about a security problem",
  repositories: "it needs more than one repository",
  refactoring: "it needs a refactoring first",
};
/** A public pull request would reveal the first one, and a run cannot do the others. */
const NOT_TAKEN = ["security", "repositories", "refactoring"];

/** The risk of a change, as a stage sees it. */
export const TIER = object({
  level: { type: "string", enum: ["low", "high"] },
  kinds: list({ type: "string", enum: Object.keys(KINDS) }),
  why: text,
});

export const isHigh = ({ level, kinds = [] }) => level === "high" || kinds.length > 0;

/** Why the run cannot make the change; undefined when it can. One without an issue is often a refactoring itself. */
export function notTaken(kinds = [], noIssue = false) {
  const found = kinds.filter((kind) => NOT_TAKEN.includes(kind) && !(noIssue && kind === "refactoring"))
    .map((kind) => KINDS[kind]);
  return found.length > 0 ? `This version cannot do it: ${found.join(", and ")}.` : undefined;
}

/** Why the run of `data` cannot make a change of these `kinds`. One about a vulnerability can be private. */
export const cannotTake = (data, kinds = []) =>
  notTaken(mayBeSecurity(data) ? kinds.filter((kind) => kind !== "security") : kinds, hasNoIssue(data));

/**
 * All that the stages said of the risk: one can add to it, and none can take from it. The reason of the Triage is left
 * out when the plan, which knows more, gives its own for the same kinds.
 */
export function riskOf({ stages, raised = [] }) {
  const tiers = [stages.triage?.result?.answer?.tier, stages.plan?.result?.answer?.tier]
    .filter((tier) => tier && isHigh(tier));
  const found = [...tiers, ...raised];
  const kinds = [...new Set(found.flatMap((one) => one.kinds ?? []))];
  const [first, planned] = tiers;
  const isSaidAgain = planned && (first.kinds ?? []).every((kind) => planned.kinds?.includes(kind));
  const reasons = isSaidAgain ? found.slice(1) : found;
  return { kinds, what: kinds.map((kind) => KINDS[kind]), why: [...new Set(reasons.map(({ why }) => why))] };
}

/** Whether the change is high risk, for what a stage said of it. */
export const isRisky = ({ stages, raised = [] }) =>
  raised.length > 0 || isHigh(stages.triage?.result?.answer?.tier ?? { level: "low" });

/**
 * Whether the run has a Plan stage: the operator also says how something new is done before it is written, unless they
 * wrote it already. A pull request without an issue is only finished: they read it whole when it is high risk.
 */
export const hasPlan = (data) => !hasNoIssue(data) && (isRisky(data) || (isFeature(data) && !data.taken));

/** Whether the fix has to wait for the operator to approve a plan. */
export const mustPlan = (data) => hasPlan(data) && !data.plan?.approved;

/** Has the plan made again: the Fix stage found the risk `{ kinds, why }`, which the approved plan does not have. */
export function reopenPlan(data, risk) {
  data.raised = [...data.raised ?? [], risk];
  data.plan = { ...data.plan, previous: data.stages.plan?.result?.answer };
  delete data.plan.approved;
  delete data.stages.plan?.result;
}

export const PLAN_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked", "cannot"] },
  // What the operator reads first. The other texts are the evidence, shown on demand.
  problem: brief,
  background: BACKGROUND,
  picture: PICTURE,
  change: brief,
  risk: brief,
  safety: brief,
  watchOut: { ...list(brief), maxItems: 3 },
  tier: TIER,
  steps: list(text),
  tests: text,
  compatibility: text,
  alternatives: text,
  needsAccess: NEEDS_ACCESS,
  // Only in a discussion: what Claude answers to the operator.
  reply: REPLY,
});

export const planScreen = (answer) => ({
  picture: answer.picture,
  fields: answer.outcome === "done"
    ? [["Background", answer.background], ["Change", answer.change], ["Risk", answer.risk],
      ["Safety", answer.safety]] : [["Problem", answer.problem]],
  watchOut: answer.watchOut,
});

/** The evidence behind an answer, as `[title, text]` pairs. */
export const planDetails = (answer, risk) => [
  ...risk.why.length > 0 ? [["Why it is high risk", risk.why.join("\n")]] : [],
  ["What would change", answer.steps.map((step, i) => `${i + 1}. ${step}`).join("\n") || "Nothing."],
  ["Tests", answer.tests],
  ["Compatibility and existing data", answer.compatibility],
  ["Other ways, not chosen", answer.alternatives || "None."],
];

/** `asked` is what the operator said of the earlier plans, the last one at the end. */
export async function planPrompt(data, asked = []) {
  const rules = await stageRules("plan");
  const said = asked.map((one) => `- ${one}`).join("\n");
  const wanted = said && `\nWhat the operator said of your earlier plans, to act on:\n\n${said}\n`;
  return `${rules}\n${HOW_TO_SHOW}\n${wanted}\n${asData(data)}`;
}

/**
 * What the session is told when the operator writes a `message` about its plan instead of deciding. A session that did
 * not make the plan gets the `rules`, from planPrompt(), with the plan `known` and what was `said` before.
 */
export const planTalkPrompt = ({ message, rules, known, said = [] }) => [
  rules,
  rules && `Another session made this plan. Trust it, except for what the message below puts in doubt:\n\n${
    asData(known).trimEnd()}`,
  rules && said.length > 0 && `The discussion so far:\n\n${said.map(({ by, text: words }) => `${by}: ${words}`)
    .join("\n\n")}`,
  `The operator read your plan, and writes to you before they decide:\n\n${message}`,
  "Answer them in `reply`, as in a conversation. Look in the code or the knowledge base rather than guess. When you "
    + "disagree, say why. Then give your whole answer again, changed where you now agree or where they decide "
    + "otherwise, as the decision is theirs, and the same everywhere else. Every field must agree with the others. "
    + "Say in `reply` what you changed in the plan, or that it stays as it is.",
  "Nothing can be built here, as the sandbox is small. When the plan now changes what users see in another way, draw "
    + "it again, in a file of the same name. Nothing is posted nor created at this step: what the operator wants "
    + "elsewhere, such as another issue, can be prepared in the discussion of the fix.",
  HOW_TO_REPLY,
].filter(Boolean).join("\n\n");
