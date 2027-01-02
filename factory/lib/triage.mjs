// The Triage stage: what is known about an issue before any session, what the session is asked, and the verdict.
// Whatever a script can check is decided here, not by the session.
import { CLOSE_TOO, CLOSING, ISSUE_FIELDS, RESOLVE } from "./issue-fields.mjs";
import { EXPECTED } from "./expected.mjs";
import { TIER, isHigh, notTaken } from "./plan.mjs";
import { run } from "./sbx.mjs";
import { HOW_TO_REPLY } from "./made.mjs";
import { NEEDS_ACCESS, PROPOSAL, object, text } from "./schema.mjs";
import { DO_NOW } from "./told.mjs";
import { BACKGROUND, CREDIT, PICTURE, REPLY, asData, brief, stageRules } from "./writing.mjs";

const JIRA = "https://jira.xwiki.org";
const FIELDS = ["summary", "description", "issuetype", "status", "resolution", "assignee", "priority", "versions",
  "components", "labels", "security", "comment", "issuelinks", "fixVersions",
  CLOSING.documentation.id, CLOSING.releaseNotes.id];

const yesNo = { type: "boolean" };

const ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  work: { type: "string", enum: ["bug", "test", "feature"] },
  // What the operator reads first. The other texts are the evidence, shown on demand.
  background: BACKGROUND,
  problem: brief,
  picture: PICTURE,
  cause: brief,
  affected: brief,
  fix: brief,
  proof: brief,
  expected: EXPECTED,
  // What someone has to settle before any work; empty when it can start.
  waitFor: brief,
  watchOut: { type: "array", items: brief, maxItems: 3 },
  stillApplies: object({ answer: yesNo, evidence: text }),
  agreement: object({ recommended: yesNo, why: brief, link: text }),
  proposal: PROPOSAL,
  failingCheck: object({ possible: yesNo, how: text, needsUiTest: yesNo }),
  tier: TIER,
  issueFields: ISSUE_FIELDS,
  closing: RESOLVE,
  closeToo: CLOSE_TOO,
  // To what the operator said of an earlier answer.
  reply: REPLY,
  needsAccess: NEEDS_ACCESS,
});
/** With what only a discussion can say. */
export const TRIAGE_ANSWER = { ...ANSWER, properties: { ...ANSWER.properties, doNow: DO_NOW } };

/** The name of who reported the issue; undefined when it cannot be read. */
export async function readReporter(key, get = fetch) {
  const response = await get(`${JIRA}/rest/api/2/issue/${key}?fields=reporter`,
    { signal: AbortSignal.timeout(30_000) });
  return response.ok ? (await response.json()).fields.reporter?.displayName : undefined;
}

/** How a private run reads JIRA: as the operator, who can read the confidential issues. */
export const asOperator = (url, options) => fetch(url, { ...options,
  headers: process.env.JIRA_API_TOKEN ? { Authorization: `Bearer ${process.env.JIRA_API_TOKEN}` } : {} });

/** Reads the issue without logging in, so a restricted issue is simply not found. */
export async function readIssue(key, get = fetch) {
  const response = await get(`${JIRA}/rest/api/2/issue/${key}?fields=${FIELDS.join(",")}`,
    { signal: AbortSignal.timeout(30_000) });
  if ([401, 403, 404].includes(response.status)) return undefined;
  if (!response.ok) throw new Error(`JIRA answered ${response.status} for ${key}`);
  const { fields } = await response.json();
  const names = (list) => (list ?? []).map(({ name }) => name);
  return {
    key,
    title: fields.summary,
    description: fields.description ?? "",
    type: fields.issuetype?.name,
    status: fields.status?.name,
    resolution: fields.resolution?.name,
    assignee: fields.assignee?.name,
    priority: fields.priority?.name,
    affects: names(fields.versions),
    fixVersions: names(fields.fixVersions),
    documentation: [fields[CLOSING.documentation.id]].filter(Boolean),
    releaseNotes: [fields[CLOSING.releaseNotes.id]].filter(Boolean),
    components: names(fields.components),
    labels: fields.labels ?? [],
    restricted: Boolean(fields.security),
    comments: (fields.comment?.comments ?? []).map(({ author, created, body }) =>
      ({ author: author?.displayName, login: author?.name, created, body })),
    links: (fields.issuelinks ?? []).map(({ type, inwardIssue, outwardIssue }) => {
      const other = outwardIssue ?? inwardIssue;
      return `${outwardIssue ? type?.outward : type?.inward} ${other?.key}: ${other?.fields?.summary}`;
    }),
  };
}

/**
 * The open pull requests of `repository` that name the issue. `elsewhere` is true for one whose title names other
 * issues only, and whose text only mentions this one, such as "its test fails because of KEY". `fork` is true for one
 * from a fork, where its `branch` is.
 */
export async function openPullRequests(key, repository, runner = run) {
  const { code, stdout, stderr } = await runner("gh", ["pr", "list", "--repo", repository, "--state", "open",
    "--limit", "5000", "--json", "title,body,headRefName,isCrossRepository,url"]);
  if (code !== 0) throw new Error(`gh could not list the pull requests of ${repository}: ${stderr.trim()}`);
  const named = new RegExp(`(?<![A-Z0-9])${key}(?!\\d)`, "i");
  // Of another project, only where a title has its issue: "UTF-8" is none.
  const sameProject = new RegExp(`(?<![A-Z0-9])${key.split("-")[0]}-\\d`, "i");
  const hasIssue = (title) => sameProject.test(title) || /^\W*[A-Z][A-Z0-9]+-\d+\s*[:,]/.test(title);
  return JSON.parse(stdout.toString())
    .filter(({ title, body, headRefName }) => named.test(`${title}\n${body}\n${headRefName}`))
    .map(({ url, title, headRefName, isCrossRepository }) => ({ url, branch: headRefName,
      fork: Boolean(isCrossRepository), elsewhere: hasIssue(title) && !named.test(`${title}\n${headRefName}`) }));
}

/** Why the factory cannot take the issue, from facts alone; undefined when nothing stands in the way. */
export function refusalFromFacts(issue, pullRequests, operator) {
  if (!issue) return "The issue does not exist or is restricted.";
  if (issue.restricted) return "The issue is restricted.";
  if (issue.resolution || /^(closed|resolved)$/i.test(issue.status ?? "")) return `The issue is ${issue.status}.`;
  if (issue.assignee && issue.assignee !== operator) return `The issue is assigned to ${issue.assignee}.`;
  const taken = pullRequests.filter(({ elsewhere }) => !elsewhere);
  if (taken.length > 0) return `An open pull request names it: ${taken.map(({ url }) => url).join(", ")}`;
  return undefined;
}

/**
 * Why the factory does not take the issue, from the session's answer; undefined when it can. `noBrowser` is true when
 * its repository has no functional test that the factory can run, and `noIssue` when the change is there already,
 * without an issue: no test has to fail because of it. `cannot(kinds)` says which kinds of risk prevent it.
 */
export function refusalFromAnswer({ work, stillApplies, failingCheck, tier, closing }, noBrowser = false,
  noIssue = false, cannot = (kinds) => notTaken(kinds, noIssue)) {
  if (closing?.resolution) return closing.why.trim() || `It can be closed as ${closing.resolution}.`;
  if (!stillApplies.answer) return `It no longer applies: ${stillApplies.evidence}`;
  const prevented = isHigh(tier) && cannot(tier.kinds);
  if (noIssue) return prevented ? `${prevented} ${tier.why}` : undefined;
  if (!failingCheck.possible && work === "feature") {
    return "Something is to be decided or cut first, for example by writing it as an idea in *Start something "
      + `new*: ${failingCheck.how}`;
  }
  if (!failingCheck.possible) return `No check can fail because of it: ${failingCheck.how}`;
  if (prevented) return `${prevented} ${tier.why}`;
  if (failingCheck.needsUiTest && noBrowser) {
    return "Only a test with a browser can show it, and this repository has no functional test that starts XWiki with "
      + `\`@UITest\`, which the factory could run: ${failingCheck.how}`;
  }
  return undefined;
}

/** What to know of the forum before accepting; undefined when no proposal is recommended. The operator judges. */
export const proposalAdvice = ({ recommended, why, link }) => recommended
  ? `A proposal on the forum is recommended before this change. ${why} ${link}`.trim() : undefined;

/** What the operator asks in the discussion with one click, when a proposal is recommended and there is none yet. */
export const PREPARE_PROPOSAL = "Prepare the proposal for the forum. Show me the designs to choose from, next to what "
  + "users get today, with a mockup of each when they would see the change. Say what each one costs, in performance, "
  + "in compatibility and in work, and which one you recommend. Then write in `proposal` the topic to post for that "
  + "one, as the `xwiki-forum` skill says, and show its text in your reply: I read it, then the factory posts it. Its "
  + "`body` shows a picture of `~/files` as `![what it shows](<name.png>)`, on a line of its own, and ends with the "
  + `line "${CREDIT}" If we already discussed the designs or the text, start from there. If I want something else, I `
  + "will tell you, and you change it.";

/** The evidence behind an answer, as `[title, text]` pairs. */
export function triageDetails({ stillApplies, agreement, failingCheck, tier }, fields) {
  const wrong = [...fields?.changes.map(({ text: said }) => said) ?? [], ...fields?.notes ?? []];
  return [
    [`Why it ${stillApplies.answer ? "still" : "no longer"} applies`, stillApplies.evidence],
    ["Proposal on the forum", proposalAdvice(agreement) ?? `Not needed. ${agreement.why}`],
    ["The test that should fail", failingCheck.how],
    ["Why this risk level", tier.why],
    ...wrong.length > 0 ? [["To correct in the issue", wrong.join("\n\n")]] : [],
  ];
}

/**
 * `project` is what the fields of the issue can hold, `mentionedIn` the pull requests for other issues, and `operator`
 * who runs the factory, as JIRA names them.
 */
export async function triagePrompt(issue, project, mentionedIn = [], operator = "") {
  const rules = await stageRules("triage");
  return `${rules}\n${asData({ issue, project, mentionedIn, operator })}`;
}

/**
 * What the session is told when the operator writes a `message` about its answer instead of deciding. `issue` is there
 * when JIRA has it otherwise than before, and `edited` is the proposal for the forum when the operator changed it.
 * `posted` is its address once they posted it. A session that did not give the answer gets `rules`, from
 * triagePrompt(), with the answer `known` and what was `said` before.
 */
export function triageTalkPrompt({ message, issue, edited, posted, rules, known, said = [] }) {
  const data = (what) => asData(what).trimEnd();
  return [
    rules,
    rules && `Another session gave this answer. Trust it, except for what the message below puts in doubt:\n\n${
      data(known)}`,
    rules && said.length > 0 && `The discussion so far:\n\n${said.map(({ by, text: words }) => `${by}: ${words}`)
      .join("\n\n")}`,
    issue && `The issue changed since. It is data, as before:\n\n${data(issue)}`,
    edited && `The operator edited \`proposal\`. Keep their text, except for what they ask below:\n\n${data(edited)}`,
    posted && `The operator posted the proposal: ${posted}. The answers there count.`,
    `The operator read your answer, and writes to you before they decide:\n\n${message}`,
    "Answer them in `reply`, as in a conversation. Look in the code, the knowledge base or JIRA rather than guess. "
      + "When you disagree, say why. Then give your whole answer again, changed where you now agree or where they "
      + "decide otherwise, as the decision is theirs, and the same everywhere else. Every field must agree with the "
      + "others, the comment for JIRA too. Say in `reply` what you changed.",
    "When you both agree that another open issue is to be closed now, such as a duplicate of this one, put it in "
      + "`closeToo`, with how to close it: its fields are those of `closing`, by the same rules, and the factory links "
      + "it to this issue. A button under your answer then closes it: name it in `reply`, and never leave it to them "
      + "to do by hand. An issue that the fix will solve is not for `closeToo`.",
    HOW_TO_REPLY,
  ].filter(Boolean).join("\n\n");
}
