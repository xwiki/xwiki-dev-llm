// The pull request of a run while it is open: what comes up there, its reviewer, and its merge.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { ANSWERS, answerOf, chooseReviewer, day } from "../ask-reviewer.mjs";
import { conflictItem, conflictText } from "../conflict.mjs";
import { createProposed, problemWithProposed } from "../discuss.mjs";
import { agreedTo, isEasy, whyAsk } from "../easy-answers.mjs";
import { goOnAsPlanned, isHeld, lookAtHold, objections, waitLonger } from "../forum-wait.mjs";
import { RESOLUTIONS } from "../issue-fields.mjs";
import { mayMerge } from "../one-decision.mjs";
import { finishPublishing } from "../publish.mjs";
import { jenkinsBuild, numberOf } from "../pull-request.mjs";
import {
  RESPOND_ANSWER, askItems, askStrangers, askToRead, findNews, keepHandled, needsNothing, overall, problemWithAnswer,
  respondPrompt, solvedItem, toItems,
} from "../respond.mjs";
import { hash, sendBack } from "../review.mjs";
import { READ_TOOLS } from "../session.mjs";
import { stageSession } from "../stage.mjs";
import { adviceOf } from "../sum.mjs";
import { waitsForOthers } from "../taken.mjs";
import { oneLine } from "../text.mjs";
import { closeOut } from "./after.mjs";
import { QUIET_MS, WATCH_MS, finishStage, inSandbox, isPublished, isUnsent } from "./common.mjs";

/** How long to leave GitHub alone when it refuses more requests. */
const LIMITED_MS = 600_000;

// How long GitHub can take to show a commit. After that, someone took it back.
const LATE_MS = 1_800_000;

/** How often a red build is read before Claude looks at it without its log: half an hour, for a server that is off. */
const MAX_UNREAD = 30;

/** Whether an item needs the main branch as it is now. */
const isOfMain = ({ kind }) => kind === "conflict" || kind === "main";

/**
 * Moves the fix to the main branch as it is now, and sends it back to the Fix stage to solve the conflicts, along with
 * the other `items`. The checkout itself moves when that stage starts, so that a run stopped in between goes on.
 */
export async function sendToMain({ term, record, items, more }, outside) {
  const { data } = record;
  const { review } = data;
  term.step("Merging the main branch into the fix…");
  const fix = await readFile(record.path("fix.patch"));
  const { onto, patches: [patch, proof], ...found } = await outside.mergeIntoMain({ checkout: record.path("checkout"),
    patches: [fix, await readFile(record.path("reproduce.patch"))] });
  const file = `review-${review.round}-proof.patch`;
  await writeFile(record.path(file), proof);
  // The operator's copy still holds the fix as it was.
  review.operatorPatch = `review-${review.round}-before.patch`;
  await writeFile(record.path(review.operatorPatch), fix);
  // What the reviewer reads next is compared with a fix for the same main branch.
  if (data.reviewer?.last) data.reviewer.last = `review-${review.round}.patch`;
  await sendBack(record, patch, { more, onto: { commit: onto, proof: file },
    items: items.map((item) => isOfMain(item) ? { ...item, ...conflictText(found) } : item) },
    { asNew: true });
}

/** The session that judges what came up on the pull request, with the fix at hand. */
async function judge({ term, record, config }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const { answer: { change, effect, approach } } = data.stages.fix.result;
  const items = data.respond.items.filter(({ decision }) => !decision);
  // Without it, the tracker itself refuses what is wrong in an issue to create.
  const project = await outside.readProject(data.key.split("-")[0]).catch(() => undefined);
  const prompt = await respondPrompt({
    issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")), fix: { change, effect, approach },
    items: items.map(({ id, thread, allowed, ...item }) => item), project,
  });
  term.step(`${data.key}  ${oneLine(data.title)}\nRespond: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-respond`;
  return inSandbox(name, { record, config, folder, url }, async () => {
    await outside.sendPatch(name, patch);
    return stageSession({
      term, record, config, id: "respond", label: "Respond", name, prompt, schema: RESPOND_ANSWER, tools: READ_TOOLS,
      check: async (answer) => {
        const problem = answer.outcome !== "done" ? undefined : problemWithAnswer(answer, items)
          ?? await problemWithProposed(answer.items.flatMap(({ issues = [] }) => issues),
            { key: data.key, own: project, read: outside.readProject });
        return problem && { problem };
      },
    }, outside);
  }, outside);
}

/**
 * Decides what to do about the items that wait, and does it, up to the Fix stage. Resolves to "fix" when the fix goes
 * back, to "done", or to "later".
 */
export async function respond({ term, record, config }, outside) {
  const { data } = record;
  const { respond: state, review } = data;
  const keepFromMerging = async () => {
    // With someone else's review, the merge waits for their approval of what comes out of it.
    if (!mayMerge(data) || data.asked) return;
    // They agreed to the merge without knowing this.
    setMerge(data, false);
    await record.save();
    await term.tell(`${data.key}: something new came up on the pull request, so it is not merged by itself`);
  };
  const asked = state.items.filter(({ kind, allowed, outsider }) => kind === "comment" && !allowed && outsider);
  if (asked.length > 0) await keepFromMerging();
  // What the person asked for a review writes is never ignored without the operator, even if they cannot commit.
  const strangers = await askStrangers({ term, key: data.key, repository: data.repository, comments: state.muted
    ? asked.filter(({ author }) => author.toLowerCase() === data.asked?.login.toLowerCase()) : asked });
  if (!strangers) return "later";
  if (strangers.mute) state.muted = true;
  const kept = state.items.filter((item) => !asked.includes(item) || strangers.kept.includes(item));
  const ignored = state.items.filter((item) => !kept.includes(item));
  keepHandled(state, ignored);
  state.items = kept.map((item) => ({ ...item, allowed: true }));
  if (kept.length === 0) delete state.items;
  await record.save();
  if (kept.length === 0) return "done";
  // Without anyone asked, what came up already took back the merge.
  const after = mayMerge(data) && data.asked && `once ${data.asked.login} approved it and its checks pass`;
  if (state.items.some(({ decision }) => !decision)) {
    // Each reading costs a session, even when it changes nothing.
    const read = state.rounds.read ?? 0;
    if (read >= config.stages.respond.rounds.read && state.askedAt !== read) {
      await keepFromMerging();
      const choice = await askToRead({ term, key: data.key, items: state.items, read, after });
      if (choice === "later") return "later";
      if (choice === "leave" || choice === "hold") {
        if (choice === "hold") setMerge(data, false);
        keepHandled(state, state.items);
        delete state.items;
        await record.save();
        return "done";
      }
      // A session that stops midway goes on without asking again.
      state.askedAt = read;
      await record.save();
    }
    if (!await finishStage({ term, record, config, id: "respond", label: "Respond", run: judge }, outside)) {
      return "later";
    }
    const { answer } = data.stages.respond.result;
    state.items = state.items.map((item) => ({ ...item,
      ...answer.items.find(({ number }) => number === item.number && !item.decision) }));
    delete data.stages.respond.result;
    state.rounds.read = (state.rounds.read ?? 0) + 1;
    await record.save();
  }
  let decided = { items: state.items };
  delete state.easy;
  const nothing = state.items.every(needsNothing);
  if (!nothing) {
    await keepFromMerging();
    const kinds = [...new Set(state.items.filter(({ decision }) => decision === "fix").map(({ kind }) => kind))];
    const caps = config.stages.respond.rounds;
    const tooMany = kinds.some((kind) => (state.rounds[kind] ?? 0) >= caps[kind])
      && "The fix was already corrected as often as the factory does by itself.";
    // A correction needs no answer now: the operator reviews it before it goes out.
    if (!tooMany && isEasy(config, state.items)) state.easy = agreedTo(data);
    else if (tooMany || state.items.some(({ decision }) => decision !== "fix")) {
      decided = await askItems({ term, key: data.key, items: state.items, tooMany, after });
    }
  }
  if (!decided) return "later";
  const { items, more, hold, first } = decided;
  if (first && !await solveFirst({ term, record, config, issue: first }, outside)) return "later";
  // What they are not asked about, they are told.
  if ((nothing || state.easy) && items.some(({ kind }) => kind === "check")) {
    await term.tell(`${data.key}: a check of the pull request is red, but not because of the fix`);
  }
  const [remark] = nothing && mayMerge(data) ? items.filter(({ kind }) => kind === "comment") : [];
  if (remark) {
    await term.tell(`${data.key}: the pull request is still merged by itself, as nothing is to do about what `
      + `${remark.author} wrote: ${oneLine(remark.body, 200)}`);
  }
  if (hold) setMerge(data, false);
  const toFix = items.filter(({ decision }) => decision === "fix");
  state.replies = items.filter(({ kind, reply, decision }) => kind === "comment" && (reply || decision === "fix"))
    .map(({ number, decision, reply, id, author, body, thread }) =>
      ({ number, fixed: decision === "fix", draft: reply ?? "", comment: { id, author, body, thread } }));
  // Kept for the lessons, without the words of anyone who cannot commit, nor of a session that read them.
  state.corrected = [...state.corrected ?? [], ...toFix.filter((item) => !isOfMain(item) && !item.outsider)
    .map(({ kind, title, body, url }) => ({ kind, title, body, url }))];
  keepHandled(state, items);
  state.last = items.map(({ number, kind, title, url, decision, why, evidence }) =>
    ({ number, kind, title, url, decision, why, evidence }));
  delete state.items;
  delete state.done;
  if (toFix.length === 0) {
    await record.save();
    return "done";
  }
  state.silences = [...state.silences ?? [], ...toFix.flatMap(({ silences = [] }) => silences)];
  for (const kind of new Set(toFix.map((item) => item.kind))) state.rounds[kind] = (state.rounds[kind] ?? 0) + 1;
  state.correcting = true;
  if (more) review.asked = [...review.asked ?? [], { comments: "", edits: "", more: `On the pull request: ${more}` }];
  if (toFix.some(isOfMain)) {
    await sendToMain({ term, record, items: toFix, more }, outside);
    return "fix";
  }
  await sendBack(record, await readFile(record.path("fix.patch")), { items: toFix, more }, { asNew: true });
  // The operator's copy holds this fix: nothing in it is unsent.
  review.operatorPatch = review.sentPatch;
  if (state.easy) Object.assign(state.easy, { from: review.sentPatch, round: review.round });
  await record.save();
  return "fix";
}

/**
 * Whether the correction goes out without the operator, which it is then approved for. Otherwise `respond.asks` keeps
 * why, for the page.
 */
export async function sendsAlone({ term, record, config }, look, outside) {
  const { data } = record;
  const { easy } = data.respond ?? {};
  if (!easy?.from) return false;
  const fix = await readFile(record.path("fix.patch"));
  const before = await readFile(record.path(easy.from));
  const patch = await outside.comparePatches(record.path("checkout"), "HEAD", before, fix);
  const why = whyAsk(config, data, { patch, look, agreed: easy, advice: adviceOf(data) });
  if (why.length > 0) {
    delete data.respond.easy;
    data.respond.asks = { fix: hash(fix), why };
    await record.save();
    return false;
  }
  term.step("The correction is small and needs no decision, so it goes out without asking you…");
  data.review.approved = { at: new Date(outside.now()).toISOString(), fix: hash(fix), byItself: true };
  await record.save();
  return true;
}

/**
 * Creates the `issue` of what a check found in older code, once the operator agrees to its text, and has the factory
 * work on it. The pull request then waits for it. Resolves to false when they decide later.
 */
async function solveFirst({ term, record, config, issue }, outside) {
  const { data } = record;
  const talk = data.talk ??= { said: [], toApply: [], issues: [] };
  const known = talk.created?.length ?? 0;
  const { edited } = talk;
  // The factory can have stopped while it asked about this one.
  const others = talk.issues.filter(({ first }) => !first);
  talk.issues = [{ ...issue, first: true }, ...others];
  await createProposed({ term, record, config, back: "decide later" }, outside);
  const created = talk.created?.[known];
  // The operator's text is there again the next time.
  if (!created) Object.assign(issue, talk.issues[0]);
  Object.assign(talk, { issues: others, edited });
  if (created) data.first = created;
  await record.save();
  if (!created) return false;
  const { key } = created;
  const problem = await outside.begin?.(key);
  if (outside.begin && !problem) term.say(`The factory works on ${key}. This pull request waits for it.`);
  else term.say(`This pull request waits for ${key}, which you still have to start. ${problem ?? ""}`.trim());
  return true;
}

/** Tells the operator what went out in their name without asking them, which the page keeps. */
export async function tellSent({ term, record }, sent) {
  const { data } = record;
  const { respond: state, publish: { url } } = data;
  delete state.easy;
  state.last = state.last.map((item) => ({ ...item, sent: sent[item.number] }));
  await record.save();
  await term.tell(`${data.key}: Claude answered a comment on ${url} by itself. The page shows what it sent`);
}

/** Whether the pull request was merged or closed before its correction was sent, which is then given up. */
export async function endedMeanwhile({ term, record }, outside) {
  const { data } = record;
  if (!data.publish?.url || (data.review?.approved && isPublished(data))) return false;
  // One that cannot be read now is read again before anything is sent.
  if (await outside.isOpen(data.publish.url).catch(() => true)) return false;
  if (isUnsent(data)) {
    // What was merged is not what the factory has: it knows nothing of its tests.
    const { answer } = data.stages.fix.result;
    data.stages.fix.result = { answer: { ...answer, proof: [], guards: [], functionalTests: [],
      change: `What is in ${data.publish.url}: the factory did not send what it had added.` },
    checked: { checks: [] } };
    data.stages.reproduce.result.answer.tests = [];
  }
  // What follows the merge is about the fix that was sent.
  const { fix, sum, reproduce } = data.publish.about ?? {};
  // The correction can have another proof.
  if (reproduce) data.stages.reproduce.result = reproduce;
  if (fix) data.stages.fix.result = fix;
  // One that an older version of the factory sent.
  else data.stages.fix.result ??= { answer: data.review.previous, checked: { checks: [] } };
  if (sum) data.stages.sum = sum;
  else if (fix) delete data.stages.sum;
  if (existsSync(record.path("sent.patch"))) {
    await writeFile(record.path("fix.patch"), await readFile(record.path("sent.patch")));
  }
  // The comments that the correction was for, and those that no answer went to, are read again after the merge.
  const { respond } = data;
  const lost = (respond?.replies ?? []).map(({ comment }) => comment.id);
  if (lost.length > 0) {
    respond.handled = respond.handled.filter((id) => !lost.includes(id));
    respond.replies = [];
  }
  await record.save();
  term.say("\nThe pull request was merged or closed meanwhile: the correction is not sent.");
  await term.tell(`${data.key}: the pull request was merged or closed before its correction was sent`);
  return true;
}

const WATCHED = {
  none: "Watching the pull request: no automated check has started yet…",
  pending: "Watching the pull request: its automated checks are running…",
  green: "Watching the pull request: its checks pass. It waits for a review or the merge…",
  red: "Watching the pull request: a check is red, and you decided what to do about it…",
};

const CHECKED = { none: "No automated check has started yet.", pending: "Its automated checks are running.",
  green: "Its checks pass.", red: "A check is red." };

const TO_MERGE = {
  ...WATCHED,
  pending: "Watching the pull request: its automated checks are running. It is merged once they pass…",
  green: "Watching the pull request: it is merged once ci.xwiki.org has built it…",
};

/** Whether the factory does the merge, now and after a correction that its reviewer asks for. */
const setMerge = ({ review, asked }, merge) => {
  review.approved.merge = merge;
  if (asked) asked.merge = merge;
};

/**
 * Has the person that the operator chose review the last commit `head` of the `pull` request, and tells the operator
 * what they must know: once for each answer that is not an approval, and when none came for long. Resolves to what the
 * page says of it; undefined once that commit is approved, or when nobody is asked.
 */
async function followReview({ term, record, config, repository, number, head, pull }, outside) {
  const { data } = record;
  const { asked, key } = data;
  if (!asked) return undefined;
  const tell = async (what, text) => {
    if (asked.told === what) return;
    asked.told = what;
    await record.save();
    await term.tell(`${key}: ${text}`);
  };
  // The issue does not count as under way meanwhile.
  const waitsForThem = async (waits) => {
    if (Boolean(asked.waits) === waits) return;
    asked.waits = waits;
    await record.save();
  };
  let at = answerOf(asked, pull);
  if (at === "approved") {
    await waitsForThem(false);
    return undefined;
  }
  if (asked.commit !== head) {
    try {
      // They see a new commit without being asked again when they had not answered yet.
      if (at !== "waiting" || !asked.at) {
        asked.at = await outside.askReview({ repository, number, login: asked.login });
        delete asked.told;
      }
    } catch ({ message }) {
      await tell("failed", `${asked.login} could not be asked for a review: ${oneLine(message)}`);
      return `${asked.login} could not be asked for a review, trying again… (${oneLine(message)})`;
    }
    asked.commit = head;
    asked.since = outside.now();
    await record.save();
    at = "waiting";
  }
  // GitHub can show the request a moment later.
  if (at === "removed" && outside.now() - asked.since < LATE_MS) at = "waiting";
  const text = ANSWERS[at](asked);
  await waitsForThem(at === "waiting");
  if (at !== "waiting") await tell(at, `${text}. The pull request is not merged without their approval`);
  else if (outside.now() - Date.parse(asked.at) > config.askedReview.days * 86_400_000) await tell("late", text);
  return text;
}

/**
 * Has the operator say what the answers on the forum change, when Claude does not find that they change nothing.
 * Resolves to whether they did.
 */
async function askObjections({ term, record, config }, outside) {
  const { data } = record;
  const { forum } = data;
  const count = objections(forum).length;
  const planned = outside.now() < Date.parse(forum.waits.until) && day(forum.waits.until);
  term.say(`\n${forum.url}`);
  const choice = await term.ask(`${data.key}: ${count === 1 ? "an answer" : `${count} answers`} on the forum `
    + `need${count === 1 ? "s" : ""} you. Can the fix be merged?`, {
    ...planned ? { k: `yes, from ${planned}`, y: "yes, now" }
    : { y: "yes, it can be merged" }, w: "no, wait for more answers", q: "decide later" },
  { view: "respond", why: forum.judged?.said,
    what: { k: "These answers change nothing: the fix waits for that day, as you told the forum.",
      y: mayMerge(data) ? "The factory merges it once its checks pass." : "Nothing holds the merge any more.",
      w: `The factory does not merge it, until someone else answers or ${config.forum.days} days have passed, `
        + "and never before the day that you gave." } });
  if (choice === "y") delete forum.holds;
  if (choice === "k") goOnAsPlanned(forum);
  if (choice === "w") waitLonger(forum, config.forum.days, outside.now());
  await record.save();
  return ["k", "y", "w"].includes(choice);
}

/** Merges what the operator approved. Resolves to "merged", or to "again" or "later", as they want, when it fails. */
async function merge({ term, record, repository, number, commit }, outside) {
  const { data } = record;
  const { url } = data.publish;
  term.step("Merging the pull request: its checks pass…");
  let problem;
  try {
    await outside.mergePullRequest({ repository, number, commit });
    return "merged";
  } catch (error) {
    problem = error.message;
  }
  // The merge itself can have worked, or someone else did it.
  const now = await outside.readPullRequest({ repository, number }).catch(() => undefined);
  if (now && now.state !== "open") return "merged";
  term.say(`\nIt could not be merged: ${oneLine(problem)}\n${url}`);
  const choice = await term.ask(`${data.key}: the merge failed. What now?`,
    { t: "try again", y: "leave the merge to me", q: "decide later" }, { view: "respond",
      what: { t: "The factory asks GitHub to merge it once more.",
        y: "You merge it on GitHub. The factory sees it, and goes on with what follows the merge." } });
  if (choice === "y") {
    setMerge(data, false);
    await record.save();
  }
  return choice === "y" || choice === "t" ? "again" : "later";
}

/**
 * Watches the pull request until something new happens there. Resolves to undefined when the run has work, or to the
 * exit code when the pull request is closed or the operator stops watching.
 */
export async function watch({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const { publish: published } = data;
  const number = numberOf(published.url);
  const state = data.respond ??= { handled: [], rounds: {} };
  delete state.stopped;
  await finishPublishing({ term, record }, outside);
  let shown;
  let merged;
  let unread = 0;
  // A text that differs each time, such as an error with the number of its request, needs a `topic` to be shown once.
  const show = async (text, tell, topic = text) => {
    if (topic === shown) return;
    shown = topic;
    term.step(text);
    if (tell) await term.tell(`${data.key}: ${tell}`);
  };
  let lateSince;
  let lookedAt;
  for (;;) {
    if (data.forum?.holds && !(outside.now() - lookedAt < config.forum.everyMinutes * 60_000)) {
      lookedAt = outside.now();
      if (await lookAtHold(data, config.forum, outside)) await record.save();
    }
    let pull;
    let wait = WATCH_MS;
    try {
      pull = await outside.readPullRequest({ repository, number });
    } catch (error) {
      if (/rate limit/i.test(error.message)) {
        wait = LIMITED_MS;
        await show("Watching the pull request: your GitHub account made too many requests, trying again every "
          + `${LIMITED_MS / 60_000} minutes…`);
      } else {
        await show(`Watching the pull request: it could not be read, trying again… (${oneLine(error.message)})`,
          undefined, "unread");
      }
    }
    if (pull) {
      const { state: at, head, checks, comments, base } = pull;
      state.pull = { state: at, checks };
      await record.save();
      if (at !== "open") {
        published.ended = at;
        if (at === "merged") {
          const mine = published.commits.at(-1);
          data.after = { merge: pull.merge, branches: [], failures: [],
            others: head === mine ? undefined : `${published.url}/files/${mine}..${head}` };
        }
        await record.save();
        term.say(`\nThe pull request is ${at}: ${published.url}`);
        return at === "merged" ? closeOut({ term, record, config }, outside) : 0;
      }
      // GitHub can still give the commit before the one that was just sent.
      const behind = published.commits.slice(0, -1).includes(head);
      lateSince = behind ? lateSince ?? outside.now() : undefined;
      const late = behind && outside.now() - lateSince < LATE_MS;
      if (!late && head !== published.commits.at(-1)) {
        term.say(`\nSomeone else changed the branch of ${published.url}. The factory leaves it to you from here.`);
        await term.tell(`${data.key}: someone else changed the branch of the pull request`);
        return 3;
      }
      const news = late ? { red: [], comments: [] } : findNews({ checks, comments }, state);
      const id = `conflict-${head}`;
      // GitHub can be late: only git says whether there is one now.
      const conflicts = !late && pull.conflict && !state.handled.includes(id)
        && (await outside.checkBase({ checkout: record.path("checkout"), commit: head })
          .catch(({ message }) => show(`Watching the pull request: the main branch could not be read (${
            oneLine(message)})`, undefined, "unread")))?.problem;
      const conflict = conflicts ? [conflictItem({ id, base })] : [];
      if (news.red.length + news.comments.length + conflict.length > 0) {
        await show("Watching the pull request: reading what is new there…");
        // Without it, a comment that the operator already answered would get a second answer: it is read again later.
        const me = news.comments.length > 0 && await outside.readAccount().catch(({ message }) => show(
          `Watching the pull request: GitHub does not say who you are, trying again… (${oneLine(message)})`,
          undefined, "unread"));
        const red = me !== undefined && await Promise.all(news.red.map(async (check) =>
          ({ ...check, explained: await outside.explainCheck(check, base) }))).catch(async ({ message }) => {
          unread += 1;
          if (unread < MAX_UNREAD) {
            await show("Watching the pull request: a check is red, but its build could not be read, trying again…");
            return undefined;
          }
          const summary = `The build could not be read: ${oneLine(message)}`;
          return news.red.map((check) => ({ ...check, explained: { tests: [], everywhere: false, summary } }));
        });
        if (red) {
          const comments = news.comments.map((one) => ({ ...one, ...one.author === me && { yours: true } }));
          state.items = toItems({ red, comments, conflict });
          await record.save();
          return undefined;
        }
      } else if (late) {
        await show("Watching the pull request: GitHub does not show its last commit yet…");
      } else {
        const { first } = data;
        // One that cannot be read now is read again the next time.
        const ended = first && (await outside.readIssue(first.key).catch(() => undefined))?.resolution;
        if (ended) {
          delete data.first;
          const isFixed = !RESOLUTIONS.includes(ended);
          if (isFixed) state.items = [solvedItem(first)];
          await record.save();
          if (isFixed) return undefined;
          await term.tell(`${data.key}: ${first.key} is closed as "${ended}", so the pull request does not wait for it `
            + "any more. What the check found is still there");
          continue;
        }
        if (objections(data.forum).length > 0) {
          if (!await askObjections({ term, record, config }, outside)) return 3;
          continue;
        }
        const now = overall(checks);
        const held = isHeld(data.forum, outside.now());
        const mine = mayMerge(data) && !held;
        const review = await followReview({ term, record, config, repository, number, head, pull }, outside)
          ?? waitsForOthers(data, pull);
        // A quick check can pass before the build has even started.
        const due = mine && !review && now === "green" && checks.some(({ url }) => jenkinsBuild(url, base))
          && merged !== head;
        // Someone can have answered since it was last read, and silence proves nothing when it cannot be.
        const news = due && data.forum?.holds ? await lookAtHold(data, config.forum, outside) : false;
        if (news) {
          await record.save();
          continue;
        }
        if (due && news === false) {
          const done = await merge({ term, record, repository, number, commit: head }, outside);
          if (done === "later") return 3;
          // GitHub can take a moment to show it.
          if (done === "merged") merged = head;
          continue;
        }
        if (["green", "red"].includes(now) && (!mine || review)) wait = QUIET_MS;
        const wants = [first && `it waits until ${first.key} is solved: "${first.title}"`,
          due && "the forum does not answer, so it is not merged yet",
          held && data.forum.held ? "a moderator of the forum must approve your topic first"
            : held && `not to merge before ${day(data.forum.waits.until)}, as you told the forum`,
          review].filter(Boolean).join(". ");
        await show(wants ? `Watching the pull request: ${wants}. ${CHECKED[now]}` : (mine ? TO_MERGE : WATCHED)[now],
          now === "green" && !mine && !wants && "the checks of the pull request pass");
      }
    }
    const { asked } = data;
    // Without the approval of someone else, the factory merges only a usual fix.
    const usual = data.look?.length === 0;
    const choice = await term.pause(wait,
      { r: "check now", ...mayMerge(data) ? { y: "leave the merge to me" } : {},
        ...!mayMerge(data) && !asked && usual ? { m: "merge it once its checks pass" } : {},
        ...!mayMerge(data) && asked ? { m: `merge it once ${asked.login} approves it and its checks pass` } : {},
        ...asked ? { w: `do not wait for ${[asked.login, ...data.taken?.others ?? []].join(" and ")}: ${
          usual ? "merge it once its checks pass" : "I merge it"}` }
          : {},
        ...data.first ? { o: `do not wait for ${data.first.key}` } : {},
        p: `ask someone ${asked ? "else " : ""}for a review, then merge it`,
        c: "ask Claude for a correction", q: "stop watching" }, undefined, { write: "c" });
    if (choice === "c") {
      const more = await term.line("\nWhat should be corrected? You review it before it goes out. ", { cancel: true });
      if (!more) continue;
      data.review.asked = [...data.review.asked ?? [], { comments: "", edits: "", more }];
      Object.assign(state, { correcting: true, replies: [] });
      // It may say the contrary of what was decided before.
      delete state.last;
      await sendBack(record, await readFile(record.path("fix.patch")), { more }, { asNew: true });
      data.review.operatorPatch = data.review.sentPatch;
      await record.save();
      return undefined;
    }
    if (choice === "o") {
      delete data.first;
      await record.save();
    }
    if (choice === "p" || choice === "w") {
      const login = choice === "p" && await chooseReviewer({ term, key: data.key, repository, open: true,
        changes: await outside.readChanges(record.path("checkout"), "HEAD", await readFile(record.path("fix.patch"))) },
      outside);
      if (login) data.asked = { login };
      if (choice === "w") {
        delete data.asked;
        delete data.taken?.others;
      }
      if (login || choice === "w") setMerge(data, Boolean(login) || usual);
      await record.save();
    }
    if (choice === "y" || choice === "m") {
      setMerge(data, choice === "m");
      await record.save();
    }
    if (choice === "q") {
      // The board does not watch it again by itself when it is started again.
      state.stopped = true;
      await record.save();
      return 3;
    }
  }
}
