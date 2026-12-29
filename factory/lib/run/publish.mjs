// The fix as the operator reads it, its summary and its texts, up to its pull request.
import { readFile } from "node:fs/promises";
import { fixDetails } from "../fix.mjs";
import { isLarge, modulesOf, testModulesOf } from "../modules.mjs";
import { mayMerge, maySend } from "../one-decision.mjs";
import { poms } from "../proof.mjs";
import {
  PUBLISH_ANSWER, askPublish, isEdited, readReplies, modelName, problemWithTexts, publishPrompt, writeReplies,
  writeTexts,
} from "../publish.mjs";
import { hash, sendBack } from "../review.mjs";
import { coverage, describeFinding, openFindings, reviewerDetails } from "../reviewer.mjs";
import { showResult, spent, writePage } from "../screens.mjs";
import { READ_TOOLS } from "../session.mjs";
import { picturesOf, shown } from "../show.mjs";
import { stageSession } from "../stage.mjs";
import { SUM_ANSWER, adviceOf, checkThem, problemWithSum, sumFacts, sumPrompt, toldOf } from "../sum.mjs";
import { adopt } from "../taken.mjs";
import { oneLine } from "../terminal.mjs";
import { describeCheck, describeWrong } from "../try.mjs";
import { checksOfUses, passedUses } from "../uses.mjs";
import { authorLog, finishStage, inSandbox, isPublished, isUnsent, mistakeOf } from "./common.mjs";
import { discuss } from "./discuss.mjs";
import { assign, correctFields, readFacts } from "./triage.mjs";

/** The result of the Manual test stage, which also finds what is wrong without the fix. */
const triedText = ({ checks, wrong }) => {
  const caused = wrong.filter(({ cause }) => cause === "fix").length;
  return `${checks.length} situations: ${[caused > 0 && `${caused} wrong because of the fix`,
    wrong.length > caused && `${wrong.length - caused} wrong without the fix too`].filter(Boolean).join(", ")
    || "nothing wrong"}.`;
};

export async function showFix(term, record, { answer, checked }) {
  const { reviewer } = record.data;
  const { views = [], looks = { wrong: [], old: [] }, nothing, failed, tried } = shown(record.data) ?? {};
  // The steps are in the details.
  const titles = (origin) => (tried?.wrong ?? []).filter(({ cause }) => cause === origin).map(({ title }) => title);
  const screen = {
    picture: answer.picture,
    fields: [["Background", answer.background], ["Change", answer.change], ["Elsewhere", answer.alike],
      ["Effect", answer.effect], ["If it turns out wrong", answer.ifWrong],
      ["Checked", checked.checks.join(" ")],
      ["Screenshots", failed ? `None could be taken: ${failed}` : nothing && `None: ${nothing}`],
      ["Tried by hand", tried?.failed ? `It could not be done: ${tried.failed}`
        : tried && triedText(tried)]],
    watchOut: [
      ...[...looks.wrong, ...titles("fix")].map((text) => `In XWiki: ${text}`),
      ...reviewer?.proof.matches === false ? [`The reviewer doubts the proof of the bug: ${reviewer.proof.why}`] : [],
      ...answer.watchOut, ...(answer.notChecked ?? []).map((text) => `Not checked: ${text}`),
      ...[...looks.old, ...titles("before")].map((text) => `In XWiki, without the fix too: ${text}`),
    ],
  };
  await writePage(record, "fix.md",
    { ...screen, details: [...tried?.wrong?.length > 0
      ? [["What is wrong in XWiki, and how to see it", tried.wrong.map(describeWrong).join("\n\n")]] : [],
    ...reviewerDetails(reviewer, tried), ...fixDetails(answer, checked.checks)] });
  showResult(term, record, {
    ...screen,
    headline: `The bug is fixed, and every check passes. Spent so far: ${spent(record.data)}.`,
    files: [["Details", "fix.md"], ["The fix", "fix.patch"],
      ...views.flatMap(({ title, before, after }) =>
        [[`${title}, before`, `shots/${before}`], [`${title}, after`, `shots/${after}`]])],
  });
  if (term.page) return;
  const { look } = record.data;
  if (look?.length > 0) {
    term.say("\n  Why it needs your full review");
    for (const why of look) term.item(why);
  }
  if (answer.replies?.length > 0) {
    term.say("\n  What was asked");
    for (const { comment, reply } of answer.replies) term.item(`${comment}: ${reply}`);
  }
  if (tried?.checks) {
    term.say("\n  What was tried in XWiki");
    for (const one of tried.checks) term.item(`${one.result}: ${describeCheck(one)}`);
  }
  if (reviewer) {
    const open = openFindings(reviewer.findings);
    term.say(open.length > 0 ? "\n  The reviewer suggests (not done)" : "\n  The reviewer has nothing left to say.");
    for (const finding of open) term.item(`${describeFinding(finding)} ${finding.why ?? ""}`.trim());
    const covered = coverage(reviewer, tried);
    if (covered.length > 0) term.say("\n  What was checked");
    for (const { name, how, why } of covered) term.item(`${name}: ${how}. ${why}`);
  }
}

/**
 * Has a session correct what the operator reads first, now that everything was checked. It is cheap, and what goes
 * wrong here stops nothing: they then read what it said before of the same fix, or what its author wrote. Resolves to
 * false when they stopped it.
 */
export async function sumUp({ term, record, config }, outside) {
  const { data } = record;
  if (!config.stages.sum) return true;
  const { checks } = data.stages.fix.result.checked;
  const facts = sumFacts(data, { issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")),
    checks: [...checks, ...checksOfUses(data)] });
  const patch = await readFile(record.path("fix.patch"));
  const of = hash(JSON.stringify(facts) + patch);
  const ofPatch = hash(patch);
  if (data.stages.sum?.result?.of === of) return true;
  const { result: earlier, last = earlier?.answer } = data.stages.sum ?? {};
  // Its sentences are true of the same code: only what was found since can change them.
  if (earlier?.answer && !earlier.failed && earlier.ofPatch === ofPatch) facts.earlierSummary = earlier.answer;
  if (last) Object.assign(data.stages.sum, { result: undefined, last });
  else delete data.stages.sum?.result;
  const run = async () => {
    try {
      const folder = record.path("checkout");
      const url = await outside.checkout(data.repository, folder);
      const name = `factory-${data.key.toLowerCase()}-sum`;
      const { stopped, answer } = await inSandbox(name, { record, config, folder, url, small: true }, async () => {
        await outside.sendPatch(name, patch);
        return stageSession({ term, record, config, id: "sum", label: "Summary", name, prompt: await sumPrompt(facts),
          schema: SUM_ANSWER, tools: READ_TOOLS, check: (given) => {
            const problem = problemWithSum(given);
            return problem && { problem };
          } }, outside);
      }, outside);
      return stopped ? { of, failed: oneLine(stopped, 500), answer: last } : { of, ofPatch, answer };
    } catch (error) {
      return { of, failed: oneLine(error.message, 500), answer: last };
    }
  };
  const done = await finishStage({ term, record, config, id: "sum", label: "Summary", run },
    { ...outside, works() {} });
  // A site that it was refused is not worth a question.
  data.stages.sum.pending = [];
  const { result: now } = data.stages.sum;
  if (now) delete data.stages.sum.last;
  const seen = [data.talk?.looked, data.talk?.byItself]
    .find((one) => one?.at && !one.cut && one.round === data.review?.round);
  if (now?.failed && now.answer && seen) {
    // The text is older than the check: the page then says that Claude looked, and does not offer it again.
    now.answer = { ...now.answer, checkable: false };
    data.talk.looked = seen;
  }
  await record.save();
  return done;
}

/**
 * Has what the last reader found to correct corrected before the operator sees the fix, once until they ask for
 * something else. Resolves to whether it goes back.
 */
export async function correctFirst({ term, record }, outside) {
  const { data } = record;
  const { decision, why } = adviceOf(data) ?? {};
  if (decision !== "correct" || data.review?.advised || !outside.isAgreed()) return false;
  data.review ??= { round: 1, comments: "" };
  data.review.advised = why;
  term.step("Summary: something must be corrected first, so the fix goes back…");
  await sendBack(record, await readFile(record.path("fix.patch")), { advised: [why] });
  return true;
}

/**
 * Has Claude check, once for each issue, what the summary says that nobody checked, when a session can. Resolves to
 * "sent" when the fix is wrong there, and goes back. The summary is written again otherwise, unless Claude could not
 * answer, which stops nothing. A factory started again leaves it to the operator, who has a button for it.
 */
export async function checkLeft(all, outside) {
  const { term, record } = all;
  const { data } = record;
  const { notChecked = [], checkable } = data.stages.sum?.result?.answer ?? {};
  if (!checkable || notChecked.length === 0 || data.talk?.byItself || data.talk?.looked
    || !outside.isAgreed()) return "ready";
  data.review ??= { round: 1, comments: "" };
  const answered = await discuss(all, { message: checkThem(notChecked), comments: "", edits: "", by: "factory",
    check: true }, outside);
  term.goesOn?.();
  if (answered === "later") return "stopped";
  const { talk, review } = data;
  talk.byItself = answered ? { at: talk.said.length - 1, round: review.round, cut: answered === "cut" } : {};
  const last = answered ? talk.proposed : [];
  if (last.length > 0) {
    term.step("Discussion: something is wrong with the fix, so it goes back…");
    await sendBack(record, await readFile(record.path("fix.patch")), { last });
    return "sent";
  }
  await record.save();
  return !answered || await sumUp(all, outside) ? "ready" : "stopped";
}

/** The session that writes the texts of the commit and of the pull request, with the fix at hand. */
async function compose({ term, record, config }, outside) {
  const { data } = record;
  const { key, title } = data;
  const folder = record.path("checkout");
  const source = await outside.checkout(record.data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const { fix: { result: { checked } }, reproduce } = data.stages;
  const { effect, change } = toldOf(data);
  // This is public: what the operator is warned of since is for them alone.
  const answer = { ...data.stages.fix.result.answer, effect, change };
  const log = await authorLog(record);
  const changes = await outside.readChanges(folder, "HEAD", patch);
  const url = data.publish?.url ?? data.taken?.url;
  const views = shown(data)?.views ?? [];
  const { type, affects } = JSON.parse(await readFile(record.path("issue.json"), "utf8"));
  const model = modelName(log);
  const branches = await outside.readBranches({ checkout: folder });
  const prompt = await publishPrompt({ key, title, type, affects, branches, url, alsoSolves: data.also,
    fix: { ...answer, functionalTests: [...answer.functionalTests, ...passedUses(data)] },
    checks: [...checked.checks, ...checksOfUses(data)],
    commitDoes: (url && data.respond?.done) || [answer.change], proof: reproduce.result.answer.tests,
    modules: modulesOf(changes, poms(folder, changes), isLarge(config, data.repository)),
    testModules: testModulesOf(changes, poms(folder, changes)),
    alone: isLarge(config, data.repository), model, views,
    tried: shown(data)?.tried?.checks, ...await mistakeOf(record) });
  term.step(`${key}  ${oneLine(title)}\nPublish: preparing the sandbox…`);
  const name = `factory-${key.toLowerCase()}-publish`;
  return inSandbox(name, { record, config, folder, url: source, small: true }, async () => {
    await outside.sendPatch(name, patch);
    const result = await stageSession({
      term, record, config, id: "publish", label: "Publish", name, prompt, schema: PUBLISH_ANSWER, tools: READ_TOOLS,
      check: (texts) => {
        const problem = problemWithTexts(texts, { key, title, model, url, pictures: picturesOf(views) });
        return problem && { problem };
      },
    }, outside);
    return result.stopped ? result : { ...result, of: hash(patch), told: toldId(data) };
  }, outside);
}

/** Tells what is said of a fix, and shown of it, from what was before its Summary and its last pictures. */
const toldId = (data) => {
  const { effect, change } = toldOf(data);
  return hash(JSON.stringify([effect, change, ...picturesOf(shown(data)?.views ?? [])]));
};

/**
 * Writes the texts, unless they are there for this fix already, and for what the operator reads of it. Those that they
 * edited are kept. Resolves to false when the session did not finish.
 */
export async function writeUp({ term, record, config }, outside) {
  const { data } = record;
  const fixId = hash(await readFile(record.path("fix.patch")));
  const told = toldId(data);
  const written = data.stages.publish?.result;
  // What the operator agreed to merge goes out with the texts that they read.
  if (data.publish?.fix === fixId && (data.publish.url || data.publish.told === told || mayMerge(data)
    || await isEdited(record, written?.answer))) return true;
  if (written?.of !== fixId || written.told !== told) delete data.stages.publish?.result;
  // As the summary, it only reads, and the operator waits for it.
  if (!await finishStage({ term, record, config, id: "publish", label: "Publish", run: compose },
    { ...outside, works() {} })) return false;
  await writeTexts(record, data.stages.publish.result.answer, fixId, told);
  return true;
}

/**
 * Publishes the approved fix, once the operator agrees to the texts. Resolves to "sent", "later", "back", "over" when
 * the pull request that it took over is not open any more, or "conflict" when it no longer merges into the main branch.
 */
export async function publish({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const fix = await readFile(record.path("fix.patch"));
  if (hash(fix) !== data.review.approved.fix) throw new Error("fix.patch is not what you approved: review it again");
  if (data.publish?.url && !isUnsent(data)) {
    await writeReplies(record);
    const { easy } = data.respond ?? {};
    if (easy && !easy.sent) {
      easy.sent = await readReplies(record);
      await record.save();
    }
    if (!await writeUp({ term, record, config }, outside)) return "later";
    return askPublish({ term, record, repository, agreed: maySend(data) || Boolean(easy),
      // Hours can pass before the operator answers. One that cannot be read is tried all the same.
      refuse: async () => await outside.isOpen(data.publish.url).catch(() => true) ? undefined
        : "The pull request was merged or closed." }, outside);
  }
  term.step("Publish: checking that nothing changed since…");
  // Days can pass before the operator answers.
  const { issue, refusal } = await readFacts({ record }, outside);
  if (refusal) {
    term.say(`\nIt cannot be published now. ${refusal}`);
    return "later";
  }
  if (data.title !== issue.title) {
    data.title = issue.title;
    if (maySend(data)) {
      // The operator agreed to texts with another title.
      delete data.review.approved.merge;
      delete data.review.approved.send;
      delete data.publish.fix;
      delete data.stages.publish.result;
      await record.save();
    }
  }
  await assign({ term, record }, outside);
  const agreed = maySend(data);
  if (await correctFields({ term, record, agreed }, outside) === 3) return "later";
  const wrong = data.taken && await adopt(record, { fix, fixId: hash(fix) }, outside);
  if (wrong === "over") {
    data.outcome = { state: "refused", by: "factory", late: true,
      reason: "The pull request was merged or closed before the factory sent what it added." };
    // The issue stays theirs, as the pull request is.
    delete data.assigned;
    await record.save();
    term.say(`\n${data.outcome.reason}`);
    return "over";
  }
  if (wrong) {
    term.say(`\nIt cannot be published now. ${wrong}`);
    return "later";
  }
  if (isPublished(data)) return "sent";
  if (!await writeUp({ term, record, config }, outside)) return "later";
  return askPublish({ term, record, repository, agreed,
    refuse: async () => data.taken && !await outside.isOpen(data.publish.url).catch(() => true)
      ? "The pull request was merged or closed." : (await readFacts({ record }, outside)).refusal }, outside);
}
