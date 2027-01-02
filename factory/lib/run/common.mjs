// What the stages of a run share: their sandbox, their turn, their result, and the session that wrote the fix.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { BUILD_WAIT_MS } from "../after-merge.mjs";
import { earlierFiles, keepFiles } from "../made.mjs";
import { MISTAKE, onlyTests } from "../only-tests.mjs";
import { mustPlan } from "../plan.mjs";
import { pullRequestsOf } from "../policy.mjs";
import { takeTurn, turnOf } from "../queue.mjs";
import { IS_SECRET, mayBeSecurity } from "../secret.mjs";
import { DISK_GB } from "../setup.mjs";
import { reviewAccess } from "../stage.mjs";
import { oneLine } from "../text.mjs";

/** How often the pull request is read while its checks run. */
export const WATCH_MS = 60_000;

/** How often it is read once they ended: each read takes some of the requests GitHub allows the operator in an hour. */
export const QUIET_MS = 300_000;

/** Runs `action` with a stage's sandbox, open to what the operator allowed, and removes it at the end. */
export async function inSandbox(name, { record, config, folder, url, small }, action, outside) {
  const base = await outside.prepare(name, { folder, url, small, hide: pullRequestsOf(record.data) });
  try {
    for (const entry of [...config.allowedAccess, ...record.data.allowed]) await outside.allowAccess(name, entry);
    // Those of the isolation check, which are not the stage's.
    await outside.takeRefusals(name);
    return await action(base);
  } finally {
    await outside.removeSandbox(name);
  }
}

/**
 * Runs `answer`, which has a session reply in the discussion `of`, with the files it `said` something with before.
 * What it shows with its reply is kept beside it: `files`, and why others are `left` out. A file that cannot be read
 * never costs the reply.
 */
export async function withFiles({ record, name, of, said }, answer, outside) {
  const earlier = await earlierFiles(record, of, said);
  await outside.sendFiles(name, earlier);
  const result = await answer();
  if (result.stopped) return { result };
  try {
    const { files, left } = await outside.takeFiles(name, earlier);
    // After the message of the operator.
    return { result, shown: { files: await keepFiles(record, of, said.length + 1, files), left } };
  } catch (error) {
    return { result, shown: { files: [], left: [oneLine(error.message)] } };
  }
}

/**
 * The issue as a stage gets it, with what the operator has for it: their pull request, if they gave it to the factory,
 * and what they agreed with Claude before the issue existed.
 */
export const withOperators = ({ taken, before }, issue) => ({ ...issue, ...taken && { takenOver: taken.url },
  ...before && { agreedBefore: { decided: before.decided, outOfScope: before.outOfScope } } });

export const keptIssue = async ({ data, path }) =>
  withOperators(data, JSON.parse(await readFile(path("issue.json"), "utf8")));

/** Takes back the last message of the operator, which got no answer: the page gives it to them, to send it again. */
export const giveBack = (talk, why) => {
  const { text } = talk.said.pop();
  talk.unanswered = { text, why };
  return text;
};

/**
 * Has Claude answer a `message` of the operator, who has not decided yet, in the discussion `talk`. `work(from, said)`
 * asks it: `from` is the session to go on with, kept as `session` in the run and in its `file`, and `said` what was
 * said before. Resolves to what stageSession() does, once `keep(result)` kept it, or to undefined without an answer.
 */
export async function answerIn(talk, { term, record, message, session, file, work, keep }) {
  const { data } = record;
  const said = [...talk.said];
  talk.said.push({ by: "operator", text: message });
  delete talk.unanswered;
  await record.save();
  term.step("Discussion: Claude is answering…");
  const from = existsSync(record.path(file)) ? data[session] : undefined;
  let result;
  let shown;
  try {
    ({ result, shown } = await work(from, said));
    if (!result.stopped) await keep(result);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (result.stopped) {
    giveBack(talk, oneLine(result.stopped));
    // The next message goes on with that session once more, then without it.
    if (from?.failed) delete data[session];
    else if (from) from.failed = true;
    await record.save();
    term.say(`Claude could not answer. ${oneLine(result.stopped)}`);
    term.say(`Your message was: ${message}`);
    return undefined;
  }
  talk.said.push({ by: "claude", text: result.answer.reply, ...shown });
  await record.save();
  return result;
}

/**
 * Keeps the session of the sandbox `name`, as `session` in the run and in its `file`, for the discussion of what it
 * answered. Without it, that only costs more.
 */
export const keepToDiscuss = ({ record, name, session, file }, outside) => async ({ id, costUsd }) => {
  try {
    await writeFile(record.path(file), await outside.saveSession(name, id));
    record.data[session] = { id, costUsd };
  } catch {
    delete record.data[session];
  }
};

/** The approved plan, as the stages that follow it get it; undefined when the change needs none. */
export const approvedPlan = ({ plan, stages }) => {
  if (!plan?.approved) return undefined;
  const { outcome, needsAccess, tier, reply, ...answer } = stages.plan.result.answer;
  return { ...answer, kinds: plan.approved.kinds, operatorAsked: plan.asked };
};

export const SESSION = "fix-session.tar";

/**
 * The session that wrote the fix, when it can go on: after a new plan, one that knows only that plan is better. A long
 * one that waited is not worth its price either: Claude reads all of it again, while a new one reads what was kept.
 */
export function fixSession({ data: { fixSession: kept, plan }, path }, { longSession: limits }, now) {
  if (!kept || !existsSync(path(SESSION)) || kept.plan !== plan?.approved?.at) return undefined;
  // One kept by an older version does not say when it was last read.
  const isDear = limits && kept.tokens > limits.tokens && !(now - kept.at <= limits.minutes * 60_000);
  return isDear ? undefined : kept;
}

/**
 * Keeps the session of the sandbox `name` for what comes next. Without it, that only costs more. `wrote` is false for
 * one that only discussed the fix: it was never told the rules of the Fix stage.
 */
export const keepSession = ({ record, name, wrote }, outside) => async ({ id, costUsd, tokens, at }) => {
  const { data } = record;
  try {
    await writeFile(record.path(SESSION), await outside.saveSession(name, id));
    data.fixSession = { id, costUsd, tokens, at, wrote, plan: data.plan?.approved?.at };
  } catch {
    delete data.fixSession;
  }
};

/** The mistake that the new tests catch, for the prompts, when the issue only asks for tests. */
export const mistakeOf = async ({ data, path }) => onlyTests(data)
  ? { deliberateMistake: await readFile(path(MISTAKE), "utf8") } : {};

/** The log of the session that wrote the change. */
export const authorLog = ({ data: { stages: { fix: { attempts }, reproduce } }, path }) =>
  readFile(path(attempts > 0 ? `fix-${attempts}-1.jsonl` : `reproduce-${reproduce.attempts}-1.jsonl`), "utf8")
    .catch(() => "");

/** The stages that build nothing: their sandbox is small, and one works beside another that builds. */
const READERS = ["triage", "sum", "publish", "close"];

/** Has the stage run to its end? Resolves to false when it stopped or waits for the operator. */
export async function finishStage({ term, record, config, id, label, run: stage }, outside) {
  const { data } = record;
  data.stages[id] ??= { attempts: 0, refusals: [] };
  const state = data.stages[id];
  if (state.result) return true;
  if (state.pending?.length > 0) {
    const { left } = await reviewAccess({ term, record, config, refusals: state.pending, stage: label }, outside);
    state.pending = left;
    await record.save();
    if (left.length > 0) return false;
  }
  outside.works();
  const result = await atWork(async () => {
    state.attempts += 1;
    delete state.stopped;
    delete state.isVulnerability;
    await record.save();
    if (!READERS.includes(id)) await outside.readyTemplate(data.repository, { say: (text) => term.step(text) });
    return stage({ term, record, config }, outside);
  }, { term, record, label, turn: turnOf(id, data), builds: !READERS.includes(id) }, outside);
  // What a stage says once its sandbox is taken away is no result, even for those that go on without one.
  term.goesOn?.();
  if (result.stopped) {
    state.stopped = result.stopped;
    if (result.vulnerability) state.isVulnerability = true;
  } else {
    state.result = result;
    // What was said of its stop is done with.
    if (data.stopTalk?.of === id) data.stopTalk.since = data.stopTalk.said.length;
  }
  await record.save();
  if (result.stopped && id === "fix" && mustPlan(data)) term.step(`Fix: ${result.stopped}`);
  else if (result.stopped) await tellStopped({ term, record, config }, label, result, outside);
  return !result.stopped;
}

/** Tells why a stage stopped, and who reported its `vulnerability` already. */
async function tellStopped({ term, record, config }, label, { stopped, vulnerability, asked }, outside) {
  const { key } = record.data;
  term.say();
  term.title(`${key}  ${label} stopped`);
  term.block(stopped);
  if (vulnerability) {
    term.block(await outside.alreadyReported(key.split("-")[0], { title: vulnerability, description: "" },
      config.known, { except: key }));
  }
  term.say(`\n  Its files:\n  ${record.folder}`);
  if (!asked) await term.tell(`${key}: ${label} stopped`);
}

/**
 * Stops at the stage `id` when its answer says that it is about a vulnerability, as the Fix stage does by itself: the
 * operator then says whether the run goes on privately. Resolves to whether it stopped.
 */
export async function stopAtVulnerability({ term, record, config, id, label }, outside) {
  const { data } = record;
  const state = data.stages[id];
  const { kinds, why } = state.result.answer?.tier ?? {};
  if (!kinds?.includes("security") || mayBeSecurity(data) || data.outcome?.state === "refused") return false;
  delete state.result;
  const stopped = `${IS_SECRET} ${why}`.trim();
  Object.assign(state, { stopped, isVulnerability: true });
  await record.save();
  await tellStopped({ term, record, config }, label, { stopped, vulnerability: why }, outside);
  return true;
}

/**
 * Has a green build that did not run the tests of the fix wait for one that does, as it proves nothing of the fix. When
 * there is none in time, the `branch` has that verdict, which the operator is told.
 */
export async function waitForTests({ term, key, branch }, outside) {
  const { verdict } = branch;
  if (verdict.state === "green" && verdict.missing.length > 0) {
    branch.unrun = { verdict, since: branch.unrun?.since ?? outside.now() };
    Object.assign(branch, { skipped: verdict.build, verdict: { state: "pending" } });
  } else if (verdict.state === "green") delete branch.unrun;
  // The cause of a red one is not known yet.
  if (verdict.state === "red") return;
  if (!branch.unrun || outside.now() - branch.unrun.since <= BUILD_WAIT_MS) return;
  branch.verdict = branch.unrun.verdict;
  delete branch.unrun;
  await term.tell(`${key}: no build of ${branch.name} ran the tests of the fix in 48 hours`);
}

export const SHOWN = "shown.patch";

/** Whether the run took over the pull request, and sent nothing to it yet. */
export const isUnsent = ({ taken, publish }) => Boolean(taken) && !publish.sent;

/** Whether the approved fix is on the pull request: `publish.fix` is an older one until the texts are written. */
export const isPublished = ({ publish, review }) => Boolean(publish?.url) && publish.sent === publish.fix
  && review.approved.fix === publish.sent;

/** How many issues wait for room on the disk: the first one tells the operator. */
let withoutRoom = 0;

/** Waits until the disk has room for a stage, which would otherwise fill it. Resolves to false when it is stopped. */
async function waitForRoom({ term, key, label }, outside) {
  withoutRoom += 1;
  try {
    if (withoutRoom === 1) await term.tell(`${key}: waiting for disk space`);
    for (;;) {
      const free = await outside.freeGigabytes();
      if (free >= DISK_GB) return true;
      term.step(`${label}: waiting for disk space: ${free} GB are free, and it needs ${DISK_GB} to start…`,
        { queued: true });
      if (await term.pause(WATCH_MS, { q: "stop here" }) === "q") return false;
    }
  } finally {
    withoutRoom -= 1;
  }
}

/**
 * Does the work of a stage when its turn comes, and there is room if it `builds`. The board names an issue while it
 * waits for its first one. It gives its turn back while there is no room, as other stages need none, and while it waits
 * for an answer of the operator.
 */
export async function atWork(action, { term, record, label, turn, builds }, outside) {
  const { data } = record;
  let told = false;
  let isStarted = false;
  const { result, left } = await takeTurn(async (aside) => {
    if (builds && await outside.freeGigabytes() < DISK_GB) return { noRoom: true };
    term.working?.(true);
    term.aside = async (ask, isLast) => {
      term.working?.(false);
      told = false;
      isStarted = true;
      const answer = await aside(ask, isLast);
      term.working?.(!isLast(answer));
      return answer;
    };
    try {
      return await action();
    } finally {
      delete term.aside;
      term.working?.(false);
    }
  }, { root: outside.root, stage: turn, reads: !builds, wait: async (ready) => {
    if (!told) {
      told = true;
      term.step(`${label}: waiting for its turn, after another issue…`, { queued: true, begun: isStarted });
      if (!data.title) {
        // Triage tells what is wrong with an issue that cannot be read.
        data.title = await outside.readIssue(data.key).then((issue) => issue?.title, () => undefined);
        await record.save();
      }
    }
    return await term.pause(WATCH_MS, isStarted ? {} : { q: "stop here" }, ready) === "q";
  } });
  if (left) return { stopped: "You stopped it before its turn came.", asked: true };
  if (!result.noRoom) return result;
  return await waitForRoom({ term, key: data.key, label }, outside)
    ? atWork(action, { term, record, label, turn, builds }, outside)
    : { stopped: "You stopped it before there was room on the disk.", asked: true };
}
