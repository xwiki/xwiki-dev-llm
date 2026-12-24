// The operator's discussion of a fix with the session that wrote it, before they decide.
import { randomUUID } from "node:crypto";
import { FIX_ANSWER } from "./fix.mjs";
import { findingsText, openFindings } from "./reviewer.mjs";
import { brief, stageRules } from "./writing.mjs";

const TALK_ANSWER = {
  type: "object",
  properties: { reply: { type: "string", maxLength: 3000 }, toApply: { type: "array", items: brief, maxItems: 10 } },
  required: ["reply", "toApply"],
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
 * did not write it, with what is known of it, in `known`, and with what was `said` before.
 */
export async function discussPrompt({ message, comments, edits, since, known, said = [] }) {
  const parts = [];
  if (since) {
    parts.push(await stageRules("discuss"));
    // What it holds cannot close the block: it cannot know the marker.
    const marker = `DATA-${randomUUID()}`;
    const { reviewer, checks } = since;
    parts.push(`${marker}\n${JSON.stringify({ checks, reviewerFindings: findingsText(openFindings(reviewer?.findings)),
      reviewerChecked: reviewer?.covered, ...known }, null, 2)}\n${marker}`);
    if (known) parts.push("You did not write this fix yourself: what its author said of it is in the data.");
    if (known && said.length > 0) {
      parts.push(`The discussion so far:\n\n${said.map(({ by, text }) => `${by}: ${text}`).join("\n\n")}`);
    }
  }
  if (comments) parts.push(`The operator's comments on lines of the fix, separated by =====:\n\n${comments}`);
  if (edits) parts.push(`What the operator tried in the code, which is not in your files:\n\n${edits}`);
  parts.push(`The operator's message, to answer in \`talk\`, without changing the code:\n\n${message}`);
  return parts.join("\n\n");
}
