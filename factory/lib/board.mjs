// All the runs of this machine in one place: picks up those that are not finished, and starts others.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isListening, keepRemarks, lookForRemarks, releasedIn, takeUpAgain } from "./afterwards.mjs";
import { KINDS, carePicture, careRun, closeCare, dropFinding, fileFinding, isPending, readCare } from "./care.mjs";
import { closeEnded, correctFinding, nextToCorrect, whyNot } from "./correct.mjs";
import { runIssue, setAside } from "./issue-run.mjs";
import { world } from "./run/world.mjs";
import { chooseEasy, nextEasy, toPropose } from "./intake.mjs";
import { createSites } from "./sites.mjs";
import { isCodeDue, isDue, learned, reviewRuns } from "./learn.mjs";
import { notesOf } from "./notes.mjs";
import { openPages } from "./page.mjs";
import { holdTurns } from "./queue.mjs";
import { checkKey, finished, keptRuns, openRecord, tooMany, writeJson } from "./record.mjs";
import { whyNoReplay } from "./replay.mjs";
import { earlierRuns, report } from "./report.mjs";
import { createRestart } from "./restart.mjs";
import { goPrivately } from "./secret.mjs";
import { choicesAt } from "./stop.mjs";
import { notify, oneLine } from "./text.mjs";
import { askForProposal, dropProposal, isLookedFor, lookAtIdea, postIdea, waitForForum } from "./idea-forum.mjs";
import {
  answerSpec, closeSpec, createFromSpec, isClaudes, isFinished, newSpec, pastSpecs, readSpecs, reopenSpec, specFile,
  startFromSpec, thinkSpec,
} from "./spec.mjs";
import { trackerOf } from "./trackers.mjs";
import { leaveOut, leftOut, reviewsBy, takeBack } from "./usual.mjs";
import { diskUse, tidyRuns } from "./tidy.mjs";
import { asideOn, isOld, putAside, readWaiting, sameDay, updateWaiting } from "./waiting.mjs";
import { watchOf } from "./watch.mjs";
import { cardsOf } from "../web/before.js";
import {
  approveFromWork, endWork, followWorks, goOnWithWork, isClaudesTurn, isSecret, leftOf, mergeFromWork, postFromWork,
  readDescribed, readOwn, readWorks, sayInWork, sendFromWork, toApprove, waitInWork,
} from "./work.mjs";

const SOON = "The factory is about to restart: ask again after that.";
const LATER = "later.json";

/** Opens the board. Resolves once every run that is not finished goes on; the pages keep the process alive. */
export async function openBoard(options = {}, outside = world) {
  const { root } = outside;
  const config = await outside.readConfig();
  await outside.loadTrackers();
  const { repositories, maxUnderWay, learn: limits, intake, easy } = config;
  const active = new Set();
  const restart = createRestart({ busy: () => atWork(), hold: holdTurns, changed: () => pages.changed(),
    leave: async () => {
      // The runs are in their records.
      await writeJson(join(root, LATER), line);
      await close();
      await options.restart();
    } });

  let learning = false;
  /** Reviews the runs that wait for it, or its `own` code, unless it is under way. The operator can go on meanwhile. */
  const learn = async ({ own = false } = {}) => {
    if (learning || correcting || restart.asked()) return;
    learning = true;
    let end;
    try {
      const review = await reviewRuns({ root, limits, own }, outside);
      const found = review?.findings.filter(({ check }) => check.verdict !== "refuted").length;
      const what = own ? "its own code" : `${review?.runs.length} past issues`;
      if (review?.stopped) end = `The review of ${own ? "its own code" : "the past issues"} stopped. See Past issues.`;
      else if (review) end = `The factory reviewed ${what}: ${found} to read in Past issues.`;
    } catch (error) {
      // Another window of the factory does it.
      if (error.code !== "BUSY") end = `The past issues could not be reviewed: ${error.message}`;
    } finally {
      learning = false;
    }
    if (end) await (options.tell ?? notify)(end);
  };
  // The finding that is being corrected, and why the last one asked for could not be.
  let correcting;
  let refused;
  /** Corrects a finding of a review, one at a time. */
  const correct = async ({ started, number, auto, drop, corrected }) => {
    if (learning || correcting) return;
    if (restart.asked()) {
      refused = SOON;
      return;
    }
    correcting = { started, number };
    refused = undefined;
    let end;
    try {
      const { url, unassigned, ready, stopped } = await correctFinding(
        { root, config, started, number, auto, drop, corrected }, outside);
      end = drop ? undefined : (url && `The correction of the factory is ready for you: ${url}${
        unassigned ? ` ${unassigned}` : ""}`)
        || (ready && stopped && "The pull request of a correction could not be opened. See Past issues.")
        || (ready && "The factory prepared a correction of itself. See Past issues to open its pull request.")
        || "The correction of the factory stopped. See Past issues.";
    } catch (error) {
      refused = error.code === "BUSY" ? "Another window of the factory is at it: wait for its end." : error.message;
    } finally {
      correcting = undefined;
    }
    if (end) await (options.tell ?? notify)(end);
  };

  const reportNow = () => report({ root, now: outside.now, fateOf: outside.readFate });
  /** What the full reviews changed, by reason, once those that are needed after all are asked for again. */
  const learnUsual = async (fixes) => {
    if (!config.oneDecision) return undefined;
    const back = await takeBack(root, await reviewsBy(root, fixes, config));
    for (const { says, changed } of back) {
      await (options.tell ?? notify)(`"${says}" asks for your full review again, because of ${changed[0]}`);
    }
    return reviewsBy(root, fixes, config);
  };

  /** What the factory does to get better once a run ended: the reviews that are due, then a correction to propose. */
  const improve = () => doImprove().catch(({ message }) =>
    // Nobody waits for it, and no run of an issue depends on it.
    (options.tell ?? notify)(`The factory could not look at its own work: ${oneLine(message)}`));
  const doImprove = async () => {
    if (Object.keys(await leftOut(root)).length > 0) await learnUsual((await reportNow()).fixes);
    if (!limits) return;
    if (await isDue(root, limits)) await learn();
    if (await isCodeDue(root, limits)) await learn({ own: true });
    const next = limits.correct?.auto && await nextToCorrect(root).catch(() => undefined);
    if (next) await correct({ ...next, auto: true });
  };

  // What waits for the operator everywhere is read once a day, when they first look at it, and when they ask.
  let updating = false;
  let notUpdated;
  let triedAt;
  const update = async () => {
    if (updating || restart.asked()) return;
    updating = true;
    notUpdated = undefined;
    triedAt = outside.now();
    try {
      await updateWaiting({ root, limits: config.waiting }, outside);
    } catch (error) {
      notUpdated = error.code === "BUSY" ? "Another window of the factory is at it: wait for its end." : error.message;
    } finally {
      updating = false;
    }
  };
  const put = (id, back) => putAside(root, id, back, outside.now());
  const waiting = config.waiting && { update, put, read: async () => {
    const found = await readWaiting(root);
    const now = outside.now();
    // One that was refused is tried again by itself the next day only.
    if (isOld(found, now) && !(notUpdated && sameDay(triedAt, now))) update();
    return { waiting: found, updating, refused: notUpdated, aside: await asideOn(root, now) };
  } };

  // The care run under way, and what is wrong with what was last asked.
  let caring;
  let careProblem;
  const startCare = async ({ where, only, kind }) => {
    if (caring) return;
    if (restart.asked()) {
      careProblem = SOON;
      return;
    }
    caring = { where, only, kind, started: new Date(outside.now()).toISOString() };
    careProblem = undefined;
    let end;
    try {
      const { findings, stopped } = await careRun({ root, config, where, only, kind }, outside);
      const kept = findings.filter(({ check }) => check.verdict !== "refuted").length;
      end = stopped ? `The search for problems in ${where} stopped. See Look for problems.`
        : `${kept} ${kept === 1 ? "problem" : "problems"} to read for ${where} in Look for problems.`;
    } catch (error) {
      careProblem = error.code === "BUSY" ? "Another window of the factory is at it: wait for its end." : error.message;
    } finally {
      caring = undefined;
    }
    if (end) await (options.tell ?? notify)(end);
  };
  /** Creates the issue of a finding, and starts it when the operator wants it fixed now. */
  const file = async ({ fix, ...asked }) => {
    careProblem = undefined;
    try {
      const key = await fileFinding(root, asked, outside);
      if (fix) careProblem = await start(key);
    } catch (error) {
      careProblem = error.message;
    }
  };

  /** One that was refused can be tried again: the issue may have changed. */
  const offerAgain = async (page) => {
    if (await page.term.pause(undefined, { t: "start again" }) === "t") go(page.key, { restart: true });
  };
  /** The operator can ask Claude about a fix that is merged, even once the factory has nothing left to do with it. */
  const offerTalk = async (page) => {
    const choice = await page.term.pause(undefined, { t: "ask Claude about the merged fix" }, undefined,
      { write: "t" });
    if (choice !== "t") return;
    try {
      const record = await openRecord(page.key, root);
      takeUpAgain(record.data);
      await record.save();
      go(page.key);
    } catch (error) {
      stop(page, error);
    }
  };
  /** What the operator can do with a run that is over. */
  const offerOver = (page) => {
    if (page.refused()) offerAgain(page);
    else if (page.merged()) offerTalk(page);
  };
  /** Looks for what people say of the merged fixes that no run follows any more, until they are released. */
  const listen = async () => {
    if (restart.asked()) return;
    for (const key of await keptRuns(root)) {
      if (active.has(key)) continue;
      try {
        const { data } = await openRecord(key, root);
        if (!isListening(data, config.remarks, outside.now())) continue;
        const released = await releasedIn(key, outside);
        const found = released ? undefined : await lookForRemarks(data, config.forum.read, outside);
        if (!released && !found || active.has(key)) continue;
        // The operator can have used its page meanwhile.
        const record = await openRecord(key, root);
        if (released) record.data.after.released = released;
        else keepRemarks(record.data.after, found);
        if (found?.news.length > 0) takeUpAgain(record.data);
        await record.save();
        pages.open(key).term.follow(record);
        if (found?.news.length > 0) go(key);
      } catch {
        // What cannot be read now is read the next time.
      }
    }
  };
  const takeOff = async (page) => {
    try {
      await setAside(page.key, page.term.say, outside);
      pages.drop(page.key);
      improve();
    } catch (error) {
      stop(page, error);
    }
  };
  /** What the operator can do with a run that stopped. */
  const offerMore = async (page) => {
    const choice = await page.term.pause(undefined, ...choicesAt(page.stop()));
    if (choice === "w") return go(page.key, { message: await page.term.line("What do you want to ask Claude?") });
    if (choice === "n" || choice === "p") {
      const record = await openRecord(page.key, root);
      const refused = choice === "p" && await outside.whyNoSecurity(record.data.repository)
        .catch(({ message }) => message);
      if (refused) {
        // The page then says why, and offers what is left.
        record.data.noSecurity = refused;
        await record.save();
        page.term.follow(record);
        return offerMore(page);
      }
      if (choice === "p") goPrivately(record.data, { at: outside.now() });
      else record.data.openly = { at: new Date(outside.now()).toISOString() };
      await record.save();
    }
    return go(page.key);
  };
  // The runs that leave the board once they are stopped.
  const leaving = new Set();
  /** Stops a run at once, wherever it is, and takes it off the board with `drop`. */
  const leave = async (key, { drop }) => {
    const page = pages.open(key);
    if (!active.has(key)) return drop ? takeOff(page) : undefined;
    if (drop) leaving.add(key);
    page.halt();
    // The session that works in one ends with it. One that was about to be created is there a little later.
    while (active.has(key) && page.halting()) {
      await outside.removeSandboxes(`factory-${key.toLowerCase()}-`).catch(() => {});
      await sleep(1000);
    }
    return undefined;
  };
  /** The operator stopped it: it does not go on by itself when the factory starts again. */
  const halted = async (page) => {
    const record = await openRecord(page.key, root);
    record.data.halted = true;
    await record.save();
    page.term.follow(record);
    page.end("You stopped it.");
    if (leaving.delete(page.key)) await takeOff(page);
    else offerMore(page);
  };
  const stop = (page, error) => {
    page.end(error.code === "BUSY" ? "It is open in another window of the factory."
      : `The factory stopped: ${error.message}`);
    if (error.code !== "BUSY") (options.tell ?? notify)(`${page.key}: the factory stopped`);
    offerMore(page);
  };
  const go = async (key, options = {}) => {
    if (active.has(key)) return;
    active.add(key);
    const page = pages.open(key);
    page.begin();
    try {
      const code = await runIssue(key, page.term, options, { ...outside, waits: startEasy, begin: start });
      active.delete(key);
      startEasy();
      if (page.halting()) return await halted(page);
      page.end(code === 0 ? "This run is finished." : "It stopped here.");
      if (code !== 0) offerMore(page);
      else offerOver(page);
      if (code === 0) improve();
    } catch (error) {
      active.delete(key);
      if (page.halting()) await halted(page).catch((other) => stop(page, other));
      else stop(page, error);
    }
    return undefined;
  };
  /**
   * Starts on the issue `asked`, on that of the open pull request `pull`, or on a `small` change without an issue.
   * Resolves to what prevents it.
   */
  const start = async (asked, pull, small) => {
    if (restart.asked()) return SOON;
    let key = asked;
    let taken;
    try {
      if (pull) {
        taken = await outside.readTaken(pull);
        ({ key } = taken);
        if ((await keptRuns(root)).includes(key) && !finished((await openRecord(key, root)).data)) {
          return `${taken.noIssue ? "A pull request with this number" : key} is on the board already.`;
        }
      }
      checkKey(key);
    } catch (error) {
      return error.message;
    }
    try {
      const own = small ?? (taken?.noIssue && taken);
      const repository = own ? own.repository : await outside.findRepository(key, config, root);
      if (taken && repository !== taken.repository) return `The factory fixes ${key} in ${repository}.`;
    } catch (error) {
      return error.message;
    }
    const problem = await tooMany(key, maxUnderWay, root, { restart: Boolean(taken) });
    if (problem) return problem;
    go(key, taken ? { taken, restart: true } : { small });
    return undefined;
  };

  /** Whether a card of the board waits for the operator, or will once Claude is done: new issues come after it. */
  const hasCards = async () => {
    const others = cardsOf({ works: await works?.list(), specs: (await specs?.read())?.specs,
      searches: await care?.list(), waiting: await readWaiting(root) });
    return [...pages.all(), ...others].some(({ needed, status }) => needed || ["running", "queued"].includes(status));
  };

  let looking = false;
  /**
   * Has a Triage look at new issues, once nothing on the board waits for the operator, or at some of the backlog when
   * they ask. Resolves to what it does, for them.
   */
  const propose = async ({ backlog = false } = {}) => {
    if (restart.asked()) return SOON;
    if (looking) return "The factory is looking already.";
    looking = true;
    try {
      if (!backlog && await hasCards()) return "Something on the board comes first.";
      const { keys, full } = await toPropose({ root, projects: Object.keys(repositories), limits: intake, backlog },
        outside);
      for (const key of keys) go(key, { proposed: backlog ? "backlog" : "new" });
      if (keys.length > 0) return `Reading ${keys.join(", ")}. Each one then waits for your decision.`;
      return full ? `Decide first on ${full.join(", ")}.` : "There is no other open issue that nobody has.";
    } catch (error) {
      return `The issues could not be read: ${error.message}`;
    } finally {
      looking = false;
    }
  };

  /** Starts the easy issues that still miss: another one takes the place of one that waits before it has a fix. */
  const startEasy = async () => {
    if (restart.asked()) return;
    for (const key of await nextEasy(root)) go(key, { proposed: "easy" });
  };
  /** Has the easiest issues of `projects` fixed, until `count` fixes can be reviewed. Resolves to what it does. */
  const fixEasy = async ({ projects: asked, count: wanted }) => {
    if (restart.asked()) return SOON;
    if (looking) return "The factory is looking already.";
    const projects = [...new Set(String(asked ?? "").toUpperCase().split(/[\s,]+/).filter(Boolean))];
    const count = Number(wanted);
    if (projects.length === 0 || projects.some((name) => !/^[A-Z][A-Z0-9]*$/.test(name))) {
      return "Give the keys of the projects in JIRA, such as XWIKI.";
    }
    if (!(Number.isInteger(count) && count > 0 && count <= easy.most)) return `Ask for 1 to ${easy.most} fixes.`;
    looking = true;
    try {
      for (const name of projects) await outside.findRepository(`${name}-1`, config, root);
      const found = await chooseEasy({ root, projects, count, types: intake.types, limits: easy }, outside);
      if (found === 0) return "No open issue that nobody has looks easy.";
      await startEasy();
      return `${found} issues look easy. The factory fixes them until ${count} can be reviewed.`;
    } catch (error) {
      return `The easy issues could not be chosen: ${error.message}`;
    } finally {
      looking = false;
    }
  };

  /** What the operator can choose from. They can still write another one when GitHub does not answer. */
  const places = async () => (await outside.listRepositories(root).catch(() => [])).map(({ name }) => name);
  /** The tokens that are missing, by project. */
  const missing = (all) => Object.fromEntries(all.filter(({ key }) => key && !outside.canCorrect(key))
    .map(({ key }) => [key, trackerOf(key).token]));
  const care = config.care && { start: startCare, file, picture: (at, name) => carePicture(root, at, name),
    drop: (asked) => dropFinding(root, asked).catch((error) => {
      careProblem = error.message;
    }),
    /** The searches that leave something to the operator: `left` is how much, once it ended. */
    list: async () => {
      const open = ({ check, issueKey, dropped }) => check.verdict !== "refuted" && !issueKey && !dropped;
      const ended = (await readCare(root)).filter((one) => !isPending(one))
        .map(({ started, repository, key, kind, findings }) => ({ started, where: repository ?? key,
          kind: KINDS[kind].name, left: findings.filter(open).length }));
      return [...caring ? [{ ...caring, kind: KINDS[caring.kind].name }] : [], ...ended.filter(({ left }) => left > 0)];
    },
    read: async () => {
      const done = (await readCare(root)).filter((one) => !caring || !isPending(one));
      return { kinds: KINDS, caring, problem: careProblem, places: await places(), done, tokens: missing(done) };
    } };

  // The specs that Claude works on, and what is wrong with what was last asked.
  const thinking = new Set();
  let before = Promise.resolve();
  /** What waits for its turn, as `{ id, isSpec }`, and what Claude is at. */
  const line = [];
  let now;
  /** Runs `action` once the ones before ended: a computer has room for one such session beside the issues. */
  const inTurn = (one, action) => {
    line.push(one);
    before = before.then(async () => {
      // It can be asked for again before that is seen.
      while (restart.asked()) await restart.open();
      now = line.shift();
      await action();
    }).catch(() => {}).then(() => {
      now = undefined;
    });
  };
  let specProblem;
  /** Has Claude go on with a spec, one at a time, and tells the operator when it has something for them. */
  const think = (started) => {
    if (thinking.has(started)) return;
    thinking.add(started);
    inTurn({ id: started, isSpec: true }, () => thinkNow(started));
  };
  const thinkNow = async (started) => {
    let end;
    try {
      const { stopped, idea, rounds } = await thinkSpec({ root, config, started }, outside);
      const { title = idea.split("\n")[0].slice(0, 80), questions = [] } = rounds.at(-1)?.answer ?? {};
      end = stopped ? `The spec "${title}" stopped. See the board.`
        : `${title}: ${questions.length > 0 ? "questions for you" : "the spec is written"}. See the board.`;
    } catch (error) {
      specProblem = error.code === "BUSY" ? "Another window of the factory is at it: wait for its end." : error.message;
    } finally {
      thinking.delete(started);
      pages.changed();
    }
    if (end) await (options.tell ?? notify)(end);
  };
  /** Runs what the operator asks of a spec: what is wrong with it is shown on the page. */
  const asked = (action) => async (body) => {
    specProblem = undefined;
    try {
      return await action(body);
    } catch (error) {
      specProblem = error.message;
      return undefined;
    }
  };
  const specs = config.spec && {
    start: asked(async ({ where, idea, about: id }) => {
      const about = id && await topicOf(id);
      const what = String(idea ?? "").trim() || (about && `Turn into issues what was agreed in "${about.title}".`);
      const started = await newSpec({ root, config, where, about, idea: what }, outside);
      // Its card is now that of the idea.
      if (about?.said.length > 0) await endWork(root, { id });
      think(started);
      return started;
    }),
    answer: asked(async (body) => {
      await answerSpec(root, body);
      think(body.started);
    }),
    again: asked(async ({ started }) => {
      think(started);
    }),
    create: asked(async ({ fix, misc, ...body }) => {
      const [key] = misc
        ? [await startFromSpec(root, body, { now: outside.now, begin: (own, small) => start(own, undefined, small) })]
        : await createFromSpec(root, body, outside);
      if (!fix && !misc) return undefined;
      if (fix) specProblem = await start(key);
      if (specProblem) return undefined;
      // Each of its issues has what was agreed: nothing is left to do with it.
      if (await isFinished(root, body.started)) await closeSpec(root, body);
      return key;
    }),
    close: asked((body) => closeSpec(root, body)),
    reopen: asked((body) => reopenSpec(root, body)),
    draft: asked(async (body) => {
      await askForProposal(root, body);
      think(body.started);
    }),
    drop: asked((body) => dropProposal(root, body)),
    post: asked((body) => postIdea(root, body, config.forum, outside)),
    wait: asked(({ started, more }) => waitForForum(root, { started }, more ? config.forum.days : 0, outside)),
    file: (of) => specFile(root, of),
    read: async () => {
      const all = await readSpecs(root);
      return { problem: specProblem, tokens: missing(all), canPost: outside.canPost(),
        specs: all.map(({ session, ...spec }) =>
          ({ ...spec, thinking: thinking.has(spec.started), waits: !isClaudes(spec) })) };
    } };

  /** Looks for answers to the ideas that are on the forum. */
  const lookAtForum = async () => {
    if (restart.asked()) return;
    for (const { started, forum } of await readSpecs(root)) {
      if (!isLookedFor(forum)) continue;
      // A forum that does not answer is asked again the next time.
      const found = await lookAtIdea(root, started, outside).catch(() => undefined);
      if (found === "think") think(started);
      if (found) pages.changed();
    }
  };

  // What Claude works on among what waits for the operator, and what is wrong with what was last asked, by its id.
  const working = new Set();
  /** When Claude began, by what it is at: the others of `working` are in the line. */
  const begun = new Map();
  const workProblems = new Map();
  /** Where the checks of its change are, by what is worked on. */
  const workSteps = new Map();
  const workOn = (id) => {
    if (working.has(id)) return;
    working.add(id);
    inTurn({ id }, async () => {
      let end;
      begun.set(id, outside.now());
      try {
        const work = await goOnWithWork({ root, config, id,
          say: (text) => workSteps.set(id, text) }, outside);
        const { stopped, title } = work;
        // What leaves nothing to do is only on its page.
        if (stopped || !leftOf(work).settled) {
          end = `${title}: ${stopped ? "Claude stopped" : "Claude answered you"}. See ${
            isSecret(work) ? "Waiting for you" : "the board"}.`;
        }
      } catch (error) {
        workProblems.set(id, error.message);
      } finally {
        working.delete(id);
        begun.delete(id);
        workSteps.delete(id);
      }
      if (end) await (options.tell ?? notify)(end);
      await follow();
    });
  };
  const watching = config.work?.watch;
  let following = false;
  /** Looks where the pull requests that the operator talks about are: no session, unless one changed. */
  const follow = async () => {
    if (!watching || following || restart.asked()) return;
    following = true;
    // GitHub that does not answer is asked again the next time.
    const again = await followWorks(root, watching, (id) => working.has(id), outside).catch(() => []);
    following = false;
    again.forEach(workOn);
    pages.changed();
  };
  const inWork = (action) => async (body) => {
    workProblems.delete(body.id);
    try {
      await action(body);
    } catch (error) {
      workProblems.set(body.id, error.code === "BUSY" ? "Claude is at work on it: wait for its end." : error.message);
    }
  };
  /** The same, for what changes where its pull request is. */
  const thenFollow = (action) => async (body) => {
    await inWork(action)(body);
    await follow();
  };
  /** What the operator started on by its address, which the daily close does not list. */
  const named = new Map();
  const entryOf = async (id) => (await readWaiting(root))?.ranked?.units
    .find(({ steps }) => steps.some((step) => step.id === id)) ?? named.get(id);
  /** The topic `id` as an idea starts from it, with what the operator and Claude said of it. */
  const topicOf = async (id) => {
    if (outside.partsOf(id).topic === undefined) throw new Error("Only a topic of the forum becomes an idea.");
    if (working.has(id)) throw new Error("Claude is at work on it: wait for its end.");
    const work = (await readWorks(root)).find((one) => one.id === id);
    const known = work ?? await entryOf(id) ?? await outside.nameEntry(id);
    // An issue is public.
    if (isSecret(known)) throw new Error("It is private: the factory makes no issue of it.");
    return { id, title: known.title, url: known.steps.find((step) => step.id === id).url,
      said: (work?.rounds ?? []).map(({ said, answer }) => ({ operator: said, claude: answer?.reply })) };
  };
  let account;
  /** Asked once: it does not change. */
  const readAccount = async () => (account ??= await outside.readAccount());
  const works = config.waiting && config.work && {
    say: inWork(async ({ id, words, texts, shown }) => {
      await sayInWork(root, { id, words, texts, entry: await entryOf(id), shown }, outside.now());
      workOn(id);
    }),
    again: inWork(async ({ id }) => workOn(id)),
    post: thenFollow((body) => postFromWork(root, body, outside)),
    send: thenFollow((body) => sendFromWork(root, body, outside)),
    approve: thenFollow((body) => approveFromWork(root, body, outside)),
    wait: inWork((body) => waitInWork(root, body, outside)),
    merge: inWork((body) => mergeFromWork(root, body, outside)),
    patch: (id, number) => number ? readDescribed(root, id, Number(number)) : readOwn(root, id),
    end: inWork((body) => endWork(root, body)),
    list: async () => (await readWorks(root)).map((work) => {
      const { id, title, at, steps } = work;
      const { kind, label, url } = steps.find((step) => step.id === id) ?? steps[0];
      const known = { id, title, at, kind, label, url, secret: isSecret(work) };
      if (begun.has(id)) return { ...known, state: "working", since: begun.get(id), doing: workSteps.get(id) };
      if (working.has(id)) {
        return { ...known, state: "queued", ahead: line.findIndex((one) => one.id === id) + (now ? 1 : 0) };
      }
      return { ...known, ...isClaudesTurn(work) ? { state: "stopped" } : { state: "answered", ...leftOf(work) },
        watch: watching && watchOf(work, watching, outside.now()) };
    }),
    read: async (id) => {
      const found = (await readWorks(root)).find((one) => one.id === id);
      if (found) delete found.session;
      let entry = await entryOf(id);
      if (!found && !entry) {
        workProblems.delete(id);
        await outside.nameEntry(id).then((one) => named.set(id, one),
          (error) => workProblems.set(id, error.message));
        entry = named.get(id);
      }
      // Without GitHub, the page only lacks this.
      const approve = found && await toApprove(root, found, readAccount).catch(() => undefined);
      return { id, entry, work: found, approve,
        settled: Boolean(found) && !isClaudesTurn(found) && leftOf(found).settled,
        watch: found && watching && watchOf(found, watching, outside.now()),
        secret: isSecret(found ?? { steps: [], ...entry }),
        thinking: working.has(id), doing: workSteps.get(id),
        problem: workProblems.get(id) };
    } };

  if (care) await closeCare(root);
  /** The changes of the factory that this one does not have. */
  let newer = 0;
  /** What would be lost if the factory stopped now, in words. */
  const atWork = () => [
    ...pages.all().filter(({ status, begun }) => status === "running" || begun).map(({ key }) => key),
    sites.at() && `the two XWikis of ${sites.at()} that you opened`,
    now && (now.isSpec ? "a spec that Claude writes" : "an answer of Claude in Waiting for you"),
    learning && "a review by the factory", correcting && "a correction of the factory",
    updating && "the list of what waits for you", looking && "the search for issues",
    caring && `the search for problems in ${caring.where}`,
    pages.answering() && "what you just asked",
  ].filter(Boolean);
  const sites = createSites({ root, config, tell: options.tell ?? notify,
    changed: (key) => pages.changed(key) }, outside);
  await sites.clean();
  await tidyRuns(root, outside.dropCode);
  outside.dropTemplates(root).catch(() => {});
  const { login, boxLogin } = outside;
  const pages = await openPages({ addressFile: join(root, "address.json"), ...options, start, leave, care, waiting,
    works, specs, sites, login, boxLogin,
    ...options.restart && { restart: { start: restart.start, cancel: restart.cancel,
      state: () => ({ newer, waits: restart.waits() }) } },
    ...intake && { propose: () => propose({ backlog: true }), ...easy && { fixEasy } },
    ...limits && { learn, correct: limits.correct && correct, learned: async () => {
      if (limits.correct) await closeEnded(root, outside);
      const found = await learned(root, limits);
      for (const one of found.done.flatMap(({ findings }) => findings)) {
        one.correctable = Boolean(limits.correct) && !whyNot(one)
          && (one.where !== "rules" || Boolean(one.correction?.ready)
            || !await whyNoReplay(root, one).catch(() => "It cannot be read"));
      }
      return { ...found, auto: Boolean(limits.correct?.auto), learning, correcting, refused };
    } },
    report: async () => {
      const [{ issues, fixes, ...found }, disk] = await Promise.all([reportNow(),
        diskUse(root).catch(() => undefined)]);
      return { ...found, issues, disk, reviews: await learnUsual(fixes), ideas: await pastSpecs(root) };
    },
    ...config.oneDecision && { usual: async (id, out) => {
      const { fixes } = await reportNow();
      return leaveOut(root, id, await reviewsBy(root, fixes, config), out ? outside.now() : undefined);
    } },
    // The notes of a run that goes on would soon be old.
    past: async (key, over) => ({ earlier: await earlierRuns(root, key),
      notes: over ? await notesOf(root, key) : [] }) });
  // What the board says about it, to an operator who does not look at it.
  for (const [one, where] of [[login, "Claude does not answer on this machine"],
    [boxLogin, "Claude is signed out in the sandboxes, and the work waits for you"]]) {
    one?.follow((problem, before) => {
      pages.changed();
      if (problem && !before) (options.tell ?? notify)(`${where}: see the board`);
    });
  }
  login?.check();
  for (const key of await keptRuns(root)) {
    const page = pages.open(key);
    try {
      const record = await openRecord(key, root);
      page.term.follow(record);
      if (finished(record.data) && record.data.endedAt) {
        page.end("This run is finished.");
        offerOver(page);
      } else if (record.data.halted) {
        page.end("You stopped it.");
        offerMore(page);
      } else if (record.data.respond?.stopped) {
        page.end("You stopped watching the pull request.");
        offerMore(page);
      } else if (Object.values(record.data.stages).some(({ result, isVulnerability }) => isVulnerability && !result)) {
        // The same session would say the same again: it goes on only when the operator says so.
        page.end("It stopped here.");
        offerMore(page);
      } else go(key, { restarted: true });
    } catch (error) {
      // One that cannot be read does not hide the others.
      stop(page, error);
    }
  }
  const queued = await readFile(join(root, LATER), "utf8").then(JSON.parse).catch(() => []);
  await rm(join(root, LATER), { force: true });
  for (const { id, isSpec } of queued) (isSpec ? think : workOn)(id);
  const timers = [];
  const close = () => {
    for (const timer of timers) clearInterval(timer);
    return pages.close();
  };
  if (options.restart && outside.countNewer) {
    // Without an answer of GitHub, it is known the next time.
    const look = () => outside.countNewer().then((count) => {
      if (count === newer) return;
      newer = count;
      pages.changed();
    }, () => {});
    look();
    timers.push(setInterval(look, 30 * 60_000));
  }
  if (config.remarks) {
    listen();
    timers.push(setInterval(listen, config.remarks.everyMinutes * 60_000));
  }
  if (works && watching) {
    follow();
    timers.push(setInterval(follow, watching.everyMinutes * 60_000));
  }
  if (config.spec && config.forum) {
    lookAtForum();
    timers.push(setInterval(lookAtForum, config.forum.everyMinutes * 60_000));
  }
  if (intake) {
    propose();
    startEasy();
    timers.push(setInterval(propose, intake.everyMinutes * 60_000));
  }
  return { ...pages, close };
}
