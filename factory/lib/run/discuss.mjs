// The discussion of a fix: Claude answers the operator, and says what it would change.
import { readFile } from "node:fs/promises";
import { FIX_SESSION, discussPrompt, problemWithProposed } from "../discuss.mjs";
import { keepPrepared, problemWithPrepared } from "../prepared.mjs";
import { WRITE_TOOLS } from "../session.mjs";
import { shown } from "../show.mjs";
import { stageSession } from "../stage.mjs";
import { oneLine } from "../terminal.mjs";
import { checksOfUses } from "../uses.mjs";
import { SESSION, atWork, fixSession, giveBack, inSandbox, keepSession, printReply, withFiles } from "./common.mjs";

/**
 * Has the session that wrote the fix answer a message of the operator, who has not decided yet. It does not wait for
 * its turn, as it builds nothing. The message is of the factory when `by` says so, and a `check` when it asks to try
 * what nobody checked: that one has the sandbox and the time of a tester, and so waits for its turn. Once the fix is
 * `merged`, that says what the session must know of it: `{ branch, releasedIn, comments }`. Resolves to
 * "answered", to "cut" when Claude had no time for all of it, to "later" when they put it off, or to undefined without
 * an answer.
 */
export async function discuss({ term, record, config: given },
  { message, comments, edits, by = "operator", check, merged }, outside) {
  const { data } = record;
  const { check: ofCheck, ...ofAnswer } = given.stages.discuss;
  const config = { ...given, stages: { ...given.stages, discuss: { ...ofAnswer, ...check ? ofCheck : {} } } };
  const talk = data.talk ??= { said: [], toApply: [], issues: [] };
  const { round } = data.review;
  const said = [...talk.said];
  const from = fixSession(record, config, outside.now());
  const isMerged = Boolean(merged);
  talk.said.push({ by, check, text: message, round, merged: isMerged || undefined });
  // What the operator wrote and that got no answer still waits for them.
  if (by === "operator") delete talk.unanswered;
  data.stages.discuss ??= { attempts: 0, refusals: [] };
  data.stages.discuss.attempts += 1;
  await record.save();
  term.step("Discussion: Claude is answering…");
  const { result: { answer: author, checked } } = data.stages.fix;
  const known = from ? undefined : { issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")), author };
  // Without it, JIRA itself refuses what is wrong in an issue to create.
  const project = await outside.readProject(data.key.split("-")[0]).catch(() => undefined);
  const last = said.at(-1);
  const prompt = await discussPrompt({ message, comments, edits, known, said, merged,
    created: talk.created?.filter(({ told }) => !told), edited: talk.edited ? talk.issues[0] : undefined,
    out: { sent: talk.sent?.filter(({ told }) => !told), taken: data.also?.filter(({ told }) => !told),
      changed: talk.posts?.filter((post) => post.edited) },
    since: from && last?.round === round && Boolean(last.merged) === isMerged ? undefined
      : { reviewer: data.reviewer, checks: [...checked.checks, ...checksOfUses(data)], project, seen: shown(data),
        agreed: talk.toApply } });
  const name = `factory-${data.key.toLowerCase()}-discuss`;
  const startedAt = outside.now();
  let result;
  let made;
  const work = async () => {
    const folder = record.path("checkout");
    const url = await outside.checkout(data.repository, folder);
    return inSandbox(name, { record, config, folder, url, small: !check }, async () => {
      await outside.sendPatch(name, await readFile(record.path("fix.patch")));
      if (from) await outside.restoreSession(name, await readFile(record.path(SESSION)));
      return withFiles({ record, name, of: "decision", said }, () => stageSession({
        term, record, config, id: "discuss", label: "Discussion", name, prompt, schema: FIX_SESSION, field: "talk",
        tools: WRITE_TOOLS, from, keep: keepSession({ record, name, wrote: Boolean(from?.wrote) }, outside),
        quiet: true,
        check: async ({ issues, ...prepared }) => {
          const late = merged?.releasedIn && prepared.toApply.length + prepared.proposed.length > 0
            && `The fix is released in ${merged.releasedIn}: \`toApply\` and \`proposed\` must be empty.`;
          const problem = late
            || (await problemWithProposed(issues, { key: data.key, own: project, read: outside.readProject })
            ?? await problemWithPrepared(prepared, record.data, outside));
          return problem && { problem: `${problem} Give your whole answer again, in \`talk\`.` };
        },
      }, outside), outside);
    }, outside);
  };
  try {
    const done = check ? await atWork(work, { term, record, label: "Discussion", turn: "show", builds: true }, outside)
      : await work();
    ({ result = done, shown: made } = done);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (result.stopped) {
    if (by === "operator") giveBack(talk, oneLine(result.stopped));
    else talk.said.pop();
    // The next message goes on with it once more, then without it. Nothing is wrong with one that they put off.
    if (!result.asked) {
      if (from?.failed) delete data.fixSession;
      else if (from) from.failed = true;
    }
    await record.save();
    term.say(`${result.asked ? "" : "Claude could not answer. "}${oneLine(result.stopped)}`);
    if (by === "operator") term.say(`Your message was: ${message}`);
    return result.asked ? "later" : undefined;
  }
  talk.said.push({ by: "claude", text: result.answer.reply, round, merged: isMerged || undefined, ...made });
  talk.toApply = result.answer.toApply;
  talk.proposed = result.answer.proposed;
  talk.issues = result.answer.issues;
  talk.reopen = isMerged && Boolean(result.answer.reopen);
  talk.doNow = by === "operator" && result.answer.doNow;
  delete talk.edited;
  await keepPrepared(talk, result.answer, data, outside, startedAt);
  for (const one of [...talk.created ?? [], ...talk.sent ?? [], ...data.also ?? []]) one.told = true;
  await record.save();
  printReply({ term, record }, "decision", talk.said.at(-1), talk.said.length - 1);
  // The page shows them too, with the question.
  if (!term.page) for (const { title, text } of talk.posts) term.block(`To post on "${oneLine(title)}":\n${text}`);
  return result.cut ? "cut" : "answered";
}
