// The operator's discussion of a fix with the session that wrote it, before they decide.
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { FIX_ANSWER } from "./fix.mjs";
import { NEW_ISSUE } from "./issue-fields.mjs";
import { HOW_TO_REPLY } from "./made.mjs";
import { askTexts } from "./publish.mjs";
import { findingsText, openFindings } from "./reviewer.mjs";
import { oneLine } from "./terminal.mjs";
import { REPLY, brief, stageRules } from "./writing.mjs";
import { trackerOf } from "./trackers.mjs";

const TALK_ANSWER = {
  type: "object",
  properties: { reply: REPLY, toApply: { type: "array", items: brief, maxItems: 10 },
    issues: { type: "array", items: NEW_ISSUE, maxItems: 5 } },
  required: ["reply", "toApply", "issues"],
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
 */
export async function discussPrompt({ message, comments, edits, since, known, said = [], created = [], edited }) {
  const parts = [];
  if (since) {
    parts.push(await stageRules("discuss"), HOW_TO_REPLY);
    // What it holds cannot close the block: it cannot know the marker.
    const marker = `DATA-${randomUUID()}`;
    const { reviewer, checks, project, seen } = since;
    const old = (reviewer?.findings ?? []).filter(({ severity }) => severity === "existing");
    const facts = { checks, reviewerFindings: findingsText(openFindings(reviewer?.findings)),
      wrongBeforeTheFix: findingsText(old),
      inXWiki: seen && { wrongWithTheFix: seen.wrong, wrongBeforeTheFix: seen.old, notThere: seen.notThere,
        triedByHand: seen.tried?.checks },
      reviewerChecked: reviewer?.covered, project, ...known };
    parts.push(`${marker}\n${JSON.stringify(facts, null, 2)}\n${marker}`);
    if (known) parts.push("You did not write this fix yourself: what its author said of it is in the data.");
    if (known && said.length > 0) {
      parts.push(`The discussion so far:\n\n${said.map(({ by, text }) => `${by}: ${text}`).join("\n\n")}`);
    }
  }
  if (created.length > 0) {
    parts.push(`Created since, so no longer to list in \`issues\`: ${
      created.map(({ key, title }) => `${key} "${title}"`).join(", ")}.`);
  }
  if (edited) {
    parts.push(`The operator edited the first issue to create. Keep its text:\n\n${JSON.stringify(edited, null, 2)}`);
  }
  if (comments) parts.push(`The operator's comments on lines of the fix, separated by =====:\n\n${comments}`);
  if (edits) parts.push(`What the operator tried in the code, which is not in your files:\n\n${edits}`);
  parts.push(`The operator's message, to answer in \`talk\`, without changing the code:\n\n${message}`);
  return parts.join("\n\n");
}

const TITLE = { id: "title", label: "Title", file: "new-issue-title.txt", rows: 2 };
const DESCRIPTION = { id: "description", label: "Description", file: "new-issue-description.txt", rows: 18 };

/**
 * Creates the first issue that the discussion proposes, and links it to the one of the run, once the operator agrees
 * to its text. Resolves to "later" when they decide later.
 */
export async function createProposed({ term, record, config }, outside) {
  const { data } = record;
  const { talk, key } = data;
  const tracker = trackerOf(key);
  const [issue] = talk.issues;
  if (!outside.canCorrect(key)) {
    term.say(`The factory cannot create it, as ${tracker.token} is not set where you started it.`);
    return undefined;
  }
  const project = key.split("-")[0];
  term.step(`Discussion: looking in ${tracker.name} for an issue that says the same…`);
  const reported = await outside.alreadyReported(project, issue, config.known, { except: key });
  await writeFile(record.path(TITLE.file), `${oneLine(issue.title)}\n`);
  await writeFile(record.path(DESCRIPTION.file), `${issue.description.trim()}\n`);
  const { choice } = await askTexts({ term, record, title: `create this issue in ${tracker.name}?`, go: "create it",
    view: "decision", back: "back to the review",
    fields: [TITLE, { ...DESCRIPTION, label: `Description, in ${tracker.syntax}` }],
    what: `It creates this ${issue.type} in ${project}, under your name, and links it to ${key}. Affects version: ${
      issue.affects.join(", ") || "none"}. Component: ${issue.components.join(", ") || "none"}. ${reported}`,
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
  talk.created = [...talk.created ?? [], { key: created, title }];
  await record.save();
  try {
    await outside.correctIssue(key, [{ field: "link", relation: "relates to", key: created,
      text: `New link: relates to ${created}.` }]);
  } catch (error) {
    term.say(`${created} is created, but not linked to ${key}. ${oneLine(error.message)}`);
  }
  return undefined;
}
