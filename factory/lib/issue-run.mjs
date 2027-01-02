// `factory run <KEY>`: today, Triage, the operator's decision on it, Reproduce, the fix with its checks, its review by
// another session, then by the operator, the pull request, and what comes up there.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chooseReviewer } from "./ask-reviewer.mjs";
import { conflictItem } from "./conflict.mjs";
import { createProposed } from "./discuss.mjs";
import { followHold } from "./forum-wait.mjs";
import { codeSize, whyLook } from "./one-decision.mjs";
import { mustPlan } from "./plan.mjs";
import { editPost, sendPrepared, takeOthers } from "./prepared.mjs";
import { askReplies, readReplies, readTexts, writeReplies } from "./publish.mjs";
import { archiveRecord, checkKey, finished, openRecord, tooMany, withLock } from "./record.mjs";
import { keepAnswers } from "./respond.mjs";
import { isSilent } from "./patches.mjs";
import { hash, reviewFix } from "./review.mjs";
import { closeOut } from "./run/after.mjs";
import { reviewAlone, usesAlone } from "./run/check.mjs";
import { finishStage, giveBack, isPublished } from "./run/common.mjs";
import { discuss } from "./run/discuss.mjs";
import { publishPrivately, waitPrivately } from "./run/private.mjs";
import { checkLeft, correctFirst, publish, sumUp, writeFixPage, writeUp } from "./run/publish.mjs";
import { endedMeanwhile, respond, sendsAlone, sendToMain, tellSent, watch } from "./run/pull.mjs";
import { dropBuilt, showAlone } from "./run/show.mjs";
import { discussStop } from "./run/stopped.mjs";
import { assign, decide } from "./run/triage.mjs";
import { world } from "./run/world.mjs";
import { agreeOnPlan, fix, prove } from "./run/write.mjs";
import { agreedBefore } from "./spec.mjs";
import { toldOf } from "./sum.mjs";
import { leftOut, sort } from "./usual.mjs";
import { asIssue, hasNoIssue } from "./no-issue.mjs";
import { isAsItWas, takeOver } from "./taken.mjs";
import { asSecret, goPrivately, isSecret, stayPrivate } from "./secret.mjs";
import { oneLine } from "./text.mjs";

/**
 * The Fix stage, its checks and its reviews, as often as it is sent back, then its publication and what comes up on
 * the pull request. Resolves to the exit code, or to undefined when there is nothing to do but watch it.
 */
async function repair({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  for (;;) {
    if (data.respond?.items && await respond({ term, record, config }, outside) === "later") return 3;
    if (await endedMeanwhile({ term, record }, outside)) return undefined;
    const stopped = await agreeOnPlan({ term, record, config }, outside);
    if (stopped !== undefined) return stopped;
    if (!await finishStage({ term, record, config, id: "fix", label: "Fix", run: fix }, outside)) {
      if (mustPlan(data)) continue;
      return 3;
    }
    keepAnswers(data.respond, data.stages.fix.result.answer);
    // The reviewer can send the fix back before the next pictures, and the author then answers something else.
    if (data.pictured) data.pictured.replies ??= data.stages.fix.result.answer.replies;
    await record.save();
    if (!data.review?.approved) {
      let verdict = await reviewAlone({ term, record, config }, outside);
      if (verdict === "ready") verdict = await usesAlone({ term, record, config }, outside);
      if (verdict === "ready") verdict = await showAlone({ term, record, config }, outside);
      if (verdict === "stopped") return 3;
      if (verdict === "sent") continue;
      if (!await sumUp({ term, record, config }, outside)) return 3;
      if (await correctFirst({ term, record }, outside)) continue;
      verdict = await checkLeft({ term, record, config }, outside);
      if (verdict === "stopped") return 3;
      if (verdict === "sent") continue;
    }
    if (data.review?.approved && isPublished(data)) {
      // All that the operator asked for until now is out. What comes later can be lost to a merge.
      data.publish.answered = data.review.asked?.length ?? 0;
      await record.save();
      const easy = data.respond?.easy;
      if (data.respond?.replies?.length > 0) {
        await writeReplies(record);
        if (easy) easy.sent ??= await readReplies(record);
        if (await askReplies({ term, record, repository, agreed: Boolean(easy) }, outside) === "later") return 3;
      }
      if (easy) await tellSent({ term, record }, easy.sent ?? {});
      return undefined;
    }
    let decision = "approved";
    if (!data.review?.approved) {
      const fix = await readFile(record.path("fix.patch"));
      const changes = await outside.readChanges(record.path("checkout"), "HEAD", fix);
      const asItWas = isAsItWas(data, hash(fix));
      data.lines = codeSize(changes);
      if (config.oneDecision) {
        const silent = await isSilent(record.path("checkout"), fix, outside.comparePatches);
        const look = () => whyLook(config, data, changes, silent);
        const out = await leftOut(outside.root);
        if (await sendsAlone({ term, record, config }, sort(look(), config, out).look, outside)) continue;
        const { asks } = data.respond ?? {};
        const more = asks?.fix === hash(fix) ? asks.why : [];
        const reasons = [...new Set([...look(), ...more])];
        // Those of the earlier rounds count too: the operator may have had the fix changed because of one.
        data.reasons = [...new Set([...data.reasons ?? data.look ?? [], ...reasons])];
        Object.assign(data, sort(reasons, config, out));
      }
      await record.save();
      // What is published of a private fix is written once it can be.
      const texts = Boolean(config.oneDecision) && !isSecret(data);
      if (texts && !asItWas && !await writeUp({ term, record, config }, outside)) return 3;
      await writeFixPage(record, { ...data.stages.fix.result, answer: toldOf(data) });
      const stopLooking = followHold(record, config.forum, outside, (why) => term.tell(`${data.key}: ${why}`));
      decision = await reviewFix({ term, record, asItWas, texts: texts && (asItWas || await readTexts(record)),
        usual: data.look?.length === 0,
        discuss: (said) => discuss({ term, record, config }, said, outside),
        create: () => createProposed({ term, record, config }, outside),
        prepared: { edit: () => editPost({ term, record }, outside), take: () => takeOthers({ term, record }, outside),
          all: () => sendPrepared({ term, record }, outside) },
        choose: () => chooseReviewer({ term, key: data.key, repository, changes, open: Boolean(data.publish?.url) },
          outside) }, outside).finally(stopLooking);
    }
    // A fix that the comments did not change has nothing to send but its replies.
    if (decision === "approved" && hash(await readFile(record.path("fix.patch"))) === data.publish?.sent) {
      data.publish.fix = data.publish.sent;
      if (data.asked?.merge) data.review.approved.merge = true;
      continue;
    }
    if (decision === "approved") {
      if (await endedMeanwhile({ term, record }, outside)) return undefined;
      const send = isSecret(data) ? publishPrivately : publish;
      decision = await send({ term, record, config }, outside);
      if (decision === "conflict") {
        await term.tell(`${data.key}: the main branch changed, and the fix conflicts with it. The factory solves it, `
          + "then shows it to you again");
        await sendToMain({ term, record, items: [{ number: 1, ...conflictItem({ base: "the main branch" }) }] },
          outside);
        continue;
      }
      if (decision === "back") {
        delete data.review.approved;
        // Nobody was asked yet: the operator chooses again.
        if (!data.publish?.url) delete data.asked;
        await record.save();
      }
    }
    if (decision === "over") return 0;
    if (decision === "later") return await endedMeanwhile({ term, record }, outside) ? undefined : 3;
  }
}

/**
 * The same `term`, which keeps in the record who answered what, when, and how long the question waited for them. A
 * stage that asks something does not keep the others waiting.
 */
function keepingAnswers(term, record, { onAnswer }) {
  const { data } = record;
  /** A question that is asked again, by a factory started again for instance, waits since the first time. */
  const asked = async (question) => {
    if (Object.hasOwn(data.waiting ?? {}, question)) return;
    data.waiting = { ...data.waiting, [question]: new Date().toISOString() };
    await record.save();
  };
  const keep = async (question, answer, later) => {
    if (answer === undefined) return answer;
    onAnswer();
    data.answers = [...data.answers ?? [], { question: oneLine(question), answer: oneLine(answer), by: data.operator,
      at: new Date().toISOString(), waitedMs: later || !data.waiting?.[question] ? undefined
        : Date.now() - Date.parse(data.waiting[question]) }];
    if (!later) delete data.waiting?.[question];
    await record.save();
    return answer;
  };
  const kept = { ...term,
    ask: async (title, choices, ...rest) => {
      // Someone else is waited for: it does not count as time that the operator let it wait.
      if (rest[0]?.waits) delete data.waiting?.[title];
      else await asked(title);
      const ask = async () => {
        const choice = await term.ask(title, choices, ...rest);
        await keep(title, choices[choice], choice === "q");
        return choice;
      };
      if (!kept.aside) return ask();
      // With `ends`, the stage has nothing left to do once they answer "later".
      const { ends } = rest[0] ?? {};
      return kept.aside(ask, (choice) => Boolean(ends) && choice === "q");
    },
    line: async (prompt, ...rest) => {
      await asked(prompt);
      return keep(prompt, await term.line(prompt, ...rest));
    } };
  return kept;
}

/** The record of `key`; undefined when there is none or it is damaged, which must not keep it from being set aside. */
const readable = async (key, root) => existsSync(join(root, "runs", key))
  ? openRecord(key, root).catch(() => undefined) : undefined;

/**
 * Sets the record of `key` aside, without its code: git loses the copies that are in a folder which moves. What cannot
 * be given back goes with the record.
 */
async function putAway(key, record, outside) {
  const code = record && await outside.dropCode(record.folder).catch(() => undefined);
  if (code) {
    record.data.code = code;
    await record.save();
  }
  await archiveRecord(key, outside.root);
}

/** Sets the run on `key` aside for good. The issue is nobody's again, unless its pull request is there. */
export async function setAside(key, say, outside = world) {
  await withLock(async () => {
    const record = await readable(key, outside.root);
    if (record && !record.data.publish?.url) await assign({ term: { say }, record, back: true }, outside);
    await putAway(key, record, outside);
  }, outside.root, join("runs", `${key}.lock`));
}

/**
 * Starts, or goes on with, the run on `key`; `restart` sets the previous one aside. One that goes on because the
 * factory was `restarted` leaves out what is only worth it once, until it works or the operator answers. With a
 * `message` of the operator about why it stopped, Claude answers it, and it goes no further. Resolves to the exit
 * code: 0 when the issue is refused or its pull request closed, 3 when the run stopped or waits for the operator.
 */
export async function runIssue(key, given, { restart = false, restarted, proposed, taken: asked, small: agreed,
  message } = {},
  outer = world) {
  checkKey(key);
  const end = await withLock(async () => {
    const config = await outer.readConfig();
    await outer.loadTrackers();
    const previous = await readable(key, outer.root);
    const kept = previous?.data ?? {};
    const small = agreed ?? kept.small;
    const own = small ?? asked ?? kept.taken;
    const repository = small || own?.noIssue ? own.repository : await outer.findRepository(key, config, outer.root);
    // What the factory proposes counts once the operator accepts it.
    const problem = proposed ? undefined : await tooMany(key, config.maxUnderWay, outer.root, { restart });
    if (problem) throw new Error(problem);
    // The new run answers for the issue that the previous one took.
    const { assigned, taken: before } = restart ? kept : {};
    // It may have other commits since.
    const taken = asked ?? (before && await outer.readTaken(`gh:${before.repository}#${before.number}`)
      .catch(({ message }) => {
        throw new Error(`${before.url} cannot be taken over again. ${message} Take ${key} off the board instead.`);
      }));
    if (restart) await putAway(key, previous, outer);
    const record = await openRecord(key, outer.root);
    const { data } = record;
    if (data.code) await outer.bringCode(record, outer);
    if (assigned) {
      data.assigned = assigned;
      await record.save();
    }
    if (restart && isSecret(kept)) {
      stayPrivate(data, kept, { at: outer.now() });
      // At once: started again without it, the run would be public.
      await record.save();
    }
    if (taken) await takeOver(record, taken);
    if (small) data.small = small;
    data.before ??= await agreedBefore(outer.root, key);
    data.repository = repository;
    data.operator ??= await outer.operator();
    const isNew = !proposed && !own && !data.secret && !data.stages.triage;
    if (isNew && await outer.isConfidential(key)) goPrivately(data, { at: outer.now(), restricted: true });
    if (isNew) await record.save();
    // Kept now: what the factory proposes must not count as what the operator started.
    if (proposed) {
      data.proposed = proposed;
      await record.save();
    }
    given.follow?.(record);
    if (!message) {
      delete data.halted;
      delete data.noSecurity;
    }
    let isAgreed = !restarted;
    const agree = () => {
      isAgreed = true;
    };
    const term = keepingAnswers(given, record, { onAnswer: agree });
    for (const talk of [data.triageTalk, data.planTalk, data.talk, data.stopTalk]) {
      if (talk?.said.at(-1)?.by === "factory") talk.said.pop();
      if (talk?.said.at(-1)?.by !== "operator") continue;
      const text = giveBack(talk, "The factory stopped before.");
      await record.save();
      term.say(`The factory stopped before Claude answered. Your message was: ${text}`);
    }
    const refused = data.secret && await outer.whyNoSecurity(repository);
    if (refused) throw new Error(refused);
    const known = hasNoIssue(data) ? asIssue(data, outer) : outer;
    const outside = { ...isSecret(data) ? asSecret(data, known) : known, works: agree, isAgreed: () => isAgreed };
    const context = { term, record, config };
    if (message) {
      await discussStop(context, message, outside);
      return 3;
    }
    // A run published before the factory watched its pull request.
    if (data.publish?.url && !data.publish.commits) {
      data.publish = { commits: [data.publish.commit], sent: data.publish.fix, ...data.publish };
    }
    // One that was stopped before its end was kept still has to give the issue back.
    const wasOver = finished(data) && Boolean(data.endedAt);
    const work = async () => {
      for (;;) {
        if (data.after?.done) {
          term.say(`\nThe pull request is merged: ${data.publish.url}`);
          return 0;
        }
        if (data.after) return closeOut(context, outside);
        const code = await decide(context, outside) ?? await prove(context, outside) ?? await repair(context, outside);
        if (code !== undefined) return code;
        // What comes up from now on is what the operator lets it watch for.
        agree();
        const end = await (isSecret(data) ? waitPrivately : watch)(context, outside);
        if (end !== undefined) return end;
      }
    };
    const code = await work();
    // Closing the issue chose who has it.
    if (data.outcome?.state === "refused" && !data.outcome.closed) await assign({ term, record, back: true }, outside);
    // What the board tells the operator, until they have seen it.
    if (!wasOver && finished(data)) {
      data.endedAt = new Date(outer.now()).toISOString();
      await record.save();
      await dropBuilt(record);
      // It is only space: without it, the board tries again when it starts.
      const kept = await outer.dropCode(record.folder).catch(() => undefined);
      if (kept) {
        data.code = kept;
        await record.save();
      }
    }
    return code;
  }, outer.root, join("runs", `${key}.lock`));
  // The operator starts the issue again, from a question about its Triage.
  return end === "b" ? runIssue(key, given, { restart: true }, outer) : end;
}
