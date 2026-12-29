// What the factory did for an issue so far, a line each, so that its operator can follow it without reading every step.
import { nameOf } from "./follow-up.mjs";
import { hasPlan } from "./plan.mjs";

/**
 * What was done, the last first, as `{ text, url, at }`. `unsent` are the titles of what was corrected and is not on
 * the pull request yet. A run of an older version does not know when.
 */
export function didOf(data, unsent = []) {
  const { stages, outcome, review, reviewer, plan, publish, respond, asked, talk, after } = data;
  const answerOf = (stage) => stages[stage]?.result?.answer;
  const done = [];
  const add = (is, text, more) => is && done.push({ text, ...more });
  add(answerOf("triage"), "Claude read the issue and the code that it is about.");
  add(outcome?.state === "accepted", outcome?.by === "factory" ? "The factory took it by itself."
    : "You let the factory take it.");
  add(answerOf("reproduce")?.outcome === "done", answerOf("triage")?.work === "test"
    ? "A new test catches a mistake that no other test catches." : "The bug is reproduced by a test.");
  add(hasPlan(data) && plan?.approved, "You approved the plan.");
  const rounds = (review?.round ?? 1) - 1;
  add(answerOf("fix"), `The change is written and passes its checks${
    rounds > 0 ? `, after ${rounds} correction${rounds > 1 ? "s" : ""}` : ""}.`);
  const remarks = reviewer?.findings?.filter(({ severity }) => severity !== "existing").length ?? 0;
  add(stages.review?.result, remarks > 0 ? `Another session reviewed it, with ${remarks} remark${
    remarks > 1 ? "s" : ""}.` : "Another session reviewed it, and has no remark.");
  add(answerOf("show")?.outcome === "done" || answerOf("try"), "It was tried in a real XWiki.");
  for (const { title, url } of talk?.sent ?? []) add(true, `Posted: ${title}.`, { url });
  for (const { key, title } of talk?.created ?? []) add(true, `Created ${key}: ${title}.`);
  add(publish?.url, "The pull request was opened.", { url: publish?.url });
  add(asked?.login && publish?.url, `${asked?.login} is asked to review it.`);
  // The words of the people themselves are not a line of a list.
  for (const { kind, title, url } of respond?.corrected ?? []) {
    add(true, `${unsent.includes(title) ? "Corrected here, not on the pull request yet"
      : "Corrected on the pull request"}: ${kind === "check" ? title : "what a comment asked"}.`, { url });
  }
  add(after?.merge, `Merged into ${after?.merge?.base ?? "the main branch"}.`, { at: after?.merge?.at });
  for (const of of after?.followUps ?? []) {
    add(["sent", "merged"].includes(of.state), `${nameOf(of)}: ${of.state === "sent" ? "its pull request is open"
      : "merged"}.`.replace(/^./, (first) => first.toUpperCase()), { url: of.url });
  }
  // The first words say what: its values and why are in the step.
  const updated = (after?.updated ?? []).map((text) => /^(?:[A-Z][A-Z0-9]*-\d+: )?.*?(?=: |\. |\.?$)/.exec(text)[0]);
  add(updated.length > 0, `The issue is updated: ${updated.join(", ")}.`);
  return done.reverse();
}
