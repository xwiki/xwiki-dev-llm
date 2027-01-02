// The operator's discussion of a fix with the session that wrote it, before they decide.
import { readFile, writeFile } from "node:fs/promises";
import { FIX_ANSWER } from "./fix.mjs";
import { ISSUE, problemWithNewIssues } from "./issue-fields.mjs";
import { HOW_TO_REPLY } from "./made.mjs";
import { ALSO_FIXES, POSTS } from "./prepared.mjs";
import { askTexts } from "./publish.mjs";
import { findingsText, openFindings } from "./reviewer.mjs";
import { isSecret } from "./secret.mjs";
import { oneLine } from "./text.mjs";
import { DO_NOW } from "./told.mjs";
import { REPLY, asData, brief, stageRules } from "./writing.mjs";
import { trackerOf } from "./trackers.mjs";

const REOPEN = { type: "boolean", description: "Only for a merged fix whose issue is closed: true to open the issue "
  + "again now, before a change of the fix is agreed, because the operator asks for it or you recommend it." };

const REMAINS = { type: "array", items: brief, maxItems: 5, description: "Only for a merged fix: what you and the "
  + "operator agreed to do about it, or that you recommend, and that no other list of this answer does. Empty when "
  + "nothing remains." };

const TALK_ANSWER = {
  type: "object",
  properties: { reply: REPLY, toApply: { type: "array", items: brief, maxItems: 10 },
    proposed: { type: "array", items: brief, maxItems: 10 },
    issues: { type: "array", items: ISSUE, maxItems: 5 }, posts: POSTS, alsoFixes: ALSO_FIXES, reopen: REOPEN,
    remains: REMAINS, doNow: DO_NOW },
  required: ["reply", "toApply", "proposed", "issues", "posts", "alsoFixes"],
  additionalProperties: false,
};

/**
 * What the session of the Fix stage can be asked, then and later. It must stay the same for the whole session: Claude
 * reads all of it again, at the full price, when it changes.
 */
export const FIX_SESSION = {
  type: "object", properties: { fix: FIX_ANSWER, talk: TALK_ANSWER }, additionalProperties: false,
};

/**
 * What the session is told with the operator's `message`. `comments` and `edits` are what they wrote on the code and
 * did not send. The first message about a fix comes with what happened `since` it was written, and, for a session that
 * did not write it, with what is known of it, in `known`, and with what was `said` before. `created` are the issues
 * that the operator created since the last message, and `edited` the first one to create, when they changed its text.
 * `out` is what else went out since: `sent` messages, issues `taken` because the fix solves them too, and the messages
 * whose text the operator changed, in `changed`. `merged` is what a session must know once the fix is.
 */
export async function discussPrompt({ message, comments, edits, since, merged, known, said = [], created = [], edited,
  out: { sent = [], taken = [], changed = [] } = {} }) {
  const parts = [];
  if (since) {
    parts.push(await stageRules("discuss"), HOW_TO_REPLY);
    const { reviewer, checks, project, seen } = since;
    const old = (reviewer?.findings ?? []).filter(({ severity }) => severity === "existing");
    const facts = { checks, reviewerFindings: findingsText(openFindings(reviewer?.findings)),
      wrongBeforeTheFix: findingsText(old),
      inXWiki: seen && { wrongWithTheFix: seen.wrong, wrongBeforeTheFix: seen.old, notThere: seen.notThere,
        triedByHand: seen.tried?.checks },
      reviewerChecked: reviewer?.covered, project, ...known };
    parts.push(asData(facts).trimEnd());
    if (known) parts.push("You did not write this fix yourself: what its author said of it is in the data.");
    if (known && said.length > 0) {
      parts.push(`The discussion so far:\n\n${said.map(({ by, text }) => `${by}: ${text}`).join("\n\n")}`);
    }
  }
  if (merged) parts.push(await stageRules("merged"), asData(merged).trimEnd());
  if (since?.agreed?.length > 0) {
    parts.push(`Agreed earlier, and not in the fix yet: keep these in \`toApply\`, unless the operator drops them or `
      + `the fix has them now.\n\n${since.agreed.map((one) => `- ${one}`).join("\n")}`);
  }
  if (created.length > 0) {
    parts.push(`Created since, so no longer to list in \`issues\`: ${
      created.map(({ key, title }) => `${key} "${title}"`).join(", ")}.`);
  }
  if (edited) {
    parts.push(`The operator edited the first issue to create. Keep its text:\n\n${JSON.stringify(edited, null, 2)}`);
  }
  if (sent.length > 0) {
    parts.push(`Posted since, so no longer to list in \`posts\`:\n\n${
      sent.map(({ title, url }) => `- on "${title}": ${url}`).join("\n")}`);
  }
  if (taken.length > 0) {
    parts.push(`This fix now has to solve these too, so no longer to list in \`alsoFixes\`: ${
      taken.map(({ key, title }) => `${key} "${title}"`).join(", ")}.`);
  }
  if (changed.length > 0) {
    parts.push(`The operator edited these messages. Keep their text and day in \`posts\`:\n\n${
      JSON.stringify(changed.map(({ on, title, text, until }) =>
        ({ on, title: on === "forum:new" ? title : "", text, until })), null, 2)}`);
  }
  if (comments) parts.push(`The operator's comments on lines of the fix, separated by =====:\n\n${comments}`);
  if (edits) parts.push(`What the operator tried in the code, which is not in your files:\n\n${edits}`);
  parts.push(`The operator's message, to answer in \`talk\`, without changing the code:\n\n${message}`);
  return parts.join("\n\n");
}

/**
 * What is wrong with the `issues` that a discussion about the issue `key` proposes; undefined when they can be created.
 * `own` is what the fields of its project can hold, and `read` reads those of another one.
 */
export async function problemWithProposed(issues, { key, own, read }) {
  for (const issue of issues) {
    const project = projectOf(issue, key);
    const fields = project === projectOf({}, key) ? own : await read(project).catch(() => undefined);
    if (!fields && project !== projectOf({}, key)) return `The project ${project} of "${issue.title}" cannot be read.`;
    const problem = fields && problemWithNewIssues([issue], fields);
    if (problem) return problem;
  }
  return undefined;
}

const projectOf = ({ project }, key) => project || key.split("-")[0];

const TITLE = { id: "title", label: "Title", file: "new-issue-title.txt", rows: 2 };
const DESCRIPTION = { id: "description", label: "Description", file: "new-issue-description.txt", rows: 18 };

/**
 * Creates the first issue that the discussion proposes, and links it to the one of the run, once the operator agrees
 * to its text. Resolves to "later" when they decide later. `back` says where not creating it leads, and `view` where
 * the page shows it.
 */
export async function createProposed({ term, record, config, back = "back to the review", view = "decision" },
  outside) {
  const { data } = record;
  const { talk, key } = data;
  const [issue] = talk.issues;
  const project = projectOf(issue, key);
  const tracker = trackerOf(project);
  // A public issue must not lead to one about a vulnerability.
  const linked = !isSecret(data) || data.secret?.restricted;
  if (!outside.canCorrect(project)) {
    term.say(`The factory cannot create it, as ${tracker.token} is not set where you started it.`);
    return undefined;
  }
  term.step(`Discussion: looking in ${tracker.name} for an issue that says the same…`);
  const reported = await outside.alreadyReported(project, issue, config.known, { except: key });
  await writeFile(record.path(TITLE.file), `${oneLine(issue.title)}\n`);
  await writeFile(record.path(DESCRIPTION.file), `${issue.description.trim()}\n`);
  const { choice } = await askTexts({ term, record, title: `create this issue in ${tracker.name}?`, go: "create it",
    view, back,
    fields: [TITLE, { ...DESCRIPTION, label: `Description, in ${tracker.syntax}` }],
    what: `It creates this ${issue.type} in ${project}, under your name${linked ? `, and links it to ${key}` : ""}. ${
      isSecret(data) ? "It is confidential: only you and those who handle the security issues can read it. " : ""
    }Affects version: ${issue.affects.join(", ") || "none"}. Component: ${issue.components.join(", ") || "none"}. ${reported}`,
    check: ({ title }) => title.trim() ? undefined : "An issue needs a title." });
  const title = oneLine(await readFile(record.path(TITLE.file), "utf8"));
  const description = (await readFile(record.path(DESCRIPTION.file), "utf8")).trim();
  if (title !== oneLine(issue.title) || description !== issue.description.trim()) {
    talk.issues[0] = { ...issue, title, description };
    talk.edited = true;
  }
  await record.save();
  if (choice !== "go") return choice === "later" ? choice : undefined;
  term.step(`Discussion: creating the issue in ${tracker.name}…`);
  let created;
  try {
    created = await outside.createIssue(project, talk.issues[0]);
  } catch (error) {
    term.say(`The issue was not created. ${oneLine(error.message)}`);
    return undefined;
  }
  // Kept at once: it must not be created again if the link fails.
  talk.issues.shift();
  delete talk.edited;
  talk.created = [...talk.created ?? [], { key: created, title, ...isSecret(data) && { confidential: true } }];
  await record.save();
  if (!linked) return undefined;
  try {
    await outside.correctIssue(key, [{ field: "link", relation: "relates to", key: created,
      text: `New link: relates to ${created}.` }]);
  } catch (error) {
    term.say(`${created} is created, but not linked to ${key}. ${oneLine(error.message)}`);
  }
  return undefined;
}
