import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { holdFor } from "../../factory/lib/forum-wait.mjs";
import { describeSession, live, mavenReader, watcher } from "../../factory/lib/live.mjs";
import { openPage, openPages, steps } from "../../factory/lib/page.mjs";
import { didOf } from "../../factory/lib/did.mjs";
import { mentions, shortly } from "../../factory/web/board.js";

let term;
let logged;
let told;
let streams;

beforeEach(async () => {
  logged = [];
  told = [];
  streams = [];
  term = await openPage("BLOG-1", { log: (text) => logged.push(text), tell: async (text) => told.push(text),
    show: async () => {} });
});
afterEach(async () => {
  for (const stream of streams) stream.abort();
  await term.close("Finished.");
});

/** What a browser gets from the page: `next(event, test)` resolves to the first message that passes. */
async function connect() {
  const stop = new AbortController();
  streams.push(stop);
  const { body } = await fetch(`${term.url}events`, { signal: stop.signal });
  const messages = [];
  const waiting = [];
  const check = () => {
    for (const one of [...waiting]) {
      const found = messages.find(({ event, data }) => event === one.event && one.test(data));
      if (!found) continue;
      waiting.splice(waiting.indexOf(one), 1);
      one.resolve(found.data);
    }
  };
  (async () => {
    let text = "";
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
      const parts = (text + chunk).split("\n\n");
      text = parts.pop();
      for (const part of parts) {
        const [, event, data] = /^event: (\w+)\ndata: (.*)$/.exec(part);
        messages.push({ event, data: JSON.parse(data) });
      }
      check();
    }
  })().catch(() => {});
  return (event, passes = () => true) => new Promise((resolve) => {
    waiting.push({ event, test: passes, resolve });
    check();
  });
}

const post = (answer, headers = { Origin: new URL(term.url).origin }) =>
  fetch(`${term.url}answer`, { method: "POST", headers, body: JSON.stringify(answer) });

test("each file that the page loads is served", async () => {
  const seen = new Set(["page.js"]);
  for (const name of seen) {
    const response = await fetch(term.url + name);
    assert.equal(response.status, 200, name);
    assert.match(response.headers.get("content-type"), /^text\/javascript/);
    for (const [, other] of (await response.text()).matchAll(/^import .* from "\.\/(.*)";$/gm)) seen.add(other);
  }
  assert.ok(seen.has("paths.mjs"));
});

test("a question waits in the page, and is answered once", async () => {
  const next = await connect();
  term.say("The full code: /tmp/x");
  const reply = term.ask("BLOG-1: review the fix", { a: "approve", s: "send back" }, { view: "decision", main: "a",
    why: "W", what: { a: "A" } });
  const { question, notes, steps: [first] } = await next("state", (state) => state.question);
  assert.deepEqual([question.why, question.what], ["W", { a: "A" }]);
  assert.deepEqual([question.choices, question.main, notes[0].text, first.state],
    [{ a: "approve", s: "send back" }, "a", "The full code: /tmp/x", "waiting"]);
  assert.deepEqual(told, ["BLOG-1: review the fix"]);
  assert.equal((await post({ id: question.id, choice: "toString" })).status, 409);
  assert.equal((await post({ id: "another", choice: "a" })).status, 409);
  assert.equal((await post({ id: question.id, choice: "s" })).status, 204);
  assert.equal(await reply, "s");
  assert.equal((await post({ id: question.id, choice: "a" })).status, 409);
});

test("the review of a fix that the forum holds is asked without a notification", async () => {
  const stages = Object.fromEntries(["triage", "review", "show"].map((id) => [id, { result: {} }]));
  const answer = { outcome: "done", views: [] };
  const data = { outcome: { state: "accepted" }, costUsd: 0, activeMs: 0,
    stages: { ...stages, reproduce: { result: { answer } }, fix: { result: { answer } },
      show: { result: { answer } } } };
  term.follow({ data, save: async () => {} });
  const ask = async (forum) => {
    data.forum = forum;
    const next = await connect();
    const reply = term.ask("BLOG-1: review the fix", { a: "approve" }, { view: "decision", main: "a" });
    const { question } = await next("state", (state) => state.question);
    await post({ id: question.id, choice: "a" });
    await reply;
    return told.splice(0).length;
  };
  assert.equal(await ask(holdFor({ id: 12, url: "u", number: 3, until: "2999-01-05" }, 0)), 0);
  assert.equal(await ask(undefined), 1);
});

test("an answer that comes with a message is refused without one", async () => {
  const next = await connect();
  let message;
  const reply = term.ask("BLOG-1: review the fix", { a: "approve", d: "discuss" }, { write: { choice: "d",
    take: (text) => {
      message = text;
    } } });
  const { question } = await next("state", (state) => state.question);
  assert.equal(question.write, "d");
  assert.equal((await post({ id: question.id, choice: "d", text: "  " })).status, 409);
  assert.equal((await post({ id: question.id, choice: "d", text: " Is it slow? " })).status, 204);
  assert.deepEqual([await reply, message], ["d", "Is it slow?"]);
});

test("the texts are applied as the operator left them, before the answer", async () => {
  const next = await connect();
  const seen = [];
  const reply = term.ask("Publish?", { p: "publish" },
    { texts: { commit: "One" }, apply: async (values) => seen.push(values) });
  const { question } = await next("state", (state) => state.question);
  await post({ id: question.id, choice: "p", values: { commit: "Two" } });
  assert.equal(await reply, "p");
  assert.deepEqual(seen, [{ commit: "Two" }]);
});

test("a text is asked, and can be left out when there is a way back", async () => {
  const next = await connect();
  const why = term.line("Why?");
  const first = (await next("state", (state) => state.question?.title === "Why?")).question;
  assert.equal((await post({ id: first.id, choice: "cancel" })).status, 409);
  await post({ id: first.id, text: " Because " });
  assert.equal(await why, "Because");
  const what = term.line("What?", { cancel: true });
  const second = (await next("state", (state) => state.question?.title === "What?")).question;
  await post({ id: second.id, choice: "cancel" });
  assert.equal(await what, undefined);
});

test("what the session and the build do is shown as it goes, and again to a page opened later", async () => {
  const next = await connect();
  term.step("BLOG-1  Title\nFix: running…");
  live.emit("activity", { kind: "does", text: "Reads A\u001b[2J.java" });
  assert.equal((await next("activity", ({ kind }) => kind === "does")).text, "Reads A\uFFFD[2J.java");
  assert.equal(logged.at(-1), "Fix: running…");
  const late = await connect();
  assert.deepEqual((await late("start")).map(({ text }) => text), ["Fix: running…", "Reads A\uFFFD[2J.java"]);
  assert.equal((await late("state")).phase.text, "Fix: running…");
});

test("the record is shown each time it is saved, and its patches only", async () => {
  const next = await connect();
  const record = { data: { title: "One", stages: {}, costUsd: 1, activeMs: 0 }, saved: 0,
    path: (name) => new URL(`../../factory/${name}`, import.meta.url), async save() { this.saved += 1; } };
  term.follow(record);
  record.data.title = "Two";
  await record.save();
  assert.equal((await next("state", ({ title }) => title === "Two")).costUsd, 1);
  assert.equal(record.saved, 1);
  assert.equal((await fetch(`${term.url}fix.patch`)).status, 200);
  for (const name of ["config.json", "run.json", "..%2Fconfig.json", "constructor"]) {
    assert.equal((await fetch(term.url + name)).status, 404, name);
  }
});

test("only the pictures of the fix as it is now are served", async () => {
  const folder = mkdtempSync(join(tmpdir(), "factory-page-"));
  try {
    mkdirSync(join(folder, "shots"));
    for (const name of ["before.png", "after.png", "older.png"]) writeFileSync(join(folder, "shots", name), name);
    const view = { title: "Home", before: "before.png", after: "after.png" };
    const answer = { outcome: "done", views: [view], wrong: [] };
    const record = { data: { stages: { show: { result: { answer } } } },
      path: (name) => join(folder, name), save: async () => {} };
    assert.equal((await fetch(`${term.url}before.png`)).status, 404);
    term.follow(record);
    const response = await fetch(`${term.url}before.png?of=1`);
    assert.deepEqual([response.status, response.headers.get("content-type"), await response.text()],
      [200, "image/png", "before.png"]);
    for (const name of ["older.png", "none.png", "..%2Fbefore.png"]) {
      assert.equal((await fetch(term.url + name)).status, 404, name);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("what a session shows in a discussion is served apart from the page", async () => {
  const folder = mkdtempSync(join(tmpdir(), "factory-page-"));
  try {
    mkdirSync(join(folder, "made-triage-1"));
    writeFileSync(join(folder, "made-triage-1", "a.html"), "<p>Hello</p>");
    const triageTalk = { said: [{ by: "operator" }, { by: "claude", files: ["a.html"] }] };
    term.follow({ data: { stages: {}, triageTalk }, path: (...names) => join(folder, ...names), save: async () => {} });
    const get = (asked) => fetch(`${term.url}made?${new URLSearchParams(asked)}`);
    const response = await get({ of: "triage", at: 1, name: "a.html" });
    assert.deepEqual([response.status, await response.text(), response.headers.get("x-content-type-options")],
      [200, "<p>Hello</p>", "nosniff"]);
    assert.match(response.headers.get("content-security-policy"), /^sandbox;/);
    assert.equal((await get({ of: "triage", at: 0, name: "a.html" })).status, 404);
    assert.equal((await get({})).status, 404);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("only the page itself can read or answer", async () => {
  const { origin, port, pathname } = new URL(term.url);
  assert.equal((await fetch(origin)).status, 404);
  assert.equal((await fetch(`${origin}/guess/events`)).status, 404);
  for (const headers of [{}, { Origin: "http://evil.example" }, { Origin: `http://localhost:${port}` }]) {
    assert.equal((await post({}, headers)).status, 403);
  }
  // A site whose name was made to lead to this machine.
  const status = await new Promise((resolve) => {
    request({ host: "127.0.0.1", port, path: pathname, headers: { Host: `evil.example:${port}` } },
      (response) => resolve(response.resume().statusCode)).end();
  });
  assert.equal(status, 404);
  const { headers } = await fetch(term.url);
  assert.match(headers.get("content-security-policy"), /default-src 'none'; script-src 'self'/);
});

test("the last state says how the run ended", async () => {
  const next = await connect();
  await term.close("It stopped.");
  const { ended, steps: [first] } = await next("state", (state) => state.ended);
  assert.deepEqual([ended.text, first.state], ["It stopped.", "ended"]);
});

test("the steps follow the record", () => {
  const at = (data, doing = "running", asked = undefined) =>
    steps({ stages: {}, ...data }, doing, asked).map(({ state }) => state).join(" ");
  const accepted = { state: "accepted" };
  const proven = { triage: { result: {} }, reproduce: { result: { answer: { outcome: "done" } } } };
  const fixed = { ...proven, fix: { result: {} }, review: { result: {} } };
  assert.equal(at({}), "running todo todo todo todo todo todo todo");
  assert.equal(at({ stages: { triage: { result: {} } } }, "waiting"), "waiting todo todo todo todo todo todo todo");
  assert.equal(at({ stages: { triage: { result: {} } }, outcome: { state: "refused" } }, "ended"),
    "refused todo todo todo todo todo todo todo");
  assert.equal(at({ stages: proven, outcome: accepted }), "done done running todo todo todo todo todo");
  assert.equal(at({ stages: fixed, outcome: accepted }, "waiting"), "done done done done waiting todo todo todo");
  // The fields of an accepted issue are asked about, and can be discussed, on the page of the Triage.
  assert.equal(at({ stages: { triage: { result: {} } }, outcome: accepted }, "waiting", "triage"),
    "waiting todo todo todo todo todo todo todo");
  const high = { triage: { result: { answer: { tier: { level: "high", kinds: ["api"], why: "" } } } },
    reproduce: proven.reproduce };
  assert.equal(at({ stages: high, outcome: accepted }, "waiting"), "done done waiting todo todo todo todo todo todo");
  assert.equal(at({ stages: high, outcome: accepted, plan: { approved: {} } }),
    "done done done running todo todo todo todo todo");
  const published = { stages: fixed, outcome: accepted, review: { approved: {} } };
  assert.equal(at({ ...published, publish: { url: "u", fix: "1", sent: "1" } }),
    "done done done done done done running todo");
  assert.equal(at({ ...published, publish: { url: "u", fix: "2", sent: "1" } }),
    "done done done done done running todo todo");
  assert.equal(at({ ...published, publish: { url: "u", ended: "closed" } }), "done done done done done done done");
  const merged = { ...published, publish: { url: "u", fix: "1", sent: "1", ended: "merged" } };
  assert.equal(at({ ...merged, after: {} }), "done done done done done done done running");
  assert.equal(at({ ...merged, after: { done: "now" } }), "done done done done done done done done");
});

test("a session's log says what it reads, runs and writes", () => {
  const say = (...content) => describeSession(JSON.stringify({ type: "assistant", message: { content } }))
    .map(({ text }) => text);
  assert.deepEqual(say({ type: "text", text: "Now\nthe test" },
    { type: "tool_use", name: "Read", input: { file_path: "/a/b/C.java" } },
    { type: "tool_use", name: "Bash", input: { command: "mvn test\nls", description: "Run the tests" } },
    { type: "tool_use", name: "Bash", input: { command: "cd /a/b; git status\nls" } },
    { type: "tool_use", name: "Bash", input: { command: "cat x/A.java 2>/dev/null; grep y A.java b.xml" } },
    { type: "tool_use", name: "Bash", input: { command: "cat > A.java <<'E'\nE" } },
    { type: "tool_use", name: "Bash", input: { command: "cd ui && mvn test -Dtest='ATest#b' -B" } },
    { type: "tool_use", name: "StructuredOutput", input: {} }, { type: "tool_use", name: "toString" }),
  ["Now the test", "Reads C.java", "Run the tests", "Runs git status", "Looks at A.java, b.xml",
    "Changes or tries A.java", "Runs ATest#b with Maven", "Gives its answer", "toString"]);
  for (const line of ["", "{", "null", '{"type":"user"}', '{"type":"assistant"}']) {
    assert.deepEqual(describeSession(line), []);
  }
});

test("a build says its module and counts each test once, whatever the way its output is cut", () => {
  const output = Buffer.from(`[INFO] Building Blog - Catégories 9.15.18-SNAPSHOT        [2/3]
[INFO] Running Spoon...
[INFO] Running org.xwiki.contrib.blog.ATest
[INFO] Tests run: 20, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 1.491 s - in org.xwiki.contrib.blog.ATest
[ERROR] Tests run: 3, Failures: 1, Errors: 1, Skipped: 0, Time elapsed: 1 s <<< FAILURE! - in org.xwiki.BTest
[ERROR] Tests run: 23, Failures: 1, Errors: 1, Skipped: 0
[INFO] BUILD FAILURE
`);
  const seen = [];
  const keep = (activity) => seen.push(activity);
  live.on("activity", keep);
  const take = watcher(mavenReader());
  for (let i = 0; i < output.length; i += 7) take(output.subarray(i, i + 7));
  live.off("activity", keep);
  assert.deepEqual(seen.map(({ text }) => text), ["Builds Blog - Catégories 9.15.18-SNAPSHOT", "Runs ATest",
    "ATest: 20 tests, all pass", "BTest: 3 tests, 2 failed", "The build fails"]);
  assert.deepEqual(seen.at(-1).progress, { tests: 23, failures: 2, module: 2, modules: 3 });
});

test("a wait can be ended from the page, and ends by itself", async () => {
  const next = await connect();
  const waiting = term.pause(60_000, { q: "stop watching" });
  const { offer, steps: [first] } = await next("state", (state) => state.offer);
  assert.equal(first.state, "running");
  await post({ id: offer.id, choice: "q" });
  assert.equal(await waiting, "q");
  assert.equal(await term.pause(5, { q: "stop watching" }), undefined);
});

test("the issues that a text mentions are found, and not what only looks like one", () => {
  const keys = (text) => mentions(text).filter((part, i) => i % 2 === 1);
  assert.deepEqual(mentions("Already fixed by JIRA-117, released."), ["Already fixed by ", "JIRA-117", ", released."]);
  assert.deepEqual(keys("(XWIKI-12345) BLOG-1: see BLOG-2."), ["XWIKI-12345", "BLOG-1", "BLOG-2"]);
  assert.deepEqual(keys("UTF-8, SHA-256, CVE-2026-1, https://x.org/browse/JIRA-1, factory-BLOG-1, BLOG-1-fix"), []);
  assert.deepEqual(keys("LGPL-2.1, TLS-1.3, AES-256, ES-2015, JDK-17, XWIKI-1.0"), []);
});

test("the factory keeps its address after a restart, unless something else took it", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "factory-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const addressFile = join(folder, "address.json");
  const start = () => openPages({ addressFile, log() {}, tell: async () => {}, show: async () => {} });
  const first = await start();
  const second = await start();
  assert.notEqual(new URL(second.url).port, new URL(first.url).port);
  await first.close();
  await second.close();
  const third = await start();
  assert.equal(third.url, second.url);
  await third.close();
  assert.equal(statSync(addressFile).mode & 0o077, 0);
  writeFileSync(addressFile, "{");
  await (await start()).close();
});

test("a card says where its issue is in a few words", () => {
  const says = (status, text) => shortly({ status, text });
  assert.equal(says("running", "Verify: JavaScript tests are red, looking whether they are without the change too…"),
    "Claude works: verify");
  assert.equal(says("watching", "waiting for the review of ann, asked on 28 December 2026. Its checks pass."),
    "Waiting for the review of ann");
  assert.equal(says("watching", "waiting for the next build of master on ci.xwiki.org…"),
    "Waiting for the next build of master");
  assert.equal(says("forum", "nobody has answered yet"), "Waiting for the forum");
  assert.equal(says("forum", "not to merge before 5 January 2027. You can already review it"),
    "Not to merge before 5 January 2027");
  assert.equal(says("queued", "Reproduce: waiting for its turn, after another issue…"), "In the queue");
});

test("what was done is told from the record, the last first", () => {
  const texts = (data) => didOf({ stages: {}, ...data }).map(({ text }) => text);
  assert.deepEqual(texts({}), []);
  const stages = { triage: { result: { answer: { work: "bug" } } },
    reproduce: { result: { answer: { outcome: "done" } } }, fix: { result: { answer: {} } }, review: { result: {} } };
  assert.deepEqual(texts({ stages, outcome: { state: "accepted" }, review: { round: 2 },
    reviewer: { findings: [{ severity: "major" }, { severity: "existing" }] } }),
  ["Another session reviewed it, with 1 remark.", "The change is written and passes its checks, after 1 correction.",
    "The bug is reproduced by a test.", "You let the factory take it.",
    "Claude read the issue and the code that it is about."]);
  assert.deepEqual(texts({ stages: { show: { result: { answer: { outcome: "nothing" } } } },
    outcome: { state: "accepted", by: "factory" } }), ["The factory took it by itself."]);
  const url = "https://github.com/x/y/pull/1";
  const respond = { corrected: [{ kind: "check", title: "Quality is red" },
    { kind: "comment", title: "Their words" }] };
  const after = { merge: { base: "master" }, updated: ["Fix version: none → 2.0. The fix is there.", "Closed.",
    "BLOG-2: Fix version: 17.0, as BLOG-1.", "BLOG-2: Close the issue, as Solved By. It is the same bug."],
    followUps: [{ kind: "backport", branch: "stable-1.x", state: "sent", url }, { kind: "revert", state: "todo" }] };
  assert.deepEqual(texts({ publish: { url }, asked: { login: "ann" }, respond, after }),
    ["The issue is updated: Fix version, Closed, BLOG-2: Fix version, BLOG-2: Close the issue, as Solved By.",
      "The backport to stable-1.x: its pull request is open.",
      "Merged into master.", "Corrected on the pull request: what a comment asked.",
      "Corrected on the pull request: Quality is red.", "ann is asked to review it.",
      "The pull request was opened."]);
  assert.equal(didOf({ stages: {}, respond }, ["Quality is red"])[1].text,
    "Corrected here, not on the pull request yet: Quality is red.");
});
