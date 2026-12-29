// The first stage of a run: what the issue is, and whether the factory may take it.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { problemWithExpected } from "../expected.mjs";
import {
  READ_ANSWERS, forumChoices, forumSays, isWaiting, lookAtForum, readByClaude, waitForAnswers, watchForum,
} from "../forum-wait.mjs";
import { offerProposal } from "../forum.mjs";
import { ON_TRIAGE, askFields, changesToResolve, fieldsToCorrect, problemWithResolving } from "../issue-fields.mjs";
import { startsAlone } from "../one-decision.mjs";
import { problemWithWork } from "../only-tests.mjs";
import { isHigh } from "../plan.mjs";
import { closeFirst, problemWithCloseToo } from "../prepared.mjs";
import { tooMany } from "../record.mjs";
import { showResult, spent, writePage } from "../screens.mjs";
import { READ_TOOLS } from "../session.mjs";
import { stageSession } from "../stage.mjs";
import { TAKEN_ANSWER, problemWithTaken } from "../taken.mjs";
import { oneLine } from "../terminal.mjs";
import { trackerOf } from "../trackers.mjs";
import {
  PREPARE_PROPOSAL, TRIAGE_ANSWER, proposalAdvice, refusalFromAnswer, refusalFromFacts, triageDetails, triagePrompt,
  triageTalkPrompt,
} from "../triage.mjs";
import { finishStage, giveBack, inSandbox, printReply, withFiles, withTaken } from "./common.mjs";

/**
 * Who the operator is in the tracker, as `me`: known, or asked when `issue` is assigned to someone and nothing else
 * refuses it. `waits` is true without an answer.
 */
async function whoIsOperator({ term, record: { data } }, { issue, pullRequests, me }, outside) {
  if (me || !issue?.assignee || refusalFromFacts(issue, pullRequests, issue.assignee)) return { me };
  const choice = await term.ask(`${data.key}: it is assigned to ${oneLine(issue.assignee)}. Is that you?`,
    { y: "yes, remember it", n: "no" },
    { why: "The factory does not take an issue that someone else works on.",
      what: { y: "It goes on, and no longer asks for the issues that are assigned to this name.",
        n: "It leaves this issue to them." } });
  if (choice === "y") await outside.keepTrackerUser(data.key, issue.assignee);
  return { me: choice === "y" ? issue.assignee : undefined, waits: choice === undefined };
}

/**
 * The issue as it is now, and why the factory may not work on it any more, if so. With `term`, the operator is asked
 * whether someone it is assigned to is them, and `waits` is true without an answer.
 */
export async function readFacts({ term, record }, outside) {
  const { data } = record;
  const issue = await outside.readIssue(data.key);
  const before = JSON.parse(await readFile(record.path("issue.json"), "utf8"));
  const pullRequests = (await outside.openPullRequests(data.key, data.repository))
    // A run stopped while it opened its own finds it there.
    .filter(({ branch }) => !data.publish?.commit || branch !== data.key)
    .filter(isOther(data));
  const known = await outside.trackerUser(data.key) ?? before.assignee;
  const { me, waits } = term ? await whoIsOperator({ term, record }, { issue, pullRequests, me: known }, outside)
    : { me: known };
  return { issue, waits, refusal: refusalFromFacts(issue, pullRequests, me) };
}

/** Whether a pull request is not the one that the factory works on. */
const isOther = ({ taken }) => ({ url }) => url !== taken?.url;

async function triage({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const issue = await outside.readIssue(data.key);
  const pullRequests = issue ? (await outside.openPullRequests(data.key, repository)).filter(isOther(data)) : [];
  const { me, waits } = await whoIsOperator({ term, record },
    { issue, pullRequests, me: await outside.trackerUser(data.key) }, outside);
  if (waits) return { stopped: "It waits for your answer about who has the issue.", asked: true };
  const refusal = refusalFromFacts(issue, pullRequests, me);
  if (refusal) return { refusal };
  data.title = issue.title;
  await writeFile(record.path("issue.json"), `${JSON.stringify(issue, null, 2)}\n`);
  term.step(`${data.key}  ${oneLine(issue.title)}\nTriage: preparing the sandbox…`);
  const folder = record.path("checkout");
  const url = await outside.checkout(repository, folder);
  const name = `factory-${data.key.toLowerCase()}-triage`;
  const project = await outside.readProject(data.key.split("-")[0]);
  const prompt = await triagePrompt(withTaken(data, issue), project, pullRequests.map(({ url }) => url), me);
  return inSandbox(name, { record, config, folder, url, small: true }, () =>
    askTriageSession({ term, record, config, name, issue, project, me, prompt }, outside), outside);
}

const TRIAGE_SESSION = "triage-session.tar";

/**
 * Has a session in the sandbox `name` judge the issue, or judge it again after a message of the operator: `from` is
 * then the session that did, when it can go on. Resolves as stageSession() does, with the `fields` to change in
 * its tracker.
 */
async function askTriageSession({ term, record, config, name, issue, project, me, prompt, talking, from }, outside) {
  const { data } = record;
  const result = await stageSession({
    term, record, config, id: "triage", label: talking ? "Discussion" : "Triage", name, prompt,
    schema: data.taken ? TAKEN_ANSWER : TRIAGE_ANSWER,
    tools: READ_TOOLS, from, quiet: talking,
    check: async (answer) => {
      const { closing, reply, work, tier, closeToo = [] } = answer;
      const problem = problemWithResolving(closing, project, me) ?? problemWithWork(work, tier)
        ?? problemWithExpected(answer)
        ?? (talking && !reply.trim() ? "You did not answer the operator in `reply`." : undefined)
        ?? (!talking && closeToo.length > 0 ? "`closeToo` stays empty until the operator discusses it." : undefined)
        ?? await problemWithCloseToo(closeToo, { key: data.key, me }, outside);
      return problem && { problem };
    },
    // Without it, a discussion only costs more.
    keep: async ({ id, costUsd }) => {
      try {
        await writeFile(record.path(TRIAGE_SESSION), await outside.saveSession(name, id));
        data.triageSession = { id, costUsd };
      } catch {
        delete data.triageSession;
      }
    },
  }, outside);
  if (result.stopped) return result;
  const { issueFields, closing } = result.answer;
  const { changes, notes } = fieldsToCorrect(issue, project, issueFields);
  const noBrowser = result.answer.failingCheck.needsUiTest
    && !await outside.hasBrowserTests(record.path("checkout"));
  return { ...result, ...noBrowser && { noBrowser },
    fields: { changes: [...changes, ...changesToResolve(issue, closing)], notes } };
}

/**
 * Has the Triage answer a message of the operator, who has not decided yet, and correct its answer. As it builds
 * nothing, it does not wait for its turn.
 */
async function discussTriage({ term, record, config }, message, outside) {
  const { data } = record;
  const talk = data.triageTalk ??= { said: [] };
  const said = [...talk.said];
  talk.said.push({ by: "operator", text: message });
  delete talk.unanswered;
  const isRead = data.forum && readByClaude(data.forum);
  // They may have accepted the issue, and discuss its fields.
  delete data.outcome;
  data.stages.triage.attempts += 1;
  await record.save();
  term.step("Discussion: Claude is answering…");
  const from = existsSync(record.path(TRIAGE_SESSION)) ? data.triageSession : undefined;
  const name = `factory-${data.key.toLowerCase()}-triage`;
  let result;
  let shown;
  try {
    const before = await readFile(record.path("issue.json"), "utf8");
    const issue = await outside.readIssue(data.key) ?? JSON.parse(before);
    const now = `${JSON.stringify(issue, null, 2)}\n`;
    const [project, me] = [await outside.readProject(data.key.split("-")[0]), await outside.trackerUser(data.key)];
    const prompt = triageTalkPrompt({ message, posted: data.proposalUrl,
      edited: data.proposalEdited && data.stages.triage.result.answer.proposal,
      ...from ? { issue: now === before ? undefined : issue }
      : { rules: await triagePrompt(withTaken(data, issue), project, [], me), said,
        known: data.stages.triage.result.answer } });
    const folder = record.path("checkout");
    const url = await outside.checkout(data.repository, folder);
    ({ result, shown } = await inSandbox(name, { record, config, folder, url, small: true }, async () => {
      if (from) await outside.restoreSession(name, await readFile(record.path(TRIAGE_SESSION)));
      return withFiles({ record, name, of: "triage", said }, () => askTriageSession(
        { term, record, config, name, issue, project, me, prompt, talking: true, from }, outside), outside);
    }, outside));
    if (!result.stopped) await writeFile(record.path("issue.json"), now);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (result.stopped) {
    giveBack(talk, oneLine(result.stopped));
    // The next message goes on with that session once more, then without it.
    if (from?.failed) delete data.triageSession;
    else if (from) from.failed = true;
    await record.save();
    term.say(`Claude could not answer. ${oneLine(result.stopped)}`);
    term.say(`Your message was: ${message}`);
    return;
  }
  if (data.proposalUrl) result.answer.agreement.link ||= data.proposalUrl;
  isRead?.();
  data.stages.triage.result = result;
  delete data.proposalEdited;
  talk.said.push({ by: "claude", text: result.answer.reply, ...shown });
  await record.save();
  printReply({ term, record }, "triage", talk.said.at(-1), talk.said.length - 1);
}

/**
 * Assigns the issue to the operator once work starts on it, so that the team sees that it is taken. With
 * `back`, nobody has it any more, if the factory assigned it. A failure never stops the run: the operator is told
 * once why, and each start of the run tries again, as does the publication.
 */
export async function assign({ term, record, back = false }, outside) {
  const { data } = record;
  if (Boolean(data.assigned) !== back) return;
  try {
    // Someone can have taken it since the Triage.
    const { assignee } = back ? {} : await outside.readIssue(data.key);
    if (assignee) {
      const known = await outside.trackerUser(data.key);
      if (!known || assignee === known) return;
      throw new Error(`${assignee} has it`);
    }
    if (!outside.canCorrect(data.key)) throw new Error(`${trackerOf(data.key).token} is not set where you started it`);
    const me = data.assigned ?? await outside.trackerUser(data.key) ?? await outside.whoAmI(data.key);
    // The next Triage must not take it for the issue of someone else.
    await outside.keepTrackerUser(data.key, me);
    await outside.correctIssue(data.key, [{ field: "assignee", from: back ? [me] : [], to: back ? [] : [me],
      text: `Assignee: ${back ? "nobody" : me}` }]);
    data.assigned = back ? undefined : me;
    delete data.notAssigned;
    await record.save();
    term.say(back ? `${data.key} is no longer assigned to you.` : `${data.key} is assigned to you.`);
  } catch ({ message }) {
    if (data.notAssigned === message) return;
    data.notAssigned = message;
    await record.save();
    term.say(`The assignee of ${data.key} could not be changed: ${oneLine(message)}`);
  }
}

const triageScreen = (answer) => ({
  picture: answer.picture, watchOut: answer.watchOut,
  fields: [["To settle first", answer.waitFor], ["Background", answer.background], ["Problem", answer.problem],
    ["Cause", answer.cause],
    ["Affected", answer.affected], ["Fix", answer.fix], ["Proof", answer.proof],
    ["Forum", proposalAdvice(answer.agreement)]],
});

const ON_TALK = { t: "You ask or correct something, and Claude answers.",
  b: "Claude reads the issue and the code again, without what it found." };

/** Asks whether the factory may take the issue, showing the evidence as often as asked. */
async function askTriage(term, record, { answer, fields }, talk, limits, outside) {
  showResult(term, record, {
    ...triageScreen(answer),
    headline: `The factory can take it. Risk: ${answer.tier.level}${
      isHigh(answer.tier) ? ", so you approve a plan before any code" : ""}. Spent: ${spent(record.data)}.`,
  });
  const { key, proposalHeld } = record.data;
  const { agreement, proposal } = answer;
  const forum = agreement.link || proposalHeld ? {} : (proposal?.title && { o: "post the proposal" })
    || (agreement.recommended ? { p: "prepare the proposal" } : {});
  const { closeToo = [] } = answer;
  if (answer.doNow) {
    delete answer.doNow;
    await record.save();
    if (closeToo.length > 0) await closeFirst({ term, record }, closeToo, outside);
    else if (forum.o) return "o";
  }
  for (;;) {
    const [other] = closeToo;
    if (await lookAtForum(record.data, limits, outside)) await record.save();
    const topic = record.data.forum;
    const says = forumSays(topic, outside.now());
    const waits = isWaiting(topic, outside.now());
    const { choices, what } = forumChoices(topic, outside.now(), limits.days);
    if (says && !term.page) term.say(`\n  ${says.title}. ${says.text}\n  ${says.url}\n`);
    // Only the page can ask again by itself.
    const watch = waits && term.page ? watchForum(record, limits, outside) : undefined;
    const main = (choices.n && "n") || (answer.waitFor ? "q" : "a");
    const choice = await term.ask(`${key}: ${says?.asks ? `${says.title.toLowerCase()}, ` : ""
      }may the factory take this issue?`,
      { ...choices, a: waits ? "accept without waiting" : "accept", r: "refuse", ...term.page ? {} : { d: "details" },
        ...other && { c: `close ${other.key} as ${other.resolution}` }, ...forum, ...ON_TRIAGE,
        ...!watch && { q: "decide later" } }, { view: "triage", main: waits ? "" : main, write: talk,
        proposal: waits ? undefined : { a: `Have the factory ${answer.work === "bug" ? "fix it" : "do it"}?`,
          n: "Have Claude read the answers on the forum?", q: "Wait before it starts?" }[main],
        waits: waits ? says.title : undefined, ready: watch?.ready,
        what: { ...what, a: `Claude works on it by itself${term.page && fields?.changes.length > 0
            ? ", and the factory corrects the issue as shown below" : ""}. You review the fix before it goes out.`,
          r: "The run ends, and you say why. The issue does not change.",
          c: "You see first what changes in it, then decide on this issue.",
          o: "You read the text first. It then goes on the forum under your name.",
          p: "Claude writes the text of the proposal, for you to read.", ...ON_TALK } })
      .finally(() => watch?.stop());
    if (watch?.came()) continue;
    if (choice === "c") {
      await closeFirst({ term, record }, closeToo, outside);
      continue;
    }
    if (choice === "k") {
      waitForAnswers(topic, limits.days, outside.now());
      await record.save();
      continue;
    }
    if (choice !== "d") return choice;
    for (const [title, text] of triageDetails(answer, fields)) {
      term.say();
      term.title(`  ${title}`);
      term.block(text);
    }
    term.say(`\n  Also in ${record.path("triage.md")}\n`);
  }
}

/**
 * Corrects the issue as the operator decides. Resolves to the exit code when they decide later, or, with
 * `talk`, to one of ON_TRIAGE: a wrong field never stops a run by itself.
 */
export async function correctFields({ term, record, agreed = false, talk }, outside) {
  const { data } = record;
  const { changes = [] } = data.stages.triage.result.fields ?? {};
  if (changes.length === 0 || data.corrected) return undefined;
  const reason = changes.some(({ field }) => field === "resolution") ? "resolve" : "correct";
  let problem;
  for (;;) {
    const chosen = agreed && !problem && outside.canCorrect(data.key) ? changes
      : await askFields({ term, key: data.key, changes, canWrite: outside.canCorrect(data.key), problem, reason,
        talk, tracker: trackerOf(data.key) });
    if (!chosen) return 3;
    if (Object.hasOwn(ON_TRIAGE, chosen)) return chosen;
    try {
      if (chosen.length > 0) {
        term.step(`Triage: ${reason === "resolve" ? "updating" : "correcting"} the issue…`);
        await outside.correctIssue(data.key, chosen);
      }
      data.corrected = chosen.map(({ text }) => text);
      await record.save();
      return undefined;
    } catch (error) {
      problem = oneLine(error.message);
    }
  }
}

/** The Triage, discussed as long as the operator wants, and their decision. Resolves as decideOnce(). */
export async function decide(context, outside) {
  const { term } = context;
  for (;;) {
    let message;
    const talk = { choice: "t", take: (text) => {
      message = text;
    } };
    const code = await decideOnce({ ...context, talk }, outside);
    if (code !== "t") return code;
    message ??= await term.line("\nWhat do you want to ask or correct? ", { cancel: true });
    if (message) await discussTriage(context, message, outside);
  }
}

/** Resolves to the exit code when the run goes no further, or to what the operator does instead, one of ON_TRIAGE. */
async function decideOnce({ term, record, config, talk }, outside) {
  const { data } = record;
  if (!await finishStage({ term, record, config, id: "triage", label: "Triage", run: triage }, outside)) return 3;
  const { result } = data.stages.triage;
  if (result.answer) {
    await writePage(record, "triage.md", { ...triageScreen(result.answer),
      details: triageDetails(result.answer, result.fields) });
  }
  const refusal = result.refusal ?? refusalFromAnswer(result.answer, result.noBrowser)
    ?? (data.taken && problemWithTaken(result.answer.work, data.taken));
  if (refusal) {
    outside.waits?.();
    // The operator's page shows it from the record.
    if (!term.page) {
      term.say();
      term.title(`${data.key}  ${oneLine(data.title)}`.trim());
      term.say("The factory does not take it.\n");
      term.block(refusal);
      if (result.answer) term.say(`\n  Details: ${record.path("triage.md")}`);
    }
    // What is wrong in the issue can be corrected all the same, and an issue that needs no fix can be closed.
    let code = data.outcome ? undefined : await correctFields({ term, record, talk }, outside);
    // Without anything to change in the issue, the answer to their last message would not be read.
    if (code === undefined && !data.outcome && data.triageTalk && !data.corrected) {
      const choice = await term.ask(`${data.key}: end here?`, { e: "end here", ...ON_TRIAGE, q: "decide later" },
        { view: "triage", write: talk,
          what: { e: "The factory leaves the issue as it is, for the reason above.", ...ON_TALK } });
      if (choice !== "e") code = Object.hasOwn(ON_TRIAGE, choice) ? choice : 3;
    }
    if (code !== undefined) return code;
    const { closeToo = [] } = result.answer ?? {};
    while (!data.outcome && closeToo.length > 0) {
      if (await closeFirst({ term, record }, closeToo, outside) === "later") return 3;
    }
    const closing = result.fields?.changes.find(({ field }) => field === "resolution");
    const closed = closing && data.corrected?.includes(closing.text) ? closing.to[0] : undefined;
    data.outcome ??= { state: "refused", by: "factory", reason: refusal, closed };
    await record.save();
    return 0;
  }
  const mayStart = !data.proposed || data.proposed === "easy";
  if (!data.outcome && !data.triageTalk && mayStart && startsAlone(config, result.answer)) {
    data.outcome = { state: "accepted", by: "factory" };
    await record.save();
  }
  if (!data.outcome) {
    outside.waits?.();
    let choice = await askTriage(term, record, result, talk, config.forum, outside);
    while (choice === "o") {
      if (await offerProposal({ term, record }, outside) === "later") return 3;
      choice = await askTriage(term, record, result, talk, config.forum, outside);
    }
    if (choice === "p" || choice === "n") {
      talk.take(choice === "p" ? PREPARE_PROPOSAL : READ_ANSWERS);
      return talk.choice;
    }
    if (Object.hasOwn(ON_TRIAGE, choice)) return choice;
    if (choice === undefined || choice === "q") {
      if (!term.page) term.say("\nRun the same command when you want to answer.");
      return 3;
    }
    if (choice === "a" && data.proposed) {
      for (;;) {
        const problem = await tooMany(data.key, config.maxUnderWay, outside.root, { accepting: true });
        if (!problem) break;
        term.say(problem);
        const now = await term.ask(`${data.key}: accept it all the same?`, { a: "accept it now", q: "decide later" },
          { view: "triage" });
        if (now !== "a") return 3;
      }
    }
    if (choice === "a") {
      // Days can pass before the operator answers.
      const { refusal: now, waits } = await readFacts({ term, record }, outside);
      if (waits) return 3;
      if (now) {
        term.say(`\nThe factory cannot take it any more. ${now}`);
        data.outcome = { state: "refused", by: "factory", reason: now };
        await record.save();
        return 0;
      }
    }
    data.outcome = choice === "a" ? { state: "accepted", by: "operator" }
      : { state: "refused", by: "operator", reason: await term.line("Why? ") ?? "" };
    // They wait for nobody any more.
    if (choice === "a" && !data.forum?.holds) delete data.forum?.waits;
    await record.save();
  }
  // An earlier start could not, or was stopped before it.
  if (data.outcome.state === "accepted") await assign({ term, record }, outside);
  // What the operator has not seen yet is shown to them with the fix.
  if (data.outcome.state === "accepted" && data.outcome.by === "factory") return undefined;
  // The page showed what is wrong in the issue next to the button.
  if (data.outcome.state === "accepted") return correctFields({ term, record, talk, agreed: term.page }, outside);
  term.say(`\n${data.key} is refused.`);
  return 0;
}
