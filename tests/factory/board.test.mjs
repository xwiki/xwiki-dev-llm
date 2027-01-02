import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { openBoard } from "../../factory/lib/board.mjs";
import { partsOf } from "../../factory/lib/entry.mjs";
import { holdFor } from "../../factory/lib/forum-wait.mjs";
import { live } from "../../factory/lib/live.mjs";
import { createLogin } from "../../factory/lib/own-login.mjs";
import { summary } from "../../factory/lib/page.mjs";
import { holdTurns } from "../../factory/lib/queue.mjs";
import { byEffort, effort, ticks } from "../../factory/web/board.js";

const TRIAGED = { attempts: 1, refusals: [], result: { answer: {
  outcome: "done", problem: "P", fix: "F", proof: "T", watchOut: [],
  stillApplies: { answer: true, evidence: "" }, agreement: { recommended: false, why: "", link: "" },
  failingCheck: { possible: true, how: "", needsUiTest: false }, tier: { level: "low", why: "" }, needsAccess: [],
} } };
let root;
let pages;
let streams;
let sessions;
let noSecurity;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-board-"));
  streams = [];
  sessions = [];
  noSecurity = undefined;
  pages = undefined;
});
afterEach(async () => {
  for (const stream of streams) stream.abort();
  // All tests share the line of those that wait for their turn: what a run still does holds it for the next test.
  sessions.isOver = true;
  while (sessions.length > 0) sessions.shift()();
  await pages?.close();
  // What still ends can write there meanwhile.
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const folder = (key) => join(root, "runs", key);
const saved = (key) => JSON.parse(readFileSync(join(folder(key), "run.json"), "utf8"));
function keep(key, data) {
  mkdirSync(folder(key), { recursive: true });
  writeFileSync(join(folder(key), "run.json"), typeof data === "string" ? data
    : JSON.stringify({ key, title: `Title of ${key}`, costUsd: 1, activeMs: 0, stages: {}, ...data }));
}

/** Opens the board. A stage's session lasts until the test ends it with `sessions.shift()()`. */
async function open({ learn, login, boxLogin, told = [], intake, easy, easiest, issues = [], searches = [], remarks,
  released = [], budgetUsd = 10, limits, more, restart } = {}) {
  // Of this test: what goes on after its end must not give a session to the next one.
  const mine = sessions;
  const outside = {
    now: Date.now, root, login, boxLogin, operator: async () => "Op", trackerUser: async () => undefined,
    canCorrect: () => false,
    canPost: () => true,
    readConfig: async () => ({ forum: { everyMinutes: 30, days: 7 },
      repositories: { BLOG: "x/application-blog" }, maxUnderWay: 3,
      allowedAccess: [], images: [], learn, intake, easy, oneDecision: easy && {},
      ...remarks && { remarks: { everyMinutes: 60, days: 120 } },
      ...limits, run: { budgetUsd }, stages: { triage: { model: "m", budgetUsd: 1, minutes: 1 },
        discuss: { model: "m", budgetUsd: 1, minutes: 1 } } }),
    isConfidential: async () => false, whyNoSecurity: async () => noSecurity,
    findRepository: async (key) => {
      if (!key.startsWith("BLOG-")) throw new Error(`No repository names the project of ${key}`);
      return "x/application-blog";
    },
    readClosing: async () => ({ now: { fix: ["2.0"] }, released }), readRemarks: async () => remarks,
    judgeRemarks: async () => ({ clear: false, said: "Ann asks." }),
    loadTrackers: async () => {}, foundRepositories: async () => ({}), readyTemplate: async () => {},
    readIssue: async (key) => ({ key, title: `Title of ${key}`, status: "Open" }),
    openPullRequests: async () => [],
    openIssues: async (search) => {
      searches.push(search);
      return issues.filter((key) => !search.known.includes(key));
    },
    easiestIssues: async () => easiest,
    readProject: async () => ({ versions: [], components: [], types: [], priorities: [] }),
    checkout: async () => "url",
    sendRuns: async () => {},
    prepare: async () => "base",
    takeRefusals: async () => [],
    dropCode: async () => {}, dropTemplates: async () => {},
    removeSandbox: async () => {}, removeSandboxes: async () => {},
    runSession: () => new Promise((resolve, reject) => {
      const end = () => reject(new Error("The session broke in /Users/me"));
      if (mine.isOver) end();
      else mine.push(end);
    }),
    ...more,
  };
  pages = await openBoard({ log: () => {}, tell: async (text) => told.push(text), show: async () => {}, restart },
    outside);
  return outside;
}

/** Resolves to the first `event` that passes, of what a browser gets for `run`, or for the board without one. */
async function first(event, passes = () => true, run = undefined) {
  const stop = new AbortController();
  streams.push(stop);
  const { body } = await fetch(`${pages.url}events${run ? `?run=${run}` : ""}`, { signal: stop.signal });
  let text = "";
  let last = "nothing";
  const timer = setTimeout(() => stop.abort(new Error(`No such ${event}. The last one: ${last}`)), 5_000);
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const parts = (text + chunk).split("\n\n");
    text = parts.pop();
    for (const part of parts) {
      const [, name, data] = /^event: (\w+)\ndata: (.*)$/.exec(part);
      if (name !== event) continue;
      last = data;
      if (!passes(JSON.parse(data))) continue;
      clearTimeout(timer);
      return JSON.parse(data);
    }
  }
  return undefined;
}
const post = (name, body) => fetch(pages.url + name,
  { method: "POST", headers: { Origin: new URL(pages.url).origin }, body: JSON.stringify(body) });
async function atWork() {
  for (let i = 0; sessions.length === 0; i += 1) {
    assert.ok(i < 500, "No session started");
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}
const statuses = ({ runs }) => runs.map(({ key, status }) => `${key} ${status}`).join(", ");
const board = (expected) => first("board", (data) => statuses(data) === expected);

test("the runs that were kept go on where they were, but for one that the operator stopped", async () => {
  keep("BLOG-1", { stages: { triage: TRIAGED } });
  keep("BLOG-2", { halted: true, allowed: [], refused: [] });
  keep("BLOG-3", { outcome: { state: "refused" } });
  keep("BLOG-4", { allowed: [], refused: [] });
  keep("BLOG-1.2026-12-23T18-04-44-003Z", {});
  await open();
  await atWork();
  const { runs } = await board("BLOG-1 waiting, BLOG-2 later, BLOG-3 done, BLOG-4 running");
  assert.equal(runs[1].text, "Open it to go on");
  const { question } = await first("state", (state) => state.question, "BLOG-1");
  assert.equal((await post("answer", { run: "BLOG-2", id: question.id, choice: "q" })).status, 409);
  sessions.shift()();
  // It goes on once the operator says so.
  const { offer } = await first("state", (state) => state.offer, "BLOG-2");
  await post("answer", { run: "BLOG-2", id: offer.id, choice: "g" });
  await atWork();
  await first("board", ({ runs: now }) => now.find(({ key }) => key === "BLOG-2").status === "running");
  assert.equal(saved("BLOG-2").halted, undefined);
  sessions.shift()();
});

test("a run is stopped at any time, and does not go on by itself after that", async () => {
  const outside = await open();
  const removed = [];
  outside.removeSandboxes = async (start) => {
    removed.push(start);
    // The first time, it is not there yet.
    if (removed.length > 2) sessions.shift()();
  };
  await post("start", { key: "BLOG-1" });
  await atWork();
  await post("start", { key: "BLOG-2" });
  await board("BLOG-1 running, BLOG-2 queued");
  // While it waits for its turn, then in the middle of a session.
  await post("leave", { run: "BLOG-2" });
  await board("BLOG-1 running, BLOG-2 later");
  await post("leave", { run: "BLOG-1" });
  await board("BLOG-1 later, BLOG-2 later");
  assert.deepEqual(removed, ["factory-blog-2-", "factory-blog-1-", "factory-blog-1-"]);
  assert.deepEqual([saved("BLOG-1").halted, saved("BLOG-2").halted], [true, true]);
  assert.match((await first("state", (state) => state.ended, "BLOG-1")).ended.text, /You stopped it/);
});

test("a run leaves the board while it asks something, and its files are kept", async () => {
  keep("BLOG-1", { stages: { triage: TRIAGED } });
  await open();
  await board("BLOG-1 waiting");
  await post("leave", { run: "BLOG-1", drop: true });
  await board("");
  assert.equal(readdirSync(join(root, "runs")).filter((name) => name.startsWith("BLOG-1.")).length, 1);
});

test("the factory goes on when it cannot look at its own work", async () => {
  const why = "It changes something that the issue does not ask for.";
  keep("BLOG-1", { halted: true });
  keep("BLOG-2", { started: "2099-01-01T10:00:00Z", reasons: [why], spared: [why], look: [],
    outcome: { state: "accepted" }, review: { asked: ["No"] },
    publish: { url: "https://github.com/x/y/pull/1", ended: "merged" }, after: { done: "now",
      merge: { commit: "abc", base: "master", at: "2026-12-24T15:16:07Z" }, failures: [] } });
  writeFileSync(join(root, "usual.json"), JSON.stringify({ beyond: "2026-12-24T10:00:00Z" }));
  // It cannot write there.
  mkdirSync(join(root, "usual.json.new"));
  const told = [];
  await open({ told, easy: {}, more: { readFate: async () => ({ reopened: false, reverted: false }) } });
  await board("BLOG-1 later, BLOG-2 done");
  await post("leave", { run: "BLOG-1", drop: true });
  for (let i = 0; told.length === 0 && i < 300; i += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.match(told.join(), /^The factory could not look at its own work: EISDIR/);
  await board("BLOG-2 done");
});

test("issues are started from the page, and work one after the other", async () => {
  await open();
  assert.equal(await (await post("start", { key: "nothing" })).text(), "Not an issue key: NOTHING");
  assert.match(await (await post("start", { key: "XWIKI-1" })).text(), /No repository names the project of XWIKI-1/);
  assert.equal((await post("start", { key: " blog-1 " })).status, 204);
  // It runs before it is in line, where the next one could come first.
  await atWork();
  assert.equal((await post("start", { key: "BLOG-2" })).status, 204);
  await board("BLOG-1 running, BLOG-2 queued");
  await first("board", ({ runs }) => runs.find(({ key }) => key === "BLOG-2").title === "Title of BLOG-2");
  live.emit("activity", { kind: "does", text: "Reads A.java" });
  const read = (activity) => activity.some(({ text }) => text === "Reads A.java");
  assert.equal(read(await first("start", () => true, "BLOG-1")), true);
  assert.equal(read(await first("start", () => true, "BLOG-2")), false);
  sessions.shift()();
  const { runs } = await board("BLOG-1 stopped, BLOG-2 running");
  // Why it stopped is in its own page only.
  assert.doesNotMatch(JSON.stringify(runs), /Users/);
  assert.match((await first("state", () => true, "BLOG-1")).ended.text, /broke in/);
  await atWork();
  sessions.shift()();
  await board("BLOG-1 stopped, BLOG-2 stopped");
});

test("an open pull request is taken over once, in the repository of its issue", async () => {
  const outside = await open();
  let repository = "x/other";
  outside.readTaken = async (id) => {
    if (id !== "gh:x/y#3") throw new Error("It is a draft.");
    return { key: "BLOG-3", repository, number: 3, url: "https://github.com/x/y/pull/3", body: "" };
  };
  const take = async (pull) => (await post("start", { key: "BLOG-9", pull })).text();
  assert.equal(await take("gh:x/y#4"), "It is a draft.");
  assert.equal(await take("gh:x/y#3"), "The factory fixes BLOG-3 in x/application-blog.");
  repository = "x/application-blog";
  assert.equal(await take("gh:x/y#3"), "");
  await atWork();
  await board("BLOG-3 running");
  assert.equal(await take("gh:x/y#3"), "BLOG-3 is on the board already.");
  sessions.shift()();
  await board("BLOG-3 stopped");
});

test("a run that stopped goes on, or leaves the board with its files kept", async () => {
  keep("BLOG-1", "{ not JSON");
  await open();
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "g" });
  const again = await first("state", (state) => state.offer && state.offer.id !== offer.id, "BLOG-1");
  const gone = first("gone", () => true, "BLOG-1");
  assert.deepEqual(Object.keys(again.offer.choices), ["g"]);
  await post("leave", { run: "BLOG-1", drop: true });
  await board("");
  assert.equal(existsSync(folder("BLOG-1")), false);
  assert.equal(readdirSync(join(root, "runs")).filter((name) => name.startsWith("BLOG-1.")).length, 1);
  assert.deepEqual(await gone, {});
});

test("a pull request that the operator stopped watching is left alone when the board is started again", async () => {
  keep("BLOG-1", { publish: { url: "https://github.com/x/y/pull/1", commits: ["c"] }, respond: { stopped: true } });
  await open();
  const { runs } = await board("BLOG-1 stopped");
  assert.equal(runs[0].text, "not watched");
  const { ended, offer } = await first("state", (state) => state.offer, "BLOG-1");
  assert.match(ended.text, /You stopped watching/);
  assert.deepEqual(Object.keys(offer.choices), ["g"]);
});

test("a run that stopped on a vulnerability goes on only when the operator says so", async () => {
  const fix = { attempts: 5, stopped: "A guest can read it", isVulnerability: true };
  keep("BLOG-1", { stages: { triage: TRIAGED, fix }, outcome: { state: "accepted" } });
  await open();
  const { offer, ended } = await first("state", (state) => state.offer, "BLOG-1");
  assert.equal(ended.text, "It stopped here.");
  assert.equal(offer.why, "A guest can read it");
  assert.equal(saved("BLOG-1").stages.fix.stopped, "A guest can read it");
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "p" });
  await board("BLOG-1 running");
});

/** What a session answers, as runSession() gives it. */
const answers = (answer) => ({ status: "done", id: "s1", costUsd: 0.1, tokens: 10, log: "", workedAround: [], answer });

test("the operator asks why a run stopped, and it stays stopped", async () => {
  const fix = { attempts: 5, stopped: "A guest can read it", isVulnerability: true };
  keep("BLOG-1", { stages: { triage: TRIAGED, fix }, outcome: { state: "accepted" }, allowed: [{ site: "a.org" }],
    refused: [] });
  writeFileSync(join(folder("BLOG-1"), "issue.json"), JSON.stringify({ key: "BLOG-1", title: "The issue" }));
  writeFileSync(join(folder("BLOG-1"), "fix-5-2.jsonl"),
    ["{}", JSON.stringify({ type: "result", structured_output: { problem: "The old page shows it" } })].join("\n"));
  const seen = [];
  await open({ more: {
    prepare: async (name, options) => {
      seen.push({ name, ...options });
      return "base";
    },
    allowAccess: async () => assert.fail("no site is open to it"),
    takeRefusals: async () => [{ kind: "ask", site: "b.org", requests: 1, methods: ["GET"], paths: [] }],
    sendFiles: async () => {}, takeFiles: async () => ({ files: [], left: [] }), saveSession: async () => "tar",
    runSession: async (name, session) => {
      seen.push(session);
      return answers({ reply: "A guest opens the page." });
    },
  } });
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  assert.deepEqual(Object.keys(offer.choices), ["p", "w", "n"]);
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "w", text: "Why is it a security issue?" });
  const { stopTalk, ended } = await first("state", (state) => state.offer && state.stopTalk?.said.length === 2,
    "BLOG-1");
  assert.deepEqual(stopTalk.said.map(({ by, text }) => [by, text]),
    [["operator", "Why is it a security issue?"], ["claude", "A guest opens the page."]]);
  assert.equal(ended.text, "It stopped here.");
  const [sandbox, session] = seen;
  assert.equal(sandbox.web, false);
  assert.ok(!session.tools.includes("WebSearch"));
  assert.match(session.prompt, /"stoppedBecause": "A guest can read it"[^]*The old page shows it[^]*Why is it a sec/);
  assert.equal(saved("BLOG-1").stages.fix.stopped, "A guest can read it");
});

test("what is no vulnerability goes on in public once the operator says so", async () => {
  const fix = { attempts: 5, stopped: "A guest can read it", isVulnerability: true };
  keep("BLOG-1", { stages: { triage: TRIAGED, fix }, outcome: { state: "accepted" } });
  await open();
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "n" });
  await board("BLOG-1 running");
  assert.ok(saved("BLOG-1").openly.at);
});

test("a vulnerability goes on privately once the operator says so, and its card says nothing of it", async () => {
  const fix = { attempts: 5, stopped: "A guest can read it", isVulnerability: true };
  keep("BLOG-1", { title: "The password is shown", stages: { triage: TRIAGED, fix }, outcome: { state: "accepted" } });
  await open();
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  const titles = async () => (await first("board", ({ runs }) => runs.length > 0)).runs.map(({ title }) => title);
  assert.deepEqual(await titles(), ["🔒 Private work"]);
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "p" });
  await board("BLOG-1 running");
  assert.equal(saved("BLOG-1").secret.restricted, false);
  assert.deepEqual(await titles(), ["🔒 Private work"]);
});

test("who may not work on a vulnerability is told, and has the other ways out", async () => {
  const fix = { attempts: 5, stopped: "A guest can read it", isVulnerability: true };
  keep("BLOG-1", { title: "A bug", stages: { triage: TRIAGED, fix }, outcome: { state: "accepted" } });
  noSecurity = "Only a committer can.";
  await open();
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "p" });
  const { offer: left } = await first("state", (state) => state.offer && state.offer.id !== offer.id, "BLOG-1");
  assert.match(JSON.stringify(left), /Only a committer can\. So it cannot go on privately/);
  assert.equal(saved("BLOG-1").secret, undefined);
});

test("a refused issue can be started again", async () => {
  keep("BLOG-1", { outcome: { state: "refused" }, stages: { triage: { result: { refusal: "It is assigned." } } } });
  await open();
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "t" });
  await board("BLOG-1 running");
  await atWork();
  sessions.shift()();
  await board("BLOG-1 stopped");
});

test("a merged fix is at its last step, even when a correction was under way", () => {
  const { column, status } = summary({ key: "BLOG-1", stages: { triage: TRIAGED }, outcome: { state: "accepted" },
    review: { sent: {} }, publish: { url: "u", ended: "merged" }, after: {} },
  { phase: { text: "Discussion" }, offer: undefined });
  assert.deepEqual([column, status], ["after", "running"]);
});

test("an issue whose stage waits for the operator does not keep the others from working", async () => {
  await open({ budgetUsd: 0 });
  await post("start", { key: "BLOG-1" });
  await board("BLOG-1 waiting");
  await post("start", { key: "BLOG-2" });
  const { question } = await first("state", (state) => state.question, "BLOG-2");
  assert.match(question.title, /BLOG-2: the run reached its cap/);
  await post("answer", { run: "BLOG-2", id: question.id, choice: "q" });
  await first("board", ({ runs }) => runs.map(({ status }) => status).sort().join() === "later,waiting");
});

const MERGED = { publish: { url: "https://github.com/x/y/pull/1", ended: "merged", commits: ["c"] }, seen: true,
  endedAt: new Date().toISOString(),
  stages: { reproduce: { result: { answer: { tests: [] } } }, fix: { result: { answer: { functionalTests: [] } } } },
  after: { merge: { at: new Date().toISOString(), base: "master", commit: "m1" }, branches: [], done: "now" } };
const REMARK = { id: "comment-9", author: "ann", body: "Why?", outsider: "ann" };

test("a finished run comes back when someone writes about its fix, until it is released", async () => {
  keep("BLOG-1", MERGED);
  await open({ remarks: [REMARK] });
  const { question } = await first("state", (state) => state.question, "BLOG-1");
  assert.match(question.title, /someone wrote about the merged fix/);
  assert.deepEqual([saved("BLOG-1").after.done, saved("BLOG-1").seen], [undefined, undefined]);
  await pages.close();
  keep("BLOG-1", MERGED);
  await open({ remarks: [REMARK], released: ["2.0"] });
  await board("BLOG-1 done");
  while (saved("BLOG-1").after.released !== "2.0") await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(saved("BLOG-1").after.done, "now");
});

test("the operator can ask Claude about a fix once its run is finished", async () => {
  keep("BLOG-1", MERGED);
  await open();
  const { offer } = await first("state", (state) => state.offer, "BLOG-1");
  await post("answer", { run: "BLOG-1", id: offer.id, choice: "t" });
  const { question } = await first("state", (state) => state.question, "BLOG-1");
  assert.match(question.title, /what do you want to ask/);
});

test("a run open in another window is shown, and left alone", async () => {
  keep("BLOG-1", { stages: { triage: TRIAGED } });
  writeFileSync(join(root, "runs", "BLOG-1.lock"), String(process.ppid));
  await open();
  await board("BLOG-1 stopped");
  const { ended, offer } = await first("state", (state) => state.offer, "BLOG-1");
  assert.match(ended.text, /another window/);
  await post("leave", { run: "BLOG-1", drop: true });
  await first("state", (state) => state.offer && state.offer.id !== offer.id, "BLOG-1");
  assert.equal(existsSync(folder("BLOG-1")), true);
});

const INTAKE = { everyMinutes: 60, most: 2, types: ["Bug"] };

test("new issues get a Triage by themselves, as many as the operator can wait to read", async () => {
  keep("BLOG-1.2026-12-23T18-04-44-003Z", {});
  const searches = [];
  await open({ intake: INTAKE, issues: ["BLOG-1", "BLOG-2", "BLOG-3", "BLOG-4"], searches });
  // Either one can come first.
  await first("board", ({ runs }) => runs.map(({ status }) => status).sort().join() === "queued,running");
  assert.equal(searches[0].since, JSON.parse(readFileSync(join(root, "intake.json"), "utf8")).since);
  assert.equal(saved("BLOG-2").proposed, "new");
  assert.equal(await (await post("propose", {})).text(), "Decide first on BLOG-2, BLOG-3.");
  await atWork();
  sessions.shift()();
  await atWork();
  sessions.shift()();
});

test("an issue is suggested even when as many as allowed are under way", async () => {
  const stopped = { respond: { stopped: true }, publish: { url: "https://github.com/x/y/pull/1", commits: ["c"] } };
  for (const key of ["BLOG-1", "BLOG-2", "BLOG-3"]) keep(key, stopped);
  await open({ intake: INTAKE, issues: ["BLOG-1", "BLOG-4"] });
  await board("BLOG-1 stopped, BLOG-2 stopped, BLOG-3 stopped, BLOG-4 running");
  await atWork();
  assert.equal(saved("BLOG-4").proposed, "new");
  sessions.shift()();
});

test("the operator can have easy issues fixed: they go on without a question, and another replaces one that waits",
  async () => {
    // Triage finished before the factory stopped: its answer is there.
    const decide = { ...TRIAGED.result.answer, work: "bug", tier: { level: "high", why: "W" } };
    keep("BLOG-1", { proposed: "easy", stages: { triage: { result: { answer: decide } } } });
    writeFileSync(join(root, "easy.json"), JSON.stringify({ count: 1, keys: ["BLOG-1", "BLOG-2", "BLOG-3"] }));
    await open({ intake: INTAKE, easy: { most: 3 }, easiest: ["BLOG-5"] });
    await first("board", ({ runs }) => runs.find(({ key }) => key === "BLOG-2")?.proposed);
    assert.equal(saved("BLOG-2").proposed, "easy");
    await first("board", ({ fixesEasy }) => fixesEasy);
    const ask = async (body) => (await post("easy", body)).text();
    assert.match(await ask({ projects: "", count: 1 }), /keys of the projects/);
    assert.match(await ask({ projects: "BLOG", count: 4 }), /1 to 3 fixes/);
    assert.match(await ask({ projects: "OTHER", count: 1 }), /No repository names the project/);
    assert.match(await ask({ projects: "blog", count: "1" }), /^1 issues look easy/);
    await first("board", ({ runs }) => runs.find(({ key }) => key === "BLOG-5")?.proposed);
    assert.equal(saved("BLOG-5").proposed, "easy");
    await atWork();
    sessions.shift()();
    await atWork();
    sessions.shift()();
  });

/** Keeps what the operator works on with Claude about `id`, which Claude answered. */
function keepWork(id, more) {
  const at = join(root, "waiting", "work", `on-${id.replace(":", "-")}`);
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "work.json"), JSON.stringify({ id, title: "Digest", at: "2026-12-30T10:00:00Z", costUsd: 1,
    steps: [{ id, kind: "topic", label: "a", url: "https://x/7" }],
    rounds: [{ said: "Who agrees?", answer: { reply: "Ann", texts: [], next: [] } }], ...more }));
}

const SENT = [{ said: "Reply", answer: { reply: "Done", next: [], texts: [{ number: 1, posted: true }] } }];
function keepSpec({ issues = [], ...more } = {}) {
  const at = join(root, "specs", "2026-12-30T10-00-00Z");
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "spec.json"), JSON.stringify({ started: "2026-12-30T10:00:00Z", idea: "An idea",
    rounds: [{ answer: { questions: [], issues } }], ...more }));
}
for (const [name, looks, prepare] of [
  ["an issue waits", false, () => keep("BLOG-1", { stages: { triage: TRIAGED } })],
  ["an answer of Claude is to read", false, () => keepWork("forum:7")],
  ["a private one is, which has no card", true, () => keepWork("forum:7", { private: true })],
  ["an answer was sent", true, () => keepWork("forum:7", { rounds: SENT })],
  ["a spec is to read", false, () => keepSpec()],
  ["a spec waits for the forum", true, () => keepSpec({ forum: { until: "2099-01-30T10:00:00Z", answers: [] } })],
  ["the issues of a spec are all created", true, () => keepSpec({ issues: [{ key: "BLOG-9" }] })],
  ["what was answered waits again", false, () => {
    keepWork("forum:7", { rounds: SENT });
    writeFileSync(join(root, "waiting", "waiting.json"), JSON.stringify({ at: "2099-01-30T10:00:00Z",
      ranked: { collectedAt: "2099-01-30T10:00:00Z",
        units: [{ title: "Digest", steps: [{ id: "forum:7", what: "Ann asks" }] }] } }));
  }],
]) {
  test(`new issues are ${looks ? "" : "not "}looked for when ${name}`, async () => {
    prepare();
    const searches = [];
    await open({ intake: INTAKE, searches, limits: { waiting: {}, work: {}, spec: {} } });
    // One by hand comes after the one at the start, and is always done.
    let said;
    do said = await (await post("propose", {})).text(); while (/looking already/.test(said));
    assert.deepEqual(searches.map(({ since }) => Boolean(since)), looks ? [true, false] : [false]);
    await first("board", ({ runs }) => runs.every(({ status }) => status === "waiting"));
  });
}

test("the operator can have some of the backlog looked at", async () => {
  keep("BLOG-1", { proposed: "new", stages: { triage: TRIAGED } });
  const searches = [];
  await open({ intake: INTAKE, searches });
  await board("BLOG-1 waiting");
  await first("board", (data) => data.proposes && data.runs[0].proposed);
  assert.match(await (await post("propose", {})).text(), /There is no other open issue/);
  assert.deepEqual(searches.map(({ since }) => Boolean(since)), [false]);
});

test("an issue that the factory suggests counts once it is accepted", async () => {
  const stopped = { respond: { stopped: true }, publish: { url: "https://github.com/x/y/pull/1", commits: ["c"] } };
  for (const key of ["BLOG-1", "BLOG-2"]) keep(key, stopped);
  keep("BLOG-3", { proposed: "new", stages: { triage: TRIAGED } });
  writeFileSync(join(root, "runs", "BLOG-3", "issue.json"), "{}");
  keep("BLOG-4", { proposed: "new", stages: { triage: TRIAGED } });
  await open();
  const answer = async (key, passes, choice) => {
    const { question } = await first("state", (state) => state.question && passes(state.question), key);
    await post("answer", { run: key, id: question.id, choice });
  };
  await answer("BLOG-3", ({ title }) => /may the factory take/.test(title), "a");
  await first("state", ({ outcome }) => outcome?.state === "accepted", "BLOG-3");
  await answer("BLOG-4", ({ title }) => /may the factory take/.test(title), "a");
  // The page shows the notes, and not the title.
  await first("state", ({ notes }) => notes.some(({ text }) => /3 issues are under way/.test(text)), "BLOG-4");
  await answer("BLOG-4", ({ title }) => /accept it all the same/.test(title), "q");
  await first("board", ({ runs }) => runs.find(({ key }) => key === "BLOG-4").status === "later");
  assert.equal(saved("BLOG-4").outcome, undefined);
});

test("the board says why Claude does not answer on this machine, until it does", async () => {
  const told = [];
  let answer = { is_error: true, result: "Claude Code can't use your Claude subscription" };
  const login = createLogin(async (program, [first]) => ({ code: 0,
    stdout: Buffer.from(first === "auth" ? '{ "loggedIn": true }' : JSON.stringify(answer)) }));
  await open({ login, told });
  assert.equal((await first("board")).loginProblem, undefined);
  login.heard({ status: "failed", isError: true, detail: "Not logged in · Please run /login" });
  await first("board", ({ loginProblem }) => /^Not logged in/.test(loginProblem));
  assert.deepEqual(told, ["Claude does not answer on this machine: see the board"]);
  assert.equal(await (await post("login", {})).text(), answer.result);
  await first("board", ({ loginProblem }) => loginProblem === answer.result);
  assert.equal(told.length, 1);
  // It says nothing of the login.
  answer = { is_error: true, result: "API Error: 529 Overloaded" };
  assert.equal(await (await post("login", {})).text(), answer.result);
  assert.match(login.problem(), /subscription/);
  answer = { result: "ok" };
  await post("login", {});
  assert.equal(login.problem(), undefined);
});

test("every page says how to sign in again when the sandboxes are signed out", async () => {
  const told = [];
  const boxLogin = createLogin();
  keep("BLOG-1", { stages: {}, halted: true });
  await open({ boxLogin, told });
  assert.deepEqual(await first("boxLogin"), {});
  const onPages = [first("boxLogin", ({ problem }) => problem), first("boxLogin", ({ problem }) => problem, "BLOG-1")];
  boxLogin.heard({ status: "failed", isError: true, detail: "Failed to authenticate: OAuth session expired" });
  for (const { problem } of await Promise.all(onPages)) assert.match(problem, /^Failed to authenticate/);
  assert.deepEqual(told, ["Claude is signed out in the sandboxes, and the work waits for you: see the board"]);
  boxLogin.heard({ status: "done" });
  assert.deepEqual(await first("boxLogin"), {});
});

test("the board follows the pull requests of the conversations, and has Claude read one that changed", async () => {
  const id = "gh:x/y#1";
  const folder = join(root, "waiting", "work", "on-gh-x-y-1");
  mkdirSync(folder, { recursive: true });
  const at = new Date(1000).toISOString();
  writeFileSync(join(folder, "entries.json"), JSON.stringify([{ id, head: "a1" }]));
  const pull = { state: "open", title: "Retry", head: "b1", author: "bob", said: [], checks: "green" };
  const known = { id, title: "Retry", at, costUsd: 0, steps: [{ id, kind: "pr" }], rounds: [{ said: "Review", at,
    answer: { texts: [{ on: id, text: "Why?", posted: "u" }], next: [] } }],
  watch: { at, pull, news: { key: "b1", since: 0 } } };
  writeFileSync(join(folder, "work.json"), JSON.stringify(known));
  const asked = [];
  const watch = { everyMinutes: 15, remindDays: 14, rounds: 10 };
  await open({ limits: { waiting: {}, work: { watch } }, more: { now: () => 20 * 60_000,
    readPulls: async (ids) => {
      asked.push(ids);
      return { [id]: pull };
    },
    readEntry: async () => {
      throw new Error("No network");
    } } });
  let found;
  while (found?.state !== "stopped") {
    ({ works: [found] } = await (await fetch(`${pages.url}waiting`)).json());
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(asked[0], [id]);
  const { work, watch: there } = await (await fetch(`${pages.url}work?of=${encodeURIComponent(id)}`)).json();
  assert.deepEqual([work.rounds[1].by, work.rounds[1].said, there.author], ["factory", "new commits", "bob"]);
});

test("what the operator asks about what waits is told apart: at work, in the queue, stopped", async () => {
  const ids = ["gh:x/y#1", "gh:x/y#2", "gh:x/y#3"];
  mkdirSync(join(root, "waiting"));
  writeFileSync(join(root, "waiting", "waiting.json"), JSON.stringify({ at: new Date().toISOString(), ranked: {
    units: ids.map((id) => ({ title: id, steps: [{ id }] })) } }));
  const reads = [];
  let endSpec;
  await open({ limits: { waiting: {}, work: {}, spec: {} }, more: { now: () => 1000,
    listRepositories: async () => [], findTarget: async (repository) => ({ repository }),
    checkout: () => new Promise((resolve, reject) => {
      endSpec = reject;
    }),
    readEntry: () => new Promise((resolve, reject) => reads.push(reject)) } });
  await post("spec-start", { where: "x/application-blog", idea: "An idea" });
  for (const id of ids) await post("work-say", { id, words: "Review it" });
  const states = async () => {
    const { works } = await (await fetch(`${pages.url}waiting`)).json();
    return ids.map((id) => {
      const { state, since, ahead } = works.find((one) => one.id === id);
      return [state, since, ahead];
    });
  };
  // A spec has its place in the same line.
  while (!endSpec) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await states(), [["queued", undefined, 1], ["queued", undefined, 2], ["queued", undefined, 3]]);
  endSpec(new Error("No network"));
  while (reads.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await states(), [["working", 1000, undefined], ["queued", undefined, 1], ["queued", undefined, 2]]);
  reads.shift()(new Error("No network"));
  while (reads.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await states(), [["stopped", undefined, undefined], ["working", 1000, undefined],
    ["queued", undefined, 1]]);
});

test("a page left open is told when Claude ends its work on an idea", async () => {
  let end;
  await open({ limits: { waiting: {}, spec: {} }, more: { now: () => 1000, listRepositories: async () => [],
    findTarget: async (repository) => ({ repository }), checkout: () => new Promise((resolve, reject) => {
      end = reject;
    }) } });
  await post("spec-start", { where: "x/application-blog", idea: "An idea" });
  while (!end) await new Promise((resolve) => setTimeout(resolve, 10));
  const { news } = await first("board");
  const told = first("board", (board) => board.news > news);
  end(new Error("No network"));
  assert.ok(await told);
  const { specs: [{ thinking }] } = await (await fetch(`${pages.url}specs`)).json();
  assert.equal(thinking, false);
});

test("a topic that becomes an idea has one card, and what is private never does", async () => {
  const at = "2026-12-30T10:00:00Z";
  await open({ limits: { waiting: {}, work: {}, spec: {} }, more: { now: () => Date.parse(at),
    partsOf, checkout: () => new Promise(() => {}), listRepositories: async () => [] } });
  keepWork("forum:7");
  keepWork("forum:8", { private: true });
  const read = async () => (await fetch(`${pages.url}waiting`)).json();
  for (const [id, problem] of [["forum:8", /It is private/], ["gh:x/y#1", /Only a topic/]]) {
    assert.equal(await (await post("spec-start", { about: id })).text(), "");
    const refused = await (await fetch(`${pages.url}specs`)).json();
    assert.match(refused.problem, problem);
    assert.deepEqual(refused.specs, []);
  }
  assert.notEqual(await (await post("spec-start", { about: "forum:7", idea: "" })).text(), "");
  const { specs: [{ idea, about }], works } = await read();
  assert.equal(idea, 'Turn into issues what was agreed in "Digest".');
  assert.deepEqual(about, { id: "forum:7", title: "Digest", url: "https://x/7",
    said: [{ operator: "Who agrees?", claude: "Ann" }] });
  assert.deepEqual(works.map(({ id }) => id), ["forum:8"]);
});

test("a restart waits for the step at work, and what was in the queue goes on after it", async (t) => {
  t.after(() => holdTurns(false));
  const id = "gh:x/y#1";
  mkdirSync(join(root, "waiting"));
  writeFileSync(join(root, "waiting", "waiting.json"), JSON.stringify({ at: new Date().toISOString(), ranked: {
    units: [{ title: id, steps: [{ id }] }] } }));
  let restarts = 0;
  const reads = [];
  let endSpec;
  const options = { limits: { waiting: {}, work: {}, spec: {} }, restart: () => {
    restarts += 1;
  }, more: { countNewer: async () => 3, listRepositories: async () => [], findTarget: async (name) => ({ name }),
    readEntry: () => new Promise((resolve, reject) => reads.push(reject)),
    checkout: (repository, folder) => folder.includes("runs") ? "url" : new Promise((resolve, reject) => {
      endSpec = reject;
    }) } };
  await open(options);
  await post("start", { key: "BLOG-1" });
  await atWork();
  await post("start", { key: "BLOG-2" });
  await first("board", ({ restart }) => restart.newer === 3 && !restart.waits);
  await post("spec-start", { where: "x/application-blog", idea: "An idea" });
  await post("work-say", { id, words: "Review it" });
  while (!endSpec) await new Promise((resolve) => setTimeout(resolve, 10));

  await post("restart", {});
  await first("board", ({ restart }) => restart.waits?.join() === "BLOG-1,a spec that Claude writes");
  assert.match(await (await post("start", { key: "BLOG-3" })).text(), /about to restart/);
  await post("restart", { cancel: true });
  await first("board", ({ restart }) => !restart.waits);
  await post("restart", {});
  sessions.shift()();
  await first("board", ({ restart }) => restart.waits?.join() === "a spec that Claude writes");
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.deepEqual([restarts, sessions.length], [0, 0]);
  // This process does not end here: nothing of this board may go on beside the next one.
  await post("leave", { run: "BLOG-2" });
  endSpec(new Error("No network"));
  while (restarts === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(reads.length, 0);

  holdTurns(false);
  await open(options);
  while (reads.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(existsSync(join(root, "later.json")), false);
  assert.equal((await first("board")).restart.waits, undefined);
  await atWork();
  sessions.shift()();
  reads.shift()(new Error("No network"));
});

test("a fix that waits for its operator shows on the board how much there is to read", () => {
  const fix = { result: { answer: { effect: "Users see why. In XWiki 18.10, too." } } };
  const view = { title: "Comments", before: "before-a.png", after: "after-a.png" };
  const stages = { triage: { result: { answer: { expected: ["A", "B"] } } }, fix, review: { result: {} },
    reproduce: { result: { answer: { outcome: "done" } } },
    show: { result: { of: "f", answer: { outcome: "done", views: [view, view] } } } };
  const data = { key: "BLOG-1", lines: 12, look: ["Why"], stages, outcome: { state: "accepted" },
    reviewer: { expected: [{ holds: true, how: "read" }, { holds: false, how: "notChecked" }] } };
  const phase = { text: "" };
  assert.deepEqual(summary(data, { phase, question: { title: "BLOG-1: review the fix", view: "decision" } }).glance,
    { marks: ["right", "unknown"], lines: 12, points: 1 });
  assert.equal(summary(data, { phase }).glance, undefined);
  // What is asked is not about the fix: the card says what it is.
  for (const question of [{ title: "BLOG-1: allow access to a.org?" }, { title: "Post it?", view: "decision",
    fields: [] }]) {
    const { glance, text } = summary(data, { phase, question });
    assert.deepEqual([glance, text], [undefined, question.title.replace("BLOG-1: ", "")]);
  }
});

test("a fix that the forum holds is not among what waits for its operator, unless something there is for them", () => {
  const data = { key: "BLOG-1", outcome: { state: "accepted" },
    stages: { triage: { result: { answer: { expected: ["A"] } } },
      reproduce: { result: { answer: { outcome: "done" } } }, review: { result: {} },
      fix: { result: { answer: { effect: "Users see why." } } },
      show: { result: { of: "f", answer: { outcome: "done", views: [] } } } },
    forum: holdFor({ id: 12, url: "u", number: 3, until: "2999-01-05" }, 0) };
  const question = { title: "BLOG-1: review the fix", view: "decision", main: "a" };
  const place = (more, asked) => {
    const { status, needed, glance } = summary({ ...data, ...more }, { phase: { text: "" },
      question: { ...question, ...asked } });
    assert.equal(Boolean(glance), needed);
    return status;
  };
  assert.equal(place(), "forum");
  assert.match(summary(data, { phase: { text: "" }, question }).text,
    /^not to merge before .*2999\. You can already review it$/);
  // The day came, or someone answered.
  assert.equal(place({ forum: { ...data.forum, waits: { ...data.forum.waits, until: "2020-01-05T00:00:00Z" } } }),
    "waiting");
  assert.equal(place({ forum: { ...data.forum, answers: [{ number: 4, by: "ann" }] } }), "waiting");
  // Claude prepared a message, or answered what they asked.
  assert.equal(place({}, { main: "p" }), "waiting");
  assert.equal(place({ review: { round: 1 }, talk: { said: [{ by: "claude", text: "Yes", round: 1 }] } }), "waiting");
});

test("what takes the operator less time comes first: the fixes with nothing to decide, then the short ones", () => {
  const fix = (key, lines, points) => ({ key, glance: { lines, points } });
  const runs = [{ key: "question" }, fix("one point", 3, 1), fix("long", 65, 0), fix("older factory", undefined, 0),
    fix("short", 11, 0), { key: "later question" }];
  assert.deepEqual(runs.sort(byEffort).map(({ key }) => key),
    ["short", "long", "older factory", "one point", "question", "later question"]);
  assert.deepEqual([[1, 0], [30, 2], [undefined, 1]].map(([lines, points]) => effort({ lines, points })),
    ["1 line of code", "30 lines of code, 2 points to look at", "1 point to look at"]);
  assert.equal(effort({ lines: 0, points: 0 }), "No code, only tests or text");
});

test("what stopped in the middle of its work is told from what waits for a decision", () => {
  const data = { key: "BLOG-1", stages: { triage: { result: {} } }, outcome: { state: "accepted" } };
  const phase = { text: "" };
  const told = (more, given) => {
    const { halted, goOn, needed } = summary({ ...data, ...more }, { phase, ...given });
    return [halted, goOn, needed];
  };
  const question = { id: "q1", title: "BLOG-1: go on?", halted: "It reached its limit.",
    choices: { g: "go on", q: "x" } };
  assert.deepEqual(told({}, { question }), ["It reached its limit.", { id: "q1", text: "go on" }, true]);
  // The access to a site is not given without reading what asks for it.
  assert.deepEqual(told({}, { question: { ...question, choices: { o: "allow" } } }).slice(0, 2),
    ["It reached its limit.", undefined]);
  // Such an answer to a decision does something else.
  assert.deepEqual(told({}, { question: { ...question, halted: undefined } }), [undefined, undefined, true]);
  const ended = { text: "It stopped here." };
  assert.deepEqual(told({}, { ended }), ["Open it to see why.", undefined, true]);
  assert.deepEqual([told({}, { ended, put: true }), told({ respond: { stopped: true } }, { ended })],
    [[undefined, undefined, false], [undefined, undefined, false]]);
});

test("the board counts what was expected and is true", () => {
  assert.equal(ticks(["right", "right"]), "✓ 2 of 2 expected");
  assert.equal(ticks(["right", "unknown"]), "? 1 of 2 expected");
  assert.equal(ticks(["wrong", "unknown", "right"]), "✕ 1 of 3 expected");
});

test("the board has what others may see, and nothing else", () => {
  const data = { key: "BLOG-1", title: "T", costUsd: 2, operator: "Op", stages: { triage: { result: {} } },
    outcome: { state: "accepted" }, review: { comments: "private" } };
  const phase = { text: "Reproduce: Claude is working…", since: 5 };
  assert.deepEqual(summary(data, { phase }), { key: "BLOG-1", title: "T", costUsd: 2, operator: "Op", url: undefined,
    place: undefined, operatorMs: 0, answers: 0, proposed: false,
    column: "reproduce", status: "running", text: "Reproduce: Claude is working…", needed: false, since: 5,
    halted: undefined, goOn: undefined, held: undefined,
    reason: undefined, closed: undefined,
    unseen: false, endedAt: undefined });
  // The rounds of its pictures, in the runs of before under the name of what tells that the operator saw its end.
  const over = { ...data, outcome: { state: "refused" }, endedAt: "2026-12-25T10:00:00Z" };
  assert.deepEqual([{ pictured: { rounds: 0 } }, { seen: { rounds: 0 } }, { seen: true }].map((one) =>
    summary({ ...over, ...one }, { phase }).unseen), [true, true, false]);
  const outcome = { state: "refused", reason: "Already fixed by BLOG-2.", closed: "Solved By" };
  const stopped = (put) => summary(data, { phase, put, ended: { text: "It stopped here." } });
  assert.deepEqual([stopped(true), stopped(false)].map(({ status, text }) => [status, text]),
    [["later", "Open it to go on"], ["stopped", "Open it to see why"]]);
  // One that stopped needs its operator, but not one that they put off or no longer watch.
  const unwatched = summary({ ...data, respond: { stopped: true } }, { phase, ended: {} });
  const asked = summary(data, { phase, question: { title: "Q" } });
  assert.deepEqual([stopped(true), stopped(false), unwatched, asked].map(({ needed }) => needed),
    [false, true, false, true]);
  const refused = summary({ ...data, outcome }, { phase });
  assert.deepEqual([refused.status, refused.text, refused.reason, refused.closed],
    ["done", "not taken", "Already fixed by BLOG-2.", "Solved By"]);
  const published = { ...data, publish: { url: "u", fix: "1", sent: "1" }, review: { approved: {} },
    stages: { triage: { result: {} }, reproduce: { result: { answer: { outcome: "done" } } }, fix: { result: {} },
      review: { result: {} } } };
  assert.deepEqual([summary(published, { phase, offer: {} })].map(({ column, status }) => [column, status]),
    [["pull", "watching"]]);
  const ended = (how, after) => summary({ ...published, publish: { url: "u", fix: "1", sent: "1", ended: how }, after },
    { phase, offer: {} });
  assert.equal(ended("closed").status, "done");
  assert.deepEqual([ended("merged", {}).column, ended("merged", {}).status], ["after", "watching"]);
  assert.equal(ended("merged", { done: "now" }).status, "done");
});

test("an issue that ended is told until the operator has seen it, and its earlier runs are listed", async () => {
  // From a version that did not say when it ended.
  keep("BLOG-1", { outcome: { state: "refused", reason: "Old" } });
  keep("BLOG-2", { outcome: { state: "refused", reason: "New" }, endedAt: "2026-12-25T10:00:00Z",
    trouble: [{ stage: "triage", text: "No answer" }] });
  keep("BLOG-2.2026-12-24T10-00-00-000Z", { started: "2026-12-24T09:00:00Z" });
  await open();
  const unseen = ({ runs }) => runs.filter((one) => one.unseen).map(({ key }) => key).join();
  await first("board", (data) => unseen(data) === "BLOG-2");
  const url = (name) => new URL(name, pages.url);
  const past = await (await fetch(url("past?run=BLOG-2"))).json();
  assert.deepEqual([past.earlier.map(({ state }) => state), past.notes.map(({ text }) => text)],
    [["set aside"], ["No answer"]]);
  assert.equal((await fetch(url("past?run=BLOG-9"))).status, 404);
  const { issues } = await (await fetch(url("report"))).json();
  assert.deepEqual(issues.map(({ key }) => key).sort(), ["BLOG-1", "BLOG-2"]);
  assert.equal((await post("seen", { run: "BLOG-2" })).status, 204);
  await first("board", (data) => data.runs.length === 2 && unseen(data) === "");
  assert.equal(saved("BLOG-2").seen, true);
});

test("a reason to review is left out by the operator, and is back once a fix shows that it was needed", async () => {
  const why = "It changes something that the issue does not ask for.";
  const fix = (day, more) => ({ started: `2026-12-${day}T10:00:00Z`, look: [why], outcome: { state: "accepted" },
    publish: { url: "https://github.com/x/y/pull/1", ended: "merged" }, after: { done: "now",
      merge: { commit: "abc", base: "master", at: "2026-12-24T15:16:07Z" }, failures: [] }, ...more });
  for (let i = 10; i < 20; i += 1) keep(`BLOG-${i}`, fix(i, { review: { asked: i === 10 ? ["Shorter"] : [] } }));
  const told = [];
  await open({ told, easy: {}, more: { readFate: async () => ({ reopened: false, reverted: false }) } });
  const read = async () => (await (await fetch(new URL("report", pages.url))).json()).reviews
    .find(({ id }) => id === "beyond");
  assert.deepEqual((({ reviews, changed, inRow }) => [reviews, changed, inRow])(await read()), [10, ["BLOG-10"], 9]);
  assert.equal((await post("usual", { id: "beyond", out: true })).status, 400);
  keep("BLOG-20", fix(20));
  assert.equal((await post("usual", { id: "beyond", out: true })).status, 204);
  assert.ok((await read()).since);
  assert.deepEqual(told, []);
  keep("BLOG-21", fix(21, { started: "2099-01-01T10:00:00Z", look: [], reasons: [why], spared: [why],
    review: { asked: ["No"] } }));
  assert.equal((await read()).since, undefined);
  assert.match(told.join(), /asks for your full review again, because of BLOG-21/);
});

test("no other issue starts while as many as allowed are under way", async () => {
  const stopped = { respond: { stopped: true }, publish: { url: "https://github.com/x/y/pull/1", commits: ["c"] } };
  for (const key of ["BLOG-1", "BLOG-2", "BLOG-3"]) keep(key, stopped);
  keep("BLOG-4", { outcome: { state: "refused" } });
  keep("BLOG-5", { publish: { ended: "merged" }, after: { done: "now" } });
  await open();
  const refused = await post("start", { key: "BLOG-6" });
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /3 issues are under way \(BLOG-1, BLOG-2, BLOG-3\)/);
  assert.equal(existsSync(folder("BLOG-6")), false);
  await post("leave", { run: "BLOG-1", drop: true });
  await board("BLOG-2 stopped, BLOG-3 stopped, BLOG-4 done, BLOG-5 done");
  assert.equal((await post("start", { key: "BLOG-6" })).status, 204);
  await atWork();
  sessions.shift()();
  await first("board", (data) => statuses(data).includes("BLOG-6 stopped"));
});

test("the past runs are reviewed when enough of them ended, or when the operator asks", async () => {
  const limits = { model: "m", budgetUsd: 1, minutes: 1 };
  const refused = { outcome: { state: "refused" }, stages: { triage: { result: { answer: {} } } } };
  keep("BLOG-1", refused);
  keep("BLOG-2", { stages: { triage: { ...TRIAGED, result: { ...TRIAGED.result, fields: { changes: [] } } } } });
  const told = [];
  await open({ learn: { every: 2, most: 5, read: limits, check: limits }, told });
  const read = async () => (await fetch(new URL("learned", pages.url))).json();
  assert.deepEqual(await read(), { every: 2, waiting: ["BLOG-1"], auto: false, done: [], learning: false });
  // One ends, and the board then asks nothing more before it reviews both.
  const answer = async (choice) => {
    const { question } = await first("state", (state) => state.question, "BLOG-2");
    await post("answer", { run: "BLOG-2", id: question.id, ...choice });
  };
  await answer({ choice: "r" });
  await first("state", (state) => state.question?.title === "Why? ", "BLOG-2");
  await answer({ text: "Not now" });
  await atWork();
  assert.equal((await read()).learning, true);
  // One at a time.
  assert.equal((await post("learn", {})).status, 204);
  sessions.shift()();
  while ((await read()).learning) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(sessions.length, 0);
  const { waiting, done } = await read();
  assert.deepEqual([waiting, done.length], [["BLOG-1", "BLOG-2"], 1]);
  assert.match(done[0].stopped, /The session broke/);
  assert.match(told.at(-1), /review of the past issues stopped/);
  await post("learn", {});
  await atWork();
  sessions.shift()();
});

test("once a run ends, the factory reviews its own code when it is due, then corrects one finding", async () => {
  const limits = { model: "m", budgetUsd: 1, minutes: 1 };
  const started = "2026-12-25T10:00:00.000Z";
  const folder = join(root, "reviews", started.replace(/[:.]/g, "-"));
  mkdirSync(folder, { recursive: true });
  const finding = { number: 1, kind: "bug", issues: [], where: "program", check: { verdict: "confirmed" } };
  writeFileSync(join(folder, "review.json"), JSON.stringify({ started, ended: started, runs: [],
    findings: [finding, { ...finding, number: 2 }] }));
  keep("BLOG-1", { stages: { triage: { ...TRIAGED, result: { ...TRIAGED.result, fields: { changes: [] } } } } });
  const told = [];
  await open({ learn: { every: 9, own: { every: 1 }, read: limits, check: limits,
    correct: { ...limits, auto: true } }, told });
  const answer = async (passes, choice) => {
    const { question } = await first("state", (state) => state.question && passes(state.question), "BLOG-1");
    await post("answer", { run: "BLOG-1", id: question.id, ...choice });
  };
  await answer(() => true, { choice: "r" });
  await answer(({ title }) => title === "Why? ", { text: "Not now" });
  for (const end of [/review of its own code stopped/, /correction of the factory stopped/]) {
    await atWork();
    sessions.shift()();
    while (!end.test(told.at(-1))) await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  // The other finding waits for the next run that ends.
  assert.equal(sessions.length, 0);
});

test("a finding is corrected when the operator asks, one at a time, and the page says why one is not", async () => {
  const started = "2026-12-25T10:00:00.000Z";
  const folder = join(root, "reviews", started.replace(/[:.]/g, "-"));
  mkdirSync(folder, { recursive: true });
  const finding = { number: 1, issues: [], where: "program", check: { verdict: "confirmed" } };
  writeFileSync(join(folder, "review.json"), JSON.stringify({ started, ended: started, runs: [],
    findings: [finding, { ...finding, number: 2, where: "rules" },
      // Its button would always be refused: the code of that run is gone.
      { ...finding, number: 3, where: "rules", stage: "triage", issues: ["BLOG-9"] }] }));
  const told = [];
  const limits = { model: "m", budgetUsd: 1, minutes: 1 };
  await open({ learn: { read: limits, check: limits, correct: limits }, told });
  const read = async () => (await fetch(new URL("learned", pages.url))).json();
  const settled = async () => {
    while ((await read()).correcting) await new Promise((resolve) => { setTimeout(resolve, 10); });
    return read();
  };
  await post("correct", { started, number: 2 });
  assert.match((await settled()).refused, /cannot be corrected here/);
  assert.equal((await post("correct", { started, number: 1 })).status, 204);
  await atWork();
  const { done: [{ findings }], correcting, refused } = await read();
  assert.deepEqual([findings.map((one) => one.correctable), correcting, refused],
    [[true, false, false], { started, number: 1 }, undefined]);
  await post("correct", { started, number: 1 });
  await post("learn", {});
  sessions.shift()();
  const { done: [review] } = await settled();
  assert.match(review.findings[0].correction.stopped, /The session broke/);
  assert.equal(sessions.length, 0);
  assert.deepEqual(told, ["The correction of the factory stopped. See Past issues."]);
});

test("a correction whose pull request could not open is not said to be prepared only", async () => {
  const started = "2026-12-25T10:00:00.000Z";
  const folder = join(root, "reviews", started.replace(/[:.]/g, "-"));
  mkdirSync(join(folder, "correction-1"), { recursive: true });
  writeFileSync(join(folder, "correction-1", "correction.patch"), "patch");
  const ready = { folder: "correction-1", texts: { title: "T", commit: "C", body: "B" } };
  writeFileSync(join(folder, "review.json"), JSON.stringify({ started, ended: started, runs: [],
    findings: [{ number: 1, issues: [], where: "program", check: { verdict: "confirmed" }, correction: { ready } }] }));
  const told = [];
  const limits = { model: "m", budgetUsd: 1, minutes: 1 };
  await open({ learn: { read: limits, check: limits, correct: limits }, told,
    more: { makeCommit: async () => "c1", checkBase: async () => ({ problem: "It no longer merges" }) } });
  await post("correct", { started, number: 1 });
  while (told.length === 0) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.deepEqual(told, ["The pull request of a correction could not be opened. See Past issues."]);
});

test("without its limits in the configuration, no review of the past runs is offered", async () => {
  await open();
  assert.equal((await fetch(new URL("learned", pages.url))).status, 404);
  assert.equal((await post("learn", {})).status, 409);
});

test("the time that the operator spends on a run is counted, and never more than they can have", async () => {
  keep("BLOG-1", { stages: { triage: TRIAGED } });
  await open();
  const { question } = await first("state", (state) => state.question, "BLOG-1");
  assert.equal((await post("attention", { run: "BLOG-1", ms: 12_000 })).status, 204);
  for (const ms of [9e9, -5, "x"]) await post("attention", { run: "BLOG-1", ms });
  await post("answer", { run: "BLOG-1", id: question.id, choice: "q", attention: 3000 });
  const { runs } = await board("BLOG-1 later");
  assert.deepEqual([runs[0].operatorMs, runs[0].answers], [45_000, 1]);
  assert.equal(saved("BLOG-1").operatorMs, 45_000);
});
