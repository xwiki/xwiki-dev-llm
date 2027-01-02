// The operator's screen: pages of this machine that show the runs as they go and ask the questions. The browser
// gets everything from here, and nothing from the files of a run.
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { setImmediate } from "node:timers";
import { describeBranch } from "./after-merge.mjs";
import { day } from "./ask-reviewer.mjs";
import { nameOf } from "./follow-up.mjs";
import { forumSays, holdSays, isHeld, isHeldQuietly } from "./forum-wait.mjs";
import { picturesIn } from "./forum.mjs";
import { live } from "./live.mjs";
import { madeFile } from "./made.mjs";
import { comparePatches } from "./patches.mjs";
import { toRead } from "./one-decision.mjs";
import { cannotTake, hasPlan, riskOf } from "./plan.mjs";
import { countTime, finished } from "./record.mjs";
import { isFeature } from "./feature.mjs";
import { expectations } from "./expected.mjs";
import { hasNoIssue, placeOf, sourceOf } from "./no-issue.mjs";
import { coverage } from "./reviewer.mjs";
import { isSecret, titleOf } from "./secret.mjs";
import { stopOf } from "./stop.mjs";
import { isLookedAt, toldOf } from "./sum.mjs";
import { notRunOf, usesOf } from "./uses.mjs";
import { run } from "./sbx.mjs";
import { PICTURE, VIDEO, allPicturesOf, shown, videosOf } from "./show.mjs";
import { notify, oneLine, plain } from "./text.mjs";
import { openProjects } from "./trackers.mjs";
import { anglesOf, picturesTried } from "./try.mjs";
import { refusalFromAnswer } from "./triage.mjs";

const WEB = new URL("../web/", import.meta.url);
const ASSETS = { "": ["index.html", "text/html"], "page.js": ["page.js", "text/javascript"],
  "care.js": ["care.js", "text/javascript"], "spec.js": ["spec.js", "text/javascript"],
  "turn.js": ["turn.js", "text/javascript"], "work.js": ["work.js", "text/javascript"],
  "waiting.js": ["waiting.js", "text/javascript"], "places.js": ["places.js", "text/javascript"],
  "redraw.js": ["redraw.js", "text/javascript"], "boxes.js": ["boxes.js", "text/javascript"],
  "before.js": ["before.js", "text/javascript"], "merge.js": ["merge.js", "text/javascript"],
  "start.js": ["start.js", "text/javascript"], "frame.js": ["frame.js", "text/javascript"],
  "learned.js": ["learned.js", "text/javascript"],
  "board.js": ["board.js", "text/javascript"],
  "markdown.js": ["markdown.js", "text/javascript"], "trackers.js": ["trackers.js", "text/javascript"],
  "compare.js": ["compare.js", "text/javascript"], "diff.js": ["diff.js", "text/javascript"],
  "tone.js": ["tone.js", "text/javascript"],
  "page.css": ["page.css", "text/css"],
  // The page and the factory must agree on what a test is.
  "paths.mjs": ["../lib/paths.mjs", "text/javascript"] };
const PATCHES = /^(?:fix|reproduce|mistake|follow-\d+(?:-since)?)\.patch$/;
const HEADERS = {
  "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
    + "img-src 'self'; media-src 'self'; frame-src 'self'; "
    + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
/** What the operator asks of the care runs, by the name of its request. */
const CARE = { "care-start": "start", "care-file": "file", "care-drop": "drop" };
/** And of the specs. */
const SPECS = { "spec-start": "start", "spec-answer": "answer", "spec-again": "again", "spec-create": "create",
  "spec-close": "close", "spec-reopen": "reopen", "spec-draft": "draft", "spec-drop": "drop",
  "spec-post": "post", "spec-wait": "wait" };
/** And of the work with Claude on what waits for them. */
const WORKS = { "work-say": "say", "work-again": "again", "work-post": "post", "work-send": "send",
  "work-approve": "approve", "work-wait": "wait", "work-merge": "merge", "work-end": "end" };
const MAX_ACTIVITY = 300;
const MAX_ANSWER = 1024 * 1024;
/** The browser says it more often than that. */
const MAX_ATTENTION_MS = 30_000;

/**
 * The steps of a run and where it is, from its record. `doing` is "running", "waiting", "forum" or "ended". A question
 * about the step `asked` keeps the run there, even when the rest of that step is done.
 */
export function steps(data, doing, asked) {
  const { stages, outcome, review, publish, plan, after, before } = data;
  const done = {
    ...before ? { before: true } : {},
    triage: Boolean(stages.triage?.result) && outcome?.state === "accepted",
    // One without an issue is rarely a bug: the step is there once Triage says so.
    ...isFeature(data) || (hasNoIssue(data) && !stages.triage?.result) ? {}
      : { reproduce: stages.reproduce?.result?.answer?.outcome === "done" },
    ...hasPlan(data) ? { plan: Boolean(plan?.approved) } : {},
    fix: Boolean(stages.fix?.result),
    review: Boolean(stages.review?.result || review?.approved),
    ...stages.uses ? { uses: Boolean(stages.uses.result) } : {},
    ...stages.show ? { show: Boolean(stages.show.result) } : {},
    ...stages.sum ? { sum: Boolean(stages.sum.result) } : {},
    decision: Boolean(review?.approved),
    publish: Boolean(publish?.url) && publish.sent === publish.fix,
    respond: Boolean(publish?.ended),
    // One that is closed without a merge ends there.
    ...publish?.ended === "closed" ? {} : { after: Boolean(after?.done) },
  };
  let reached = false;
  return Object.entries(done).map(([id, finished]) => {
    if (reached) return { id, state: "todo" };
    // A correction that someone's merge made useless took back what came before: nobody waits for it any more.
    if ((finished || (after && id !== "after")) && id !== asked) return { id, state: "done" };
    reached = true;
    return { id, state: outcome?.state === "refused" ? "refused" : doing };
  });
}

/** Whether a run ended and its operator did not look at it since. One of an older version does not say when it did. */
const isUnseen = (data) => finished(data) && Boolean(data.endedAt) && data.seen !== true;

/** What was corrected in answer to the pull request, `titles`, and how, while it still has the code from before. */
function correctsOf({ publish, review, respond }) {
  // One that was not sent before the pull request was merged or closed is given up.
  const isOver = ["merged", "closed"].includes(publish?.ended);
  if (!publish?.sent || isOver || !respond?.done || respond.correcting || respond.items
    || publish.sent === review?.approved?.fix) return undefined;
  // The operator can have asked for it without any comment.
  return { titles: (respond.last ?? []).filter(({ decision }) => decision === "fix").map(({ title }) => title),
    done: respond.done };
}

/** Whether the last word of the discussion is an answer to the operator about the fix as it is now. */
function isHeard({ talk, review }) {
  const last = talk?.said.at(-1);
  return last?.by === "claude" && !talk.unanswered && talk.byItself?.at !== talk.said.length - 1
    && last.round === review?.round;
}

/** What the answer that puts a decision off is called, whatever is asked. */
const LATER = "decide later";
const COLUMNS = { triage: "triage", reproduce: "reproduce", plan: "fix", fix: "fix", review: "review",
  uses: "review", show: "review", sum: "review", decision: "review", publish: "pull", respond: "pull", after: "after" };

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** What a fix that waits for its operator leaves to read, and how much of what was expected is true. */
function glance(data) {
  const marks = expectations(data, shown(data)?.tried).map(({ mark }) => mark);
  return { marks, lines: data.lines,
    points: toRead(data.look)?.length ?? 0 };
}

/**
 * What the board shows of a run, and all that others than its operator may see: no path, no log, no code. `status` is
 * "done", "waiting" (for the operator), "forum" (for people there: a fix that cannot be merged yet is one, even if its
 * operator can already review it), "later" (they `put` it off),
 * "stopped", "queued", "watching" (its pull request,
 * or CI) or "running". `halted` says why it stopped in the middle of its work, and `goOn` is the answer that lets it go
 * on, `{ id, text }`, when nothing is to read first. `needed` is whether it goes no further without its operator, who
 * did not choose that.
 */
export function summary(data, { question, ended, phase, offer, put }) {
  const { key, costUsd, outcome, publish, operator, proposed } = data;
  const title = titleOf(data);
  const at = steps(data, "running")
    .find(({ state }) => !["done", "todo"].includes(state));
  let status = "running";
  let reason;
  let text = phase.text.replace(/^(?:Watching the pull request|After the merge): /, "");
  if (finished(data)) {
    status = "done";
    text = publish?.ended ?? "not taken";
    reason = outcome?.state === "refused" && !isSecret(data) ? oneLine(outcome.reason, 300) : undefined;
  } else if (question?.waits) {
    const { answers } = data.forum;
    status = "forum";
    text = answers.length > 0 ? `the last answer was on ${day(answers.at(-1).at)}` : "nobody has answered yet";
  } else if (question) {
    status = "waiting";
    text = question.title.trim().replace(`${key}: `, "");
  } else if (ended) {
    status = "stopped";
    // Why may name a file of this machine.
    text = data.respond?.stopped ? "not watched" : "Open it to see why";
    if (put || data.halted) [status, text] = ["later", "Open it to go on"];
  } else if (phase.queued) status = "queued";
  else if (offer) status = isHeld(data.forum, Date.now()) ? "forum" : "watching";
  // In the middle of a stage, which a stop of the factory would lose.
  const begun = status === "queued" && phase.begun;
  // Another question can be asked there: access to a site, or whether to post something.
  const reviews = status === "waiting" && at?.id === "decision" && question.view === "decision" && !question.fields;
  // Not when Claude has something for its operator, who did not answer yet.
  if (reviews && isHeldQuietly(data.forum, Date.now()) && ["a", "m"].includes(question.main) && !isHeard(data)) {
    status = "forum";
    text = `${lower(holdSays(data.forum, Date.now()).title)}. You can already review it`;
  }
  const held = status === "waiting" && isHeld(data.forum, Date.now()) ? holdSays(data.forum, Date.now()) : undefined;
  const halted = question?.halted
    ?? (status === "stopped" && !data.respond?.stopped ? "Open it to see why." : undefined);
  const goOn = question?.halted && question.choices.g ? { id: question.id, text: question.choices.g } : undefined;
  return { key, title, place: placeOf(data), costUsd, ...reviews && status === "waiting" && { glance: glance(data) },
    operatorMs: data.operatorMs ?? 0, answers: data.answers?.length ?? 0,
    operator, proposed: Boolean(proposed) && !outcome,
    url: publish?.url ?? (status === "done" ? undefined : sourceOf(data)),
    column: COLUMNS[at?.id] ?? "pull", status, ...begun && { begun }, text, halted, goOn, held: held?.title,
    needed: status === "waiting" || (status === "stopped" && !data.respond?.stopped),
    reason, closed: outcome?.closed, unseen: isUnseen(data),
    endedAt: data.endedAt,
    since: phase.since };
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_ANSWER) throw new Error("The answer is too long");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function openBrowser(url) {
  const program = { darwin: "open", win32: "explorer" }[process.platform] ?? "xdg-open";
  await run(program, [url], { timeout: 10_000 }).catch(() => {});
}

/** The page of one run: `term` is what the run talks to, and `changed` is called when what it shows is not the same. */
function createRun(key, { log, tell, changed, activityAdded, working = false }) {
  const activity = [];
  let record;
  let notes = [];
  let question;
  let answered;
  // What the operator can do while nothing is asked: `{ id, choices, write, view, title, why, what }`, as for a
  // question.
  let offer;
  // What they wrote then: it answers the question that this choice leads to.
  let written;
  // The operator stops the run: whatever it wants to say or ask next ends it, as a stop of the factory would.
  let halting = false;
  const stopped = () => Object.assign(new Error("You stopped it."), { code: "HALTED" });
  const goesOn = () => {
    if (halting) throw stopped();
  };
  let accept;
  let phase = { text: "Starting…", since: Date.now() };
  let ended;
  // Whether the operator's last answer was to decide later.
  let put = false;
  // Only one run works at a time: what a session or a build does is of that one.
  let atWork = working;

  const data = () => record?.data ?? { key, stages: {}, costUsd: 0, activeMs: 0 };
  const doing = () => {
    if (ended) return "ended";
    if (question?.waits) return "forum";
    return question ? "waiting" : "running";
  };
  const state = () => {
    const { title, costUsd, activeMs, stages, outcome, review, reviewer, publish, respond, corrected,
      after, operatorMs = 0, answers = [], look, spared, talk, triageTalk, planTalk, stopTalk, asked } = data();
    return {
      key, title, place: placeOf(data()), source: sourceOf(data()), isNew: Boolean(data().small),
      costUsd, activeMs, operatorMs, answers: answers.length, look: toRead(look), spared, notes, asked,
      steps: steps(data(), doing(), question?.view),
      question, phase, ended, unseen: isUnseen(data()), outcome,
      refusal: outcome?.state === "refused" ? outcome.reason
        : stages.triage?.result?.answer
          && refusalFromAnswer(stages.triage.result.answer, stages.triage.result.noBrowser, hasNoIssue(data()),
            (kinds) => cannotTake(data(), kinds)),
      results: Object.fromEntries(Object.entries(stages).map(([id, { result }]) => [id, result])),
      corrected, risk: riskOf(data()), findings: reviewer?.findings ?? [], proof: reviewer?.proof,
      covered: coverage(reviewer, shown(data())?.tried), places: reviewer?.places ?? [],
      angles: anglesOf(shown(data())?.tried), mistakes: reviewer?.mistakes ?? [],
      uses: usesOf(data()), notRun: notRunOf(data()), told: stages.fix?.result && toldOf(data()),
      expected: expectations(data(), shown(data())?.tried), triageTalk, planTalk, stopTalk,
      before: data().before,
      forum: holdSays(data().forum, Date.now()) ?? forumSays(data().forum, Date.now()),
      talk: talk && { ...talk, posts: talk.posts?.map((post) => ({ ...post, pictures: picturesIn(post.text) })) },
      heard: isHeard(data()),
      looked: isLookedAt(data()),
      comments: review?.comments, url: publish?.url, pull: respond?.pull,
      pictures: publish?.pictures, notUploaded: publish?.notUploaded, shown: shown(data()),
      after: after && { ...after, branches: after.branches.map((branch) =>
        ({ ...branch, text: describeBranch(branch) })),
      followUps: after.followUps?.map((of) => ({ ...of, name: nameOf(of) })) },
      halting, items: respond?.items ?? respond?.last,
      corrects: correctsOf(data()), offer, now: Date.now(),
    };
  };
  const add = ({ kind, text, detail, progress }) => {
    const line = { kind, text: plain(text, 1000), detail: detail && plain(detail, 1000), progress, at: Date.now() };
    activity.push(line);
    if (activity.length > MAX_ACTIVITY) activity.shift();
    activityAdded(line);
  };
  const hear = (line) => {
    if (atWork) add(line);
  };
  live.on("activity", hear);

  /** The operator read this page, or used it, during `ms`. It is saved with what comes next. */
  const attend = (ms) => {
    if (record && Number.isFinite(ms)) countTime(record.data, ms, MAX_ATTENTION_MS);
  };

  /** Nothing is asked any more. */
  const goOn = () => {
    question = undefined;
    answered = undefined;
    notes = [];
    phase = { text: "Going on…", since: Date.now() };
  };

  /** Takes an answer from the browser. Resolves to whether it was one to what is asked now. */
  const answer = async ({ id, choice, text, values, attention }) => {
    attend(attention);
    if (offer?.id === id && Object.hasOwn(offer.choices, choice)) {
      if (choice === offer.write && typeof text === "string") written = text.trim() || undefined;
      accept(choice);
      return true;
    }
    const fits = question?.choices ? Object.hasOwn(question.choices, choice)
      : typeof text === "string" || (question?.cancel && choice === "cancel");
    // Answered already, perhaps from another tab.
    if (!question || question.id !== id || !fits) return false;
    const { resolve, reject, apply, take } = answered;
    // This choice comes with what the operator wrote.
    if (choice !== undefined && choice === question.write) {
      if (typeof text !== "string" || !text.trim()) return false;
      take(text.trim());
    }
    put = question.choices?.[choice] === LATER;
    goOn();
    // The browser needs no wait for what follows.
    (async () => {
      if (values && apply) await apply(values);
      changed();
      resolve(choice === "cancel" ? undefined : choice ?? text.trim());
    })().catch(reject);
    return true;
  };

  const own = () => summary({ ...data(), key }, { question, ended, phase, offer, put });
  const note = (kind, text, label) => {
    if (!String(text ?? "").trim()) return;
    notes.push({ kind, text: plain(text, 3000).trim(), label });
    changed();
  };
  const wait = async (title, asked, { apply, take, ready } = {}) => {
    goesOn();
    if (written && (asked.write || !asked.choices)) {
      const text = written;
      written = undefined;
      take?.(text);
      return asked.write ?? text;
    }
    const id = randomUUID();
    question = { id, title, ...asked };
    const reply = new Promise((resolve, reject) => {
      answered = { resolve, reject, apply, take };
    });
    changed();
    log(asked.waits ?? `Waiting for you in the browser: ${title.trim()}`);
    ready?.then(() => {
      if (question?.id !== id) return;
      const { resolve } = answered;
      goOn();
      changed();
      resolve();
    });
    // Nothing presses while the forum has its say.
    if (own().status !== "forum") await tell(title.trim());
    return reply;
  };
  /**
   * Shows `choices` until one is taken, `ms` have passed or `ready` resolves. `write` is the one with a message, in
   * the discussion of `view`; `why` and `what` are as for ask(). With a `title`, no choice stands out.
   */
  const pause = (ms, choices, ready, { write, view, title, why, what } = {}) => {
    goesOn();
    offer = { id: randomUUID(), choices, write, view, title, why, what };
    // Nothing asked for it: it is not the answer to what comes much later.
    written = undefined;
    changed();
    return new Promise((resolve, reject) => {
      const mine = offer;
      const timer = ms === undefined ? undefined : setTimeout(() => accept(), ms);
      accept = (choice) => {
        if (offer !== mine) return;
        clearTimeout(timer);
        offer = undefined;
        if (halting) return reject(stopped());
        return resolve(choice);
      };
      ready?.then(accept);
    });
  };
  return {
    key,
    state,
    answer,
    attend,
    activity: () => activity,
    halting: () => halting,
    refused: () => data().outcome?.state === "refused",
    merged: () => Boolean(data().after?.done),
    stop: () => stopOf(data()),
    over: () => finished(data()),
    /** The operator knows how the run ended. */
    async see() {
      if (!isUnseen(data())) return;
      record.data.seen = true;
      await record.save();
    },
    summary: own,
    /** A picture or a video of the fix as it is now; undefined for any other name. */
    picture(name) {
      const { views = [], tried } = record && shown(record.data) || {};
      const folder = [...allPicturesOf(views), ...videosOf(views)].includes(name) && "shots"
        || tried?.wrong && picturesTried(tried).includes(name) && "tried";
      return folder ? readFile(record.path(`${folder}/${name}`)).catch(() => undefined) : undefined;
    },
    /** What a session showed in a discussion. */
    made: (asked) => record && madeFile(record, asked),
    file: (name) => record && readFile(record.path(name)).catch(() => ""),
    /** What the fix changes since what the pull request has, as a patch; empty when it cannot be known. */
    since: async () => {
      if (!record) return "";
      const read = (name) => readFile(record.path(name));
      return Promise.all(["sent.patch", "fix.patch"].map(read))
        .then(([sent, fix]) => comparePatches(record.path("checkout"), "HEAD", sent, fix)).catch(() => "");
    },
    /** Stops the run where it is: what it works on is lost, and the rest is kept. */
    halt() {
      halting = true;
      phase = { text: "Stopping…", since: Date.now() };
      if (offer) accept();
      if (question) {
        const { reject } = answered;
        goOn();
        reject(stopped());
      }
      changed();
    },
    /** The run goes on after end(). */
    begin() {
      halting = false;
      // What was offered while it was stopped.
      if (offer) accept();
      ended = undefined;
      notes = [];
      phase = { text: "Starting…", since: Date.now() };
      changed();
    },
    /** Shows how the run ended. */
    end(text) {
      ended = { text: plain(text) };
      halting = false;
      question = undefined;
      changed();
    },
    dispose: () => live.off("activity", hear),
    term: {
      /** Shows the run of this record, each time it is saved. */
      follow(opened) {
        record = opened;
        const save = record.save.bind(record);
        record.save = async () => {
          await save();
          changed();
        };
        changed();
      },
      working(value) {
        atWork = value;
      },
      /** Ends the run here when the operator stopped it. */
      goesOn,
      say: (text) => note("text", text),
      title: (text) => note("title", text),
      field: (label, text) => note("field", text, label),
      item: (text) => note("item", text),
      block: (text) => note("text", text),
      step(text, { queued = false, begun = false } = {}) {
        goesOn();
        const last = text.split("\n").at(-1);
        phase = { text: plain(last), since: Date.now(), queued, begun };
        notes = [];
        log(last);
        add({ kind: "phase", text: last });
        changed();
      },
      line: (prompt, { cancel = false } = {}) => wait(prompt, { cancel }),
      /**
       * `why` says why it is asked, and `what`, by choice, what happens then.
       * `proposal` is the question as the page asks it, when it is about the answer `main`, which stands out.
       * `view` is the step whose content goes with the question, `places` the answers that go somewhere else in the
       * page, by the name of the place, `texts` what the operator can edit in `fields`: `apply` gets it as they left
       * it, before the answer. `about` is the number of the change after the merge that it decides on. `write.choice`
       * is the answer that comes with a message, which `write.take` gets.
       * `halted` says why the work stopped in the middle, when it only goes on with an answer.
       * `waits` says who else the run waits for: the operator has nothing to do, and is not told.
       * Once `ready` resolves, there is no need to ask any more, and no answer.
       */
      ask: (title, choices, { proposal, view, main, places, texts, fields, files, apply, write, ready, about, why,
        what, waits, halted } = {}) =>
        wait(title, { choices, proposal, why, what, waits, halted, view, main, places, texts, fields, files, about,
          write: write?.choice },
          { apply, take: write?.take, ready }),
      // They know that it stopped.
      tell: async (text) => (halting ? undefined : tell(text)),
      pause,
    },
  };
}

/**
 * Starts the pages, which only this machine can reach, and only with the secret in their address, which other pages of
 * the browser do not know. They show the run `single`, or a board of all the runs; `start(key)` then takes the keys the
 * operator types, and resolves to what is wrong with one; `leave(key, { drop })` stops a run, and takes it off
 * the board with `drop`; `propose()` has the factory look for issues to take, and
 * resolves to what it found; `fixEasy({ projects, count })` has it fix the easiest ones, and resolves to the same;
 * `usual(id, out)` has a reason ask for a full review or not, and resolves to why it cannot,
 * `report()` resolves to the past issues with their
 * numbers, and `past(key, over)` to `{ earlier, notes }`: the runs on an issue that were set aside, and what failed
 * in the last one when it is `over`. `care` looks for problems in an extension: `read()` resolves to what it found, and
 * the others do what the operator asks.
 * `learn({ own })` has the factory review its past runs or its own code, `correct({ started, number, drop })`
 * corrects what one of these reviews found, or leaves it out, also as `corrected` already, and `learned()`
 * resolves to all they found. `waiting` is what waits for the operator everywhere: `read()` resolves to what was found,
 * and `update()` looks again. `sites` opens the two XWikis of a run, as createSites() makes it. `specs` makes the specs
 * of what has no issue yet: `read()` resolves to them. `login` tells whether Claude answers on this machine, as
 * createLogin() does, and `boxLogin` in the sandboxes. `addressFile` keeps the address for the next time. `log` prints
 * in the terminal.
 */
export async function openPages({ single, start, leave, propose, fixEasy, care, report, usual, past, learn, correct,
  learned, waiting, works, specs, sites, login, boxLogin, restart, addressFile, log = console.log, tell = notify,
  show = openBrowser } = {}) {
  // The same after a restart: the pages that are open then find the factory again.
  const kept = addressFile ? await readFile(addressFile, "utf8").then(JSON.parse).catch(() => ({})) : {};
  const secret = /^[\da-f-]{36}$/.test(kept.secret) ? kept.secret : randomUUID();
  const runs = new Map();
  // Each browser tab, with the run it shows; none for the board.
  const clients = new Map();
  // A page that finds another one after a restart has old scripts.
  const boot = randomUUID();
  let answering = 0;

  const send = (client, event, data) => client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const showing = (key) => [...clients].filter(([, shown]) => shown === key).map(([client]) => client);
  /** How many times something else than a run changed, such as an idea: a page that shows it reads it again. */
  let news = 0;
  const board = () => ({ news, runs: [...runs.values()].map((one) => one.summary()), now: Date.now(),
    proposes: Boolean(propose), fixesEasy: Boolean(fixEasy), loginProblem: login?.problem(),
    restart: restart?.state() });
  /** What else waits for the operator, who goes from one to the next. */
  const others = (key) => board().runs.filter((one) => one.needed && one.key !== key)
    .map(({ key: other, title, glance: of }) => ({ key: other, title,
      glance: of && { lines: of.lines, points: of.points } }));
  /** A record that the page cannot show must stop neither the run nor the other pages. */
  const sendState = (client, key) => {
    let state;
    try {
      state = stateOf(key);
    } catch (error) {
      return send(client, "failed", { message: error.message });
    }
    return send(client, "state", state);
  };
  const stateOf = (key) => ({ ...runs.get(key).state(), board: !single, others: others(key),
    sites: sites && (sites.of(key) ?? {}) });
  const changed = (key) => {
    if (key === undefined) news += 1;
    if (runs.has(key)) for (const client of showing(key)) sendState(client, key);
    for (const client of showing(undefined)) send(client, "board", board());
  };
  const open = (key) => {
    if (!runs.has(key)) {
      runs.set(key, createRun(key, { tell, working: Boolean(single), changed: () => changed(key),
        log: single ? log : (text) => log(`${key}  ${text}`),
        activityAdded: (line) => {
          for (const client of showing(key)) send(client, "activity", line);
        } }));
      changed(key);
    }
    return runs.get(key);
  };

  // Nothing goes on without it, so every page says it.
  const sendBoxLogin = (client) => send(client, "boxLogin", { problem: boxLogin?.problem() });
  boxLogin?.follow(() => [...clients.keys()].forEach(sendBoxLogin));

  const post = async (name, request, response) => {
    const body = await readBody(request);
    if (name === "start" && start) {
      const problem = await start(String(body.key ?? "").trim().toUpperCase(), body.pull && String(body.pull));
      return response.writeHead(problem ? 400 : 204, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" })
        .end(problem);
    }
    if ((name === "propose" && propose) || (name === "easy" && fixEasy)) {
      const said = await (name === "easy" ? fixEasy(body) : propose());
      return response.writeHead(200, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" }).end(said);
    }
    if (name === "restart" && restart) {
      // It waits for what is at work, and tells of it on the board.
      if (body.cancel === true) restart.cancel();
      // This request is itself something at work until it ends.
      else setImmediate(() => restart.start());
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "login" && login) {
      const wrong = await login.again() ?? "";
      return response.writeHead(200, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" }).end(wrong);
    }
    if (name === "leave" && leave && runs.has(body.run)) {
      await leave(body.run, { drop: body.drop === true });
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "seen") {
      await runs.get(body.run)?.see();
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "learn" && learn) {
      // It takes minutes, and tells its end itself.
      learn({ own: body.own === true });
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "correct" && correct) {
      const drop = body.drop === true;
      const end = correct({ started: body.started, number: body.number, drop,
        ...drop && body.corrected === true && { corrected: true } });
      // It takes minutes otherwise, and tells its end itself.
      if (drop) await end;
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "usual" && usual) {
      const problem = await usual(String(body.id), body.out === true);
      return response.writeHead(problem ? 400 : 204, HEADERS).end(problem);
    }
    if (name === "update" && waiting) {
      // It takes minutes too: the page asks how far it is.
      waiting.update();
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "aside" && waiting) {
      await waiting.put(String(body.id), body.back === true);
      return response.writeHead(204, HEADERS).end();
    }
    if (Object.hasOwn(CARE, name) && care) {
      // A search takes long, and tells its end itself.
      const done = care[CARE[name]](body);
      if (name !== "care-start") await done;
      return response.writeHead(204, HEADERS).end();
    }
    if (Object.hasOwn(SPECS, name) && specs) {
      // The name of a new one, for its page.
      const said = await specs[SPECS[name]](body) ?? "";
      return response.writeHead(200, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" }).end(said);
    }
    if (Object.hasOwn(WORKS, name) && works) {
      await works[WORKS[name]]({ ...body, id: String(body.id) });
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "sites" && sites && runs.has(body.run)) {
      // It takes minutes: the page is told how far it is.
      if (body.stop === true) sites.stop(body.run);
      else sites.start(body.run);
      return response.writeHead(204, HEADERS).end();
    }
    if (name === "attention") {
      runs.get(body.run ?? single)?.attend(body.ms);
      return response.writeHead(204, HEADERS).end();
    }
    const taken = name === "answer" && await runs.get(body.run ?? single)?.answer(body);
    return response.writeHead(taken ? 204 : 409, HEADERS).end();
  };

  const serve = async (request, response) => {
    const { port } = server.address();
    const refuse = (code) => response.writeHead(code, HEADERS).end();
    const { pathname, searchParams } = new URL(request.url, "http://127.0.0.1");
    const [, given, name = "", ...more] = pathname.split("/");
    if (request.headers.host !== `127.0.0.1:${port}` || given !== secret || more.length > 0) return refuse(404);
    if (request.method === "POST") {
      if (request.headers.origin !== `http://127.0.0.1:${port}`) return refuse(403);
      answering += 1;
      return post(name, request, response).finally(() => {
        answering -= 1;
      });
    }
    if (request.method !== "GET") return refuse(405);
    const key = searchParams.get("run") ?? single;
    if (name === "events") {
      response.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" });
      if (key !== undefined && !runs.has(key)) return send(response, "gone", {});
      clients.set(response, key);
      request.on("close", () => clients.delete(response));
      send(response, "boot", boot);
      sendBoxLogin(response);
      if (key === undefined) return send(response, "board", board());
      send(response, "start", runs.get(key).activity());
      return sendState(response, key);
    }
    const reply = (type, content) =>
      response.writeHead(200, { ...HEADERS, "Content-Type": `${type}; charset=utf-8` }).end(content);
    if (name === "trackers") return reply("application/json", JSON.stringify(openProjects()));
    if (name === "report" && report) return reply("application/json", JSON.stringify(await report()));
    if (name === "care" && care) return reply("application/json", JSON.stringify(await care.read()));
    if (name === "care-picture" && care) {
      const content = await care.picture(searchParams.get("of"), searchParams.get("file") ?? "");
      return content ? response.writeHead(200, { ...HEADERS, "Content-Type": "image/png" }).end(content) : refuse(404);
    }
    if (name === "specs" && specs) return reply("application/json", JSON.stringify(await specs.read()));
    if (name === "spec-file" && specs) {
      const { of, at, name: wanted } = Object.fromEntries(searchParams);
      const made = await specs.file({ of, at, name: wanted });
      return made ? response.writeHead(200, { ...HEADERS, ...made.headers }).end(made.content) : refuse(404);
    }
    if (name === "waiting" && waiting) {
      const { runs: here } = board();
      return reply("application/json", JSON.stringify({ ...await waiting.read(),
        // The board has these, or they were merged or closed since this was read.
        over: here.filter(({ url }) => url).map(({ url }) => url),
        started: here.filter(({ status }) => status !== "done").map(({ key }) => key),
        works: await works?.list(),
        searches: await care?.list(),
        specs: (await specs?.read())?.specs ?? [],
        runs: here.filter(({ needed }) => needed), underWay: here.map(({ key }) => key) }));
    }
    if (name === "work" && works) {
      return reply("application/json", JSON.stringify(await works.read(searchParams.get("of") ?? "")));
    }
    if (name === "work.patch" && works) {
      return reply("text/plain", await works.patch(searchParams.get("of") ?? "", searchParams.get("text")));
    }
    if (name === "learned" && learned) return reply("application/json", JSON.stringify(await learned()));
    if (name === "past" && past && runs.has(key)) {
      return reply("application/json", JSON.stringify(await past(key, runs.get(key).over())));
    }
    if (PATCHES.test(name) && runs.has(key)) return reply("text/plain", await runs.get(key).file(name) ?? "");
    if (name === "since.patch" && runs.has(key)) return reply("text/plain", await runs.get(key).since());
    if ((PICTURE.test(name) || VIDEO.test(name)) && runs.has(key)) {
      const content = await runs.get(key).picture(name);
      const type = VIDEO.test(name) ? "video/webm" : "image/png";
      return content ? response.writeHead(200, { ...HEADERS, "Content-Type": type }).end(content) : refuse(404);
    }
    if (name === "made" && runs.has(key)) {
      const made = await runs.get(key).made(Object.fromEntries(searchParams));
      return made ? response.writeHead(200, { ...HEADERS, ...made.headers }).end(made.content) : refuse(404);
    }
    if (!Object.hasOwn(ASSETS, name)) return refuse(404);
    const [file, type] = ASSETS[name];
    return reply(type, await readFile(new URL(file, WEB)));
  };
  const server = createServer((request, response) => {
    serve(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(400, HEADERS);
      response.end();
    });
  });
  const listen = (at) => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(at, "127.0.0.1", () => resolve(server.off("error", reject)));
  });
  // Another program can have taken it.
  await listen(Number.isInteger(kept.port) ? kept.port : 0).catch(() => listen(0));
  if (addressFile) {
    // Whoever knows the secret can answer for the operator.
    await writeFile(addressFile, JSON.stringify({ port: server.address().port, secret }), { mode: 0o600 });
  }
  if (single) open(single);
  const url = `http://127.0.0.1:${server.address().port}/${secret}/`;
  log(`The ${single ? "run is" : "factory is"} in your browser: ${url}`);
  await show(url);
  return {
    url,
    open,
    changed,
    all: () => board().runs,
    /** Whether something that the operator asked for in a page is not done yet. */
    answering: () => answering > 0,
    /** Takes a run off the board. */
    drop(key) {
      for (const client of showing(key)) {
        send(client, "gone", {});
        clients.delete(client);
      }
      runs.get(key)?.dispose();
      runs.delete(key);
      changed(key);
    },
    async close() {
      for (const one of runs.values()) one.dispose();
      for (const client of clients.keys()) client.end();
      const force = setTimeout(() => server.closeAllConnections(), 500);
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeIdleConnections();
      });
      clearTimeout(force);
    },
  };
}

/** The page of the run on `key` alone, as what the run talks to. */
export async function openPage(key, options) {
  const pages = await openPages({ ...options, single: key });
  const { term, end } = pages.open(key);
  return { ...term, url: pages.url,
    /** Shows how the run ended, then stops the page. */
    async close(message) {
      end(message);
      await pages.close();
    } };
}
