// The pages as the operator has them, in a real browser: what they write stays, and what they decide on is right.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { openPages } from "../../factory/lib/page.mjs";
import { report } from "../../factory/lib/report.mjs";
import { openRecord } from "../../factory/lib/record.mjs";
import { choicesAt } from "../../factory/lib/stop.mjs";
import { CHROME, openChrome } from "./chrome.mjs";

const JAVA = "m/src/main/java/A.java";
/** A patch of a class that was there before, each hunk as its lines. */
const patchOf = (...hunks) => [`diff --git a/${JAVA} b/${JAVA}`, `--- a/${JAVA}`, `+++ b/${JAVA}`,
  ...hunks.flatMap((lines) => ["@@ -1,1 +1,2 @@", ...lines]), ""].join("\n");
const ANSWER = { effect: "E", change: "C", watchOut: [], background: "", picture: { kind: "none" } };
/** The record of a fix that waits for the operator. */
const reviewed = () => ({ title: "T", outcome: { state: "accepted" }, look: [], review: { round: 1, comments: "" },
  reviewer: { findings: [], places: [] }, stages: {
    triage: { result: { answer: { work: "bug", tier: { level: "low", kinds: [], why: "" },
      stillApplies: { answer: true }, failingCheck: { possible: true } } } },
    reproduce: { result: { answer: { outcome: "done", tests: [] } } },
    fix: { result: { answer: ANSWER, checked: { checks: ["ok"] } } }, review: { result: {} } } });
const CHOICES = { a: "approve", s: "send back" };
const REVIEW = { view: "decision", main: "a" };
const quiet = async () => {};

// In CI, a missing Chrome is a failure: nobody would see that the tests no longer run.
const missing = !CHROME && "there is no Chrome here; CHROME_PATH can name its program";
const skip = !process.env.CI && missing;
describe("the pages in a browser", { skip }, () => {
  let chrome;
  before(() => {
    if (missing) throw new Error(missing);
    chrome = openChrome();
  });
  after(() => chrome?.close());

  /** Opens the page `at` of a factory that has one run, whose record and `patch` are given; its own page by default. */
  async function open(t, { at = "BLOG-1", data, patch = "", ...options } = {}) {
    const root = mkdtempSync(join(chrome.folder, "run-"));
    const pages = await openPages({ start: quiet, log() {}, tell: quiet, show: quiet, ...options });
    let page;
    t.after(async () => {
      await page?.close();
      await pages.close();
    });
    const record = await openRecord("BLOG-1", root);
    Object.assign(record.data, reviewed(), data);
    const setPatch = (text) => writeFileSync(record.path("fix.patch"), text);
    setPatch(patch);
    const { term } = pages.open("BLOG-1");
    term.follow(record);
    page = await chrome.open(`${pages.url}#${at}`);
    const { run, until, type } = page;
    const there = (selector) => until((one) => Boolean(document.querySelector(one)), selector);
    return { ...page, pages, term, record, setPatch, there,
      /** What the page shows in each of these nodes. */
      texts: (selector) => run((all) => [...document.querySelectorAll(all)].map((one) => one.innerText.trim()),
        selector),
      /** Clicks as a mouse does: not on what is under something else. */
      click: (selector, name) => until((all, text) => {
        const node = [...document.querySelectorAll(all)].find((one) => one.textContent.includes(text));
        node?.scrollIntoView({ block: "center" });
        const { left, top, width, height } = node?.getBoundingClientRect() ?? {};
        if (!node?.contains(document.elementFromPoint(left + width / 2, top + height / 2))) return false;
        node.click();
        return true;
      }, selector, name),
      async unfold() {
        await there("main:not([hidden]) details");
        await run(() => document.querySelectorAll("details").forEach((one) => {
          one.open = true;
        }));
      },
      /** Writes over what is in a field. */
      async write(selector, words) {
        await until((one) => {
          const node = document.querySelector(one);
          node?.select();
          // While the page loads, neither is there.
          return Boolean(node) && document.activeElement === node;
        }, selector);
        await type(words);
      },
      valueOf: (selector) => run((one) => document.querySelector(one).value, selector),
      /** Waits until `act` had the page drawn again, or until the page did it by itself. */
      async redrawn(selector, act = () => {}) {
        await run((one) => {
          document.querySelector(one).dataset.old = "yes";
        }, selector);
        act();
        await until((one) => {
          const node = document.querySelector(one);
          return Boolean(node) && !node.dataset.old;
        }, selector);
      } };
  }

  test("an issue that waits for the forum says so, and does not wait for the operator", async (t) => {
    const { stages } = reviewed();
    const url = "https://forum.xwiki.org/t/a/7";
    const answer = { ...stages.triage.result.answer, agreement: { recommended: true, why: "W", link: url } };
    const forum = { id: "7", url, read: 0, answers: [],
      waits: { last: 0, from: new Date().toISOString(), until: new Date(Date.now() + 86_400_000).toISOString() } };
    const page = await open(t, { data: { outcome: undefined, forum, stages: { triage: { result: { answer } } } } });
    page.term.ask("BLOG-1: may the factory take this issue?", { a: "accept without waiting", r: "refuse" },
      { view: "triage", main: "", waits: "Waiting for the forum" });
    await page.there(`.awaited a[href="${url}"]`);
    assert.match((await page.texts(".awaited"))[0], /^Waiting for the forum\s+Nobody has answered yet\./);
    assert.deepEqual(await page.texts("#turn :is(h2, .lead), #answers .main"),
      ["Waiting for the forum", "Nothing for you to do."]);
    await page.run(() => {
      location.hash = "";
    });
    await page.there(".card.forum");
    assert.match((await page.texts(".card.forum"))[0], /Waiting for the forum$/);
    assert.deepEqual(await page.texts("#runs > h2"), ["No card waits for you"]);
  });

  test("a newer version of the factory is told, and what a restart waits for", async (t) => {
    let state = { newer: 1 };
    let start;
    let cancel;
    const started = new Promise((resolve) => {
      start = resolve;
    });
    const cancelled = new Promise((resolve) => {
      cancel = resolve;
    });
    const page = await open(t, { at: "", restart: { state: () => state, start: () => start(),
      cancel: () => cancel() } });
    const shown = () => page.texts("#newer > :not([hidden])");
    await page.there("#newer:not([hidden])");
    assert.deepEqual(await shown(), ["A newer version of the factory is available, with 1 change.",
      "Update it once the current steps end"]);
    await page.click("#newer button", "Update");
    await started;
    state = { newer: 1, waits: ["BLOG-1"] };
    page.pages.changed();
    await page.there("#restart[hidden]");
    assert.deepEqual(await shown(), ["The factory restarts by itself once this ends: BLOG-1. "
      + "Nothing new starts until then.", "Do not restart"]);
    await page.click("#newer button", "Do not");
    await cancelled;
    state = {};
    page.pages.changed();
    await page.there("#newer[hidden]");
  });

  test("a card says what it waits for, and the board how much is not started", async (t) => {
    const url = "https://github.com/a/b/pull/7";
    const pull = (n) => ({ title: `BLOG-${n}: Older`, cls: "ready", waitingOnYou: false, theirs: false, age: 3,
      steps: [{ id: `gh:a/b#${n}`, kind: "pr", label: `b ${n}`, url: url.replace("7", n), what: "merge", notes: [] },
        { id: `jira:BLOG-${n}`, kind: "issue", label: `BLOG-${n}`, url: `https://j/${n}`, what: "close",
          notes: [] }] });
    // The one that the board has is not told again.
    const page = await open(t, { at: "", data: { lines: 5, taken: { url: url.replace("7", 1) } }, waiting: {
      read: async () => ({ aside: [], waiting: { at: STARTED, ranked: { units: [pull(1), pull(7)] } } }) } });
    page.term.ask("BLOG-1: approve?", CHOICES, REVIEW);
    await page.there(".stages .card.waiting");
    assert.deepEqual(await page.texts("#runs > :is(h2, p)"),
      ["1 card waits for you", "Not started: quick to finish (1)"]);
    assert.match((await page.texts(".card.waiting"))[0], /^BLOG-1\s+T\s+Review the fix\s+5 lines of code/);
    assert.equal(await page.run(() => document.querySelector("#more").open), false);
    await page.click("#more summary", "Start something new");
    await page.write("#new", "BLOG-2");
  });

  test("what the operator writes to start something says where it leads, then goes there", async (t) => {
    const started = [];
    const asked = [];
    const { write, click, texts, there, until, run, unfold } = await open(t, { at: "",
      start: async (key, pull) => {
        started.push([key, pull]);
        return pull && "Its title has no issue.";
      },
      specs: { start: async ({ idea }) => {
        asked.push(idea);
        return STARTED;
      }, read: async () => ({ tokens: {}, specs: [{ ...spec, idea: asked[0] }, { ...spec, started: "x" }] }) },
      works: { list: async () => [], read: async (id) => ({ id, entry: { title: "Of the forum", steps: [] } }) } });
    await there("#new");
    await unfold();
    const says = () => texts("#understood");
    await write("#new", "https://github.com/a/b/pull/7");
    assert.match((await says())[0], /^A pull request/);
    await click("#start .main", "Start");
    await there("#problem a[href='#work/gh%3Aa%2Fb%237']");
    assert.deepEqual([started, await texts("#problem")],
      [[["", "gh:a/b#7"]], ["Its title has no issue. Work on it with Claude"]]);
    await write("#new", "Preview a page as another user");
    await click("#start .main", "Start");
    // Only this one, and nothing of the others.
    await until(() => /Claude works/.test(document.querySelector("#spec:not([hidden]) h2")?.innerText));
    assert.equal((await texts("#title"))[0], "Preview a page as another user");
    assert.deepEqual(asked, ["Preview a page as another user"]);
    await run(() => {
      location.hash = "";
    });
    await there("#board:not([hidden]) #new");
    await write("#new", "https://forum.xwiki.org/t/a/12");
    await click("#start .main", "Start");
    await until(() => /Of the forum/.test(document.querySelector("#title")?.innerText));
  });

  test("an issue that comes from an idea shows first what was agreed before it existed", async (t) => {
    const about = { title: "Rights", url: "https://forum.xwiki.org/t/7" };
    const before = { idea: "Preview as a user", about, decided: [{ what: "Only for `admins`", why: "It shows all" }],
      outOfScope: ["Guests"], answers: ["- For whom?: Admins"], costUsd: 1.2 };
    const { click, texts, there } = await open(t, { data: { before } });
    await there("#steps button");
    assert.match((await texts("#steps button"))[0], /Before the issue/);
    await click("#steps button", "Before the issue");
    await there("#view summary");
    assert.match((await texts("#view")).join(),
      /Only for admins\s+It shows all[^]*Left out\s+Guests[^]*xwiki\.org\/t\/7[^]*\$1\.20 spent/);
  });

  test("a conversation with Claude is a card of the board, which opens it", async (t) => {
    const work = { id: "forum:3", title: "Icons", kind: "topic", label: "forum 3", url: "https://f/3", at: STARTED,
      state: "answered", post: 1, posted: 0 };
    const { there, texts, click, until } = await open(t, { at: "",
      works: { list: async () => [work, { ...work, id: "gh:a/b#1", secret: true }],
        read: async (id) => ({ id, entry: { title: "Icons", steps: [] } }) },
      waiting: { read: async () => ({ aside: [] }) } });
    await there(".stages .card.waiting");
    assert.deepEqual(await texts(".stages section:first-child :is(h3, .card)"),
      ["Before an issue (1)", "Forum topic\nforum 3\nIcons\n1 text to post"]);
    await click(".card.waiting .page", "Icons");
    await until(() => /Icons/.test(document.querySelector("#title")?.innerText));
  });

  test("a pull request is merged from its conversation, with the message that was read", async (t) => {
    const asked = [];
    const link = { label: "b#1", url: "https://x/1" };
    const watch = { state: "open", url: "https://x/1", author: "bob", at: STARTED, canMerge: true,
      commit: { title: "[Misc] Retry (#1)", body: "" } };
    const steps = [{ id: "gh:a/b#1", kind: "pr", what: "review", notes: [], ...link }];
    const work = { id: "gh:a/b#1", title: "[Misc] Retry", steps, costUsd: 1, rounds: [{ said: "Review it", at: STARTED,
      answer: { reply: "Good", texts: [], next: [] } }] };
    const works = { list: async () => asked.some(([name]) => name === "end") ? [] : [{ id: work.id, title: work.title,
      kind: "pr", ...link, at: STARTED, state: "answered", post: 0, posted: 1, settled: true, watch }],
    read: async (id) => ({ id, work, watch, settled: true }),
    merge: async (body) => {
      asked.push(["merge", body.title, body.body]);
      watch.state = "merged";
    },
    end: async () => asked.push(["end"]) };
    const { there, texts, click, run, until } = await open(t, { at: "work/gh%3Aa%2Fb%231", works,
      waiting: { read: async () => ({ aside: [] }) } });
    await there("#work button.main");
    await click("#work button.main", "Merge it…");
    await run(() => {
      document.getElementById("merge body").value = "* Why";
    });
    await click("#work main:not([hidden]) button.main", "Merge b#1");
    await until(() => /is merged/.test(document.querySelector("#work main:not([hidden])")?.innerText));
    assert.deepEqual(asked, [["merge", "[Misc] Retry (#1)", "* Why"]]);
    await run(() => {
      location.hash = "";
    });
    await there("#runs .ended button");
    assert.match((await texts("#runs .ended li")).join(), /^Merged b#1 Retry/);
    assert.deepEqual(await texts("#runs .card .key"), ["BLOG-1"]);
    await click("#runs .ended button", "Dismiss");
    await until(() => !document.querySelector("#runs .ended"));
  });

  test("on the board, what waits comes first in its column, and what is for later is folded", async (t) => {
    const { until, texts, run, click } = await open(t, { at: "" });
    await until(() => document.querySelector("#runs .stages"));
    await run(async () => {
      const { drawBoard } = await import("./board.js");
      const el = (tag, content, className) => {
        const node = Object.assign(document.createElement(tag), { className: className ?? "" });
        node.append(...[content ?? ""].flat().filter(Boolean));
        return node;
      };
      const root = document.body.appendChild(el("div"));
      root.id = "drawn";
      const one = (key, status, more) => ({ key, title: key, text: "go on?", status, column: "fix", since: 1,
        needed: status === "waiting", ...more });
      const fix = (lines) => ({ glance: { lines, points: 0, marks: [] } });
      window.draw = () => drawBoard(root, [one("A-1", "running"), one("A-2", "waiting", fix(40)), one("A-3", "later"),
        one("A-4", "waiting", fix(4)), one("A-5", "waiting", { halted: "Its time was over." })], el, { elsewhere: [] });
      window.draw();
    });
    assert.deepEqual(await texts("#drawn section > .card .key"), ["A-5", "A-4", "A-2", "A-1"]);
    assert.deepEqual(await texts("#drawn > :is(h2, p)"), ["3 cards wait for you", "Quickest: A-4"]);
    assert.deepEqual((await texts("#drawn section > .card .status")).slice(0, 2),
      ["Stopped: needs you", "Review the fix"]);
    await click("#drawn summary", "For later (1)");
    await run(() => window.draw());
    assert.deepEqual(await texts("#drawn details[open] .key"), ["A-3"]);
  });

  test("what waits everywhere leaves out a pull request that the factory saw merged", async (t) => {
    const url = "https://github.com/a/b/pull/7";
    const step = (n) => ({ id: `gh:a/b#${n}`, kind: "pr", label: `b ${n}`, url: url.replace("7", n), what: "merge",
      notes: [] });
    const unit = (...steps) => ({ title: `BLOG-${steps.at(-1).id.slice(-1)}: Older`, cls: "ready", waitingOnYou: false,
      theirs: false, age: 3, steps });
    const issue = { ...step(9), what: "close once its pull request is merged" };
    const { stages } = reviewed();
    const page = await open(t, { at: "waiting", waiting: { read: async () => ({ aside: [],
      waiting: { at: new Date().toISOString(), ranked: { units: [unit(step(7), issue), unit(step(7), step(8))] } } }) },
    data: { stages, review: { approved: { fix: "1" } }, publish: { url, fix: "1", sent: "1", ended: "merged" },
      after: { merge: {}, branches: [], followUps: [] } } });
    await page.there("#waiting .start");
    assert.deepEqual(await page.texts("#waiting .card h3"), ["BLOG-8: Older"]);
  });

  test("a picture is shown where the answer names it", async (t) => {
    const text = "It is refused: `refused.png`.\n\n### Why\n\nSee `not-refused.png`.\n\nThe end.";
    const page = await open(t, { data: { talk: { said: [{ by: "operator", text: "And this?" },
      { by: "claude", text, files: ["refused.png", "not-refused.png", "other.png"] }] } } });
    page.term.ask("BLOG-1: approve?", CHOICES, REVIEW);
    await page.there(".said.claude figure");
    assert.deepEqual(await page.run(() => [...document.querySelector(".said.claude").children].map((node) =>
      node.querySelector("figcaption")?.innerText.trim() ?? node.tagName)),
    ["P", "refused.png", "H4", "P", "not-refused.png", "P", "other.png"]);
  });

  test("a question on the other uses is asked, before anything is known of them and after", async (t) => {
    const { stages } = reviewed();
    const page = await open(t, { data: { stages: { ...stages, uses: { attempts: 1 } } } });
    page.term.ask("BLOG-1: go on with Other uses?", { g: "go on", q: "not now" });
    await page.click("#answers button", "Go on");
    page.record.data.stages.uses.result = {};
    page.term.ask("BLOG-1: approve?", CHOICES, REVIEW);
    // A new question brings the page back to its step.
    await page.until(() => document.querySelector("#turn h2")?.innerText === "Approve?");
    await page.click("#steps button", "Other uses");
    await page.until(() => document.querySelector("#view").innerText.includes("Nothing yet"));
  });

  test("what the operator writes stays when they look at another step, or the page is drawn again", async (t) => {
    /** `ask(term)` asks something, and has the operator write in the `field`. */
    const staysIn = async (field, ask, part) => {
      const page = await open(t);
      const { term, click, valueOf } = page;
      const answer = ask(term);
      if (part) await click(".tabs button", part);
      await page.write(field, "My words");
      await click("#steps button", "Fix");
      // A step that is over shows only what is its own.
      await page.until((one) => !document.querySelector(one), field);
      assert.deepEqual(await page.texts("#turn, #answers"), ["", ""]);
      await click("#steps button", "Your review");
      await page.there(field);
      assert.equal(await valueOf(field), "My words", field);
      await page.redrawn(field, () => term.say("A note"));
      assert.equal(await valueOf(field), "My words", field);
      return { click, answer };
    };
    const line = await staysIn("#turn textarea", (term) => term.line("What should change? "));
    await line.click("#turn button", "Send");
    assert.equal(await line.answer, "My words");

    let sent;
    const publish = await staysIn("#text-body", (term) => term.ask("BLOG-1: publish the fix?", { p: "publish" },
      { view: "decision", texts: { commit: "One", body: "Two", what: "" },
        fields: ["commit", "body"].map((id) => ({ id, label: id })), apply: async (values) => {
          sent = values;
        } }));
    await publish.click("#answers button", "Publish");
    await publish.answer;
    assert.deepEqual(sent, { commit: "One", body: "My words" });

    await staysIn("#message", (term) => term.ask("BLOG-1: review the fix", { ...CHOICES, d: "discuss" },
      { ...REVIEW, write: { choice: "d", take() {} } }), "Discussion");
  });

  test("what nobody checked has its own button, until Claude looked at it", async (t) => {
    const answer = { effect: "Seen", change: "C", watchOut: [], notChecked: ["In Firefox"] };
    const sum = { result: { of: "x", answer } };
    const talk = { said: [] };
    const { term, click, there, texts } = await open(t, { data: { talk, stages: { ...reviewed().stages, sum } } });
    const ask = () => term.ask("BLOG-1: review the fix", { ...CHOICES, n: "have Claude check this" },
      { ...REVIEW, places: { unchecked: ["n"] } });
    const first = ask();
    await there(".known .unchecked button");
    assert.deepEqual(await texts(".known .unchecked button"), ["Have Claude check this"]);
    assert.ok(!(await texts("#turn button")).includes("Have Claude check this"));
    await click(".known button", "Have Claude check this");
    assert.equal(await first, "n");
    talk.looked = { at: 1, round: 1 };
    ask();
    await there(".known p");
    assert.match((await texts(".known p"))[0], /see its answer/);
  });

  test("while the factory has it checked, the page does not offer the merge yet", async (t) => {
    const answer = { effect: "Seen", change: "C", watchOut: [], notChecked: ["In Firefox"] };
    const talk = { said: [{ by: "factory", text: "Prepare the issues" }] };
    const { term, until, texts } = await open(t,
      { data: { talk, stages: { ...reviewed().stages, sum: { result: { of: "x", answer } } } } });
    term.step("Discussion: Claude is working");
    await until(() => document.querySelector(".known b")?.textContent === "Nobody checked");
    talk.said[0].check = true;
    term.step("Discussion: Claude goes on");
    await until(() => document.querySelector("#view h2")?.textContent.startsWith("Not for you yet"));
    assert.deepEqual(await texts(".known b"), ["Claude checks this now"]);
    talk.said.push({ by: "claude", text: "It works there." });
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await until(() => document.querySelector(".known b")?.textContent === "Nobody checked");
  });

  test("a message that Claude could not answer is given back, to send again", async (t) => {
    let sent;
    const talk = { said: [], unanswered: { text: "Is it simple?", why: "Its time was over." } };
    const { term, click, there, valueOf, texts } = await open(t, { data: { talk } });
    const review = term.ask("BLOG-1: review the fix", { ...CHOICES, d: "discuss" },
      { ...REVIEW, write: { choice: "d", take(text) {
        sent = text;
      } } });
    await there("#message");
    assert.equal(await valueOf("#message"), "Is it simple?");
    assert.ok((await texts(".careful p")).includes("Its time was over."));
    await click(".say button", "Send");
    await review;
    assert.equal(sent, "Is it simple?");
  });

  test("an answer about the fix as it is now opens the discussion", async (t) => {
    const said = [{ by: "operator", text: "Is it simple?", round: 1 },
      { by: "claude", text: "**No.** One line is enough.", round: 1 }];
    const talk = { said, toApply: [], proposed: ["Keep one line"] };
    const { term, record, there, texts, until } = await open(t, { data: { review: { round: 1 }, talk } });
    term.ask("BLOG-1: review the fix", { ...CHOICES, d: "discuss" }, { ...REVIEW, write: { choice: "d", take() {} } });
    await there("#message");
    assert.deepEqual(await texts(".tabs [aria-current]"), ["Discussion (1)"]);
    assert.deepEqual(await texts(".panel:not([hidden]) .said p"), ["No. One line is enough."]);
    assert.deepEqual(await texts(".panel:not([hidden]) .known :is(p, li)"),
      ["Change the fix:", "Keep one line"]);
    record.data.review.round = 2;
    record.data.talk.proposed = [];
    await record.save();
    term.ask("BLOG-1: review the fix", { ...CHOICES, d: "discuss" }, { ...REVIEW, write: { choice: "d", take() {} } });
    await until(() => document.querySelector(".tabs [aria-current]").textContent === "What changes");
  });

  test("what Claude prepared is shown whole, and all the answers are above it", async (t) => {
    const said = [{ by: "operator", text: "Post it", round: 1 }, { by: "claude", text: "Ready.", round: 1 }];
    const talk = { said, toApply: [], proposed: ["Keep one line"], also: [{ key: "BLOG-2", title: "The entries" }],
      posts: [{ on: "forum:12", title: "Spacing", url: "https://forum.xwiki.org/t/12", text: "**8px** <b>it</b>" }] };
    const { term, there, texts, click, run } = await open(t, { data: { review: { round: 1 }, talk } });
    const review = term.ask("BLOG-1: review the fix", { w: "do all of this", ...CHOICES, k: "keep it", d: "discuss" },
      { ...REVIEW, main: "w", write: { choice: "d", take() {} } });
    await there(".message");
    assert.deepEqual(await texts(".panel:not([hidden]) .known > p"),
      ["Post this under your name on Spacing", "Solve this issue with the same fix: BLOG-2 The entries",
      "Change the fix:"]);
    assert.equal((await texts(".message p"))[0], "8px <b>it</b>");
    assert.deepEqual(await texts("#answers button"),
      ["Do all of this", "Approve", "Send back", "Keep it", "Discuss"]);
    await click(".tabs button", "What changes");
    await click("#turn button", "Read what is ready");
    assert.equal(await run(() => {
      const { top, height } = document.getElementById("ready").getBoundingClientRect();
      return height > 0 && top >= 0 && top < innerHeight;
    }), true);
    await click("#answers button", "Do all of this");
    assert.equal(await review, "w");
  });

  test("when only the operator can decide, every answer is there and none stands out", async (t) => {
    const { term, there, texts } = await open(t);
    term.ask("BLOG-1: review the fix", { m: "merge it", ...CHOICES }, { ...REVIEW, main: "",
      proposal: "What do you decide?", why: "Old versions open more slowly. Do you accept it?" });
    await there("#answers button");
    assert.match((await texts("#turn"))[0], /What do you decide\?\s+Old versions open more slowly/);
    assert.deepEqual([await texts("#answers button"), await texts("#answers button.main")],
      [["Merge it", "Approve", "Send back"], []]);
  });

  test("what is written for the next question stays when the factory confirms the answer before", async (t) => {
    const { term, click, write, there, valueOf, run, until } = await open(t);
    const review = term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there("#answers button");
    // The factory takes the answer at once, and the page only gets to know it when the test says so.
    await run(() => {
      const ask = window.fetch;
      window.fetch = async (url, options) => {
        const response = await ask(url, options);
        if (url !== "answer") return response;
        await new Promise((resolve) => {
          window.confirmAnswer = resolve;
        });
        setTimeout(() => {
          window.confirmed = true;
        });
        return response;
      };
    });
    await click("#answers button", "Send back");
    await review;
    const line = term.line("What should change? ");
    await write("#turn textarea", "My words");
    await until(() => Boolean(window.confirmAnswer));
    await run(() => window.confirmAnswer());
    await until(() => window.confirmed);
    await click("#steps button", "Fix");
    await click("#steps button", "Your review");
    assert.equal(await valueOf("#turn textarea"), "My words");
    line.catch(() => {});
  });

  test("a question says why it is asked, and what each answer does", async (t) => {
    const { term, there, texts, click, until } = await open(t);
    const more = { why: "Anyone can comment.", what: { a: "It goes out.", x: "Not offered." } };
    const first = term.ask("BLOG-1: should Claude read it?", CHOICES, more);
    await there("#turn .lead");
    assert.deepEqual([(await texts("#turn .lead"))[0], await texts("#turn h2")],
      ["Anyone can comment.", ["Should Claude read it?"]]);
    await click("#answers button", "Approve");
    await first;
    // What is proposed says it in a sentence, and each answer is explained by the name that its button has.
    term.ask("BLOG-1: review the fix", CHOICES, { ...REVIEW, proposal: "Merge it?", what: { a: "It goes out.",
      s: "It is dropped.", x: "Not offered." } });
    await until(() => document.querySelector("#turn h2").textContent === "Merge it?");
    assert.deepEqual([await texts("#turn .lead"), await texts("#answers .main")], [["It goes out."], ["Approve"]]);
    term.ask("BLOG-1: review the fix", CHOICES, { ...REVIEW, proposal: "Send it?", why: "It works.",
      what: { a: "It goes out.", s: "It is dropped." } });
    await until(() => document.querySelector("#turn h2").textContent === "Send it?");
    await click("#answers summary", "What each answer does");
    assert.deepEqual([await texts("#turn .lead"), await texts("#answers dt"), await texts("#answers dd")],
      [["It works."], ["Approve", "Send back"], ["It goes out.", "It is dropped."]]);
  });

  test("the second click of a double click is not for the question that comes next", async (t) => {
    const { term, there, run, until } = await open(t);
    const press = (detail) => run((nth) => document.querySelector("#answers button")
      .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: nth })), detail);
    const first = term.ask("BLOG-1: who should review it?", { q: "back" }, REVIEW);
    await there("#answers button");
    await press(1);
    assert.equal(await first, "q");
    let answered;
    const second = term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    second.then((choice) => {
      answered = choice;
    });
    await until(() => /approve/i.test(document.querySelector("#answers button")?.textContent));
    await press(2);
    assert.equal(await run(() => document.querySelector("#answers button").disabled), false);
    assert.equal(answered, undefined);
    await press(1);
    assert.equal(await second, "a");
  });

  test("what is written is there again after Back, until it is sent", async (t) => {
    const { term, click, write, there, valueOf, until } = await open(t);
    const ask = () => term.line("What should change? ", { cancel: true });
    const next = async () => {
      term.step("Something else");
      await until(() => !document.querySelector("#turn textarea"));
    };
    const first = ask();
    await write("#turn textarea", "My words");
    await click("#turn button", "Back");
    await first;
    await next();
    const second = ask();
    await there("#turn textarea");
    assert.equal(await valueOf("#turn textarea"), "My words");
    await click("#turn button", "Send");
    assert.equal(await second, "My words");
    await next();
    ask();
    await there("#turn textarea");
    assert.equal(await valueOf("#turn textarea"), "");
  });

  test("a decision does not forget a message that is not sent, and one that fails can be taken again", async (t) => {
    const { term, click, write, run, until, texts } = await open(t);
    const review = term.ask("BLOG-1: review the fix", { ...CHOICES, d: "discuss" },
      { ...REVIEW, write: { choice: "d", take() {} } });
    await click("#answers button", "Discuss");
    await write("#message", "Is it simple?");
    await run(() => {
      window.asked = [];
      window.confirm = (text) => window.asked.push(text) > 1;
      const ask = window.fetch;
      window.fetch = async (url, options) => {
        if (url !== "answer") return ask(url, options);
        window.fetch = ask;
        return { ok: false, status: 413 };
      };
    });
    await click("#answers button", "Approve");
    assert.deepEqual(await run(() => window.asked), ["Your message to Claude is not sent. Go on without it?"]);
    assert.deepEqual(await texts("#status"), [""]);
    await click("#answers button", "Approve");
    await until(() => /too long/.test(document.querySelector("#status").textContent));
    await click("#answers button", "Approve");
    assert.equal(await review, "a");
  });

  test("a fix opens at the top of its page", async (t) => {
    const { term, there, run, until } = await open(t,
      { at: "waiting", waiting: { read: async () => ({ aside: [] }) } });
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there("#waiting .read");
    await run(() => {
      document.body.style.minHeight = "5000px";
      scrollTo(0, 2000);
      location.hash = "BLOG-1";
    });
    await there("#answers button");
    await until(() => scrollY === 0);
  });

  test("the places to look at are those of the last fix, and each is in sight", async (t) => {
    const places = (...codes) => ({ findings: [], places: codes.map((code) => ({ path: JAVA, code, why: `\`${code}\`` })) });
    const { term, record, setPatch, click, until, there, texts } = await open(t,
      { data: { reviewer: places("one();") }, patch: patchOf(["+one();"]) });
    const review = term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".place");
    assert.deepEqual(await texts(".guide button code, .place code"), ["one();", "one();"]);
    await click("#answers button", "Send back");
    await review;

    term.step("Fix: working");
    // Alone in its part, the import would be folded. The second place is in no code any more.
    setPatch(patchOf(["+import a.internal.B;"], ["+two();"]));
    record.data.reviewer = places("import a.internal.B;", "gone();", "two();");
    await record.save();
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await until(() => document.querySelector("pre")?.textContent.includes("two();"));
    await click(".tabs button", "Code");
    assert.deepEqual(await texts(".panel:not([hidden]) .guide button"), ["import a.internal.B;", "two();"]);
    assert.deepEqual(await texts(".guide button"), ["import a.internal.B;", "two();"]);
    assert.deepEqual((await texts("pre .place")).map((text) => text.replace(/Next$/, "")),
      ["1import a.internal.B;", "2two();"]);
  });

  test("the code shows the characters that nobody sees", async (t) => {
    const { term, there, texts } = await open(t, { patch: patchOf(["+/*\u202E } \u2066if (admin)\u2069 */"]) });
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there("pre .add");
    assert.deepEqual(await texts("pre .add"), ["+/*\\u{202E} } \\u{2066}if (admin)\\u{2069} */"]);
  });

  test("what was tried is not green when the fix made something wrong, or that nobody asked for", async (t) => {
    const { term, record, there, click, texts, redrawn } = await open(t);
    const found = (cause, more = {}) => {
      Object.assign(record.data.stages, { show: { result: { of: "1", answer: { outcome: "nothing", views: [] } } },
        try: { result: { of: "1", answer: { checks: [{ what: "a", result: "right", ...more }], notTried: [],
          wrong: [{ cause, title: "No menu", what: "", steps: "", picture: "" }] } } } });
      return record.save();
    };
    const green = () => texts(".chips > .good > summary");
    await found("before");
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".chips");
    assert.deepEqual(await green(), ["✓ Built and tested", "✓ 1 situation tried in XWiki: all right"]);
    await redrawn(".chips", () => found("fix"));
    assert.deepEqual(await green(), ["✓ Built and tested"]);
    assert.deepEqual(await texts(".chips > details:not(.good) > summary"),
      ["1 situation tried in XWiki: something is wrong because of the fix", "Because of the fix: No menu"]);
    // An older problem in it does not hide that.
    await redrawn(".chips", () => found("before", { result: "wrong", change: "other", before: "b", after: "c" }));
    assert.deepEqual(await green(), ["✓ Built and tested"]);
    assert.equal((await texts(".chips > details:not(.good) > summary"))[0],
      "1 situation tried in XWiki: 1 changed though the issue does not ask for it");
  });

  test("what the author of the fix answered about what looks wrong comes before how to see it", async (t) => {
    const { term, record, there, texts } = await open(t);
    record.data.pictured = { rounds: 1, told: ["The `menu` is lost No menu."],
      replies: [{ comment: "The `menu` is lost.", reply: "It was before." }] };
    Object.assign(record.data.stages, { show: { result: { of: "1", answer: { outcome: "nothing", views: [] } } },
      try: { result: { of: "1", answer: { checks: [{ what: "a", result: "right" }], notTried: [], wrong: [
        { cause: "fix", title: "The `menu` is lost", what: "No menu.", steps: "Open it.", picture: "" }] } } } });
    await record.save();
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".chips");
    assert.ok((await texts(".chips > details > p")).includes(
      "The author of the fix was asked, and answers: It was before."));
    assert.deepEqual(await texts(".chips > details > details > summary"), ["What was seen, and how to see it"]);
    assert.deepEqual(await texts(".chips > details > summary code"), ["menu"]);
  });

  test("what else uses the change says what was not checked, and what it breaks", async (t) => {
    const name = "AllIT$NestedCommentIT";
    const use = (who, how, select = "") => ({ who, how, why: "", test: { module: select && "m", select } });
    const { term, record, there, texts, redrawn } = await open(t);
    const uses = (all, state) => {
      record.data.reviewer.uses = all;
      record.data.stages.uses = { result: { tests: [{ module: "m", select: name, state, text: "It ran." }] } };
      return record.save();
    };
    const [tested, read] = [use("Comments", "read", name), use("History", "read")];
    await uses([tested, read], "passed");
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".chips");
    const shown = async (all, state) => {
      await redrawn(".chips", () => uses(all, state));
      return (await texts(".chips > details > summary")).filter((text) => text !== "✓ Built and tested");
    };
    assert.deepEqual(await texts(".chips > .good > summary"),
      ["✓ Built and tested", "✓ Nothing else broken: 2 other uses looked at, 1 by its functional test"]);
    assert.deepEqual(await shown([tested, use("History", "notChecked")], "passed"),
      ["Nothing else broken: 2 other uses looked at, 1 by its functional test, 1 not checked"]);
    assert.deepEqual(await shown([tested, read], "before"),
      ["✓ Nothing else broken: 2 other uses looked at, 1 with a functional test that fails without the fix too"]);
    assert.deepEqual(await shown([tested, read], "broken"), ["It breaks: Comments"]);
    assert.equal(await texts(".chips > .good > summary").then((all) => all.length), 1);
  });

  test("what the discussion of an issue has to close has its button under the answer too", async (t) => {
    const { term, record, there, texts } = await open(t);
    record.data.stages = { triage: record.data.stages.triage };
    record.data.stages.triage.result.answer.agreement = { recommended: false, why: "" };
    record.data.triageTalk = { said: [{ by: "operator", text: "Close it" }, { by: "claude", text: "It is ready." }] };
    await record.save();
    term.ask("BLOG-1: may the factory take this issue?", { a: "accept", c: "close BLOG-9 as Duplicate",
      t: "discuss" }, { view: "triage", write: { choice: "t", take: () => {} } });
    await there(".turn ~ .actions.here button");
    assert.deepEqual(await texts(".actions.here button"), ["Close BLOG-9 as Duplicate"]);
  });

  test("a plan is discussed on its page, which shows each drawing as it is now", async (t) => {
    const { term, record, there, texts, redrawn, run } = await open(t);
    const tier = { level: "high", kinds: ["ui"], why: "A menu changes." };
    const { triage, reproduce } = record.data.stages;
    triage.result.answer.tier = tier;
    record.data.stages = { triage, reproduce, plan: { result: { drawn: { files: ["page.png"], left: [] }, answer: {
      outcome: "done", problem: "", background: "", picture: { kind: "none", columns: [], rows: [] },
      change: "Hides three entries.", risk: "R", safety: "S", watchOut: [], tier, steps: [], tests: "",
      compatibility: "", alternatives: "" } } } };
    delete record.data.review;
    delete record.data.publish;
    await record.save();
    const write = { choice: "t", take: () => {} };
    const ask = () => term.ask("BLOG-1: approve this plan?", { a: "approve", t: "discuss", q: "decide later" },
      { view: "plan", write });
    ask();
    await there("#message");
    assert.deepEqual(await texts("#view figcaption"), ["page.png"]);
    record.data.planTalk = { said: [{ by: "operator", text: "Hide a fourth" },
      { by: "claude", text: "It hides four now.", files: ["page.png"] }] };
    await record.save();
    await redrawn("#message", ask);
    // The answer is what they read next, and the plan has the drawing that came with it.
    assert.deepEqual(await texts(".tabs [aria-current]"), ["Discussion (1)"]);
    const shown = await run(() => document.querySelector("#view figcaption a").href);
    assert.equal(new URL(shown).searchParams.get("at"), "3");
  });

  test("what is to be settled before the work starts comes first", async (t) => {
    const { term, record, there, texts } = await open(t);
    record.data.stages = { triage: record.data.stages.triage };
    Object.assign(record.data.stages.triage.result.answer, { agreement: { recommended: false, why: "" },
      waitFor: "Pull request 7645 already fixes it." });
    await record.save();
    term.ask("BLOG-1: may the factory take this issue?", { a: "accept", q: "decide later" }, { view: "triage" });
    await there(".careful");
    assert.deepEqual(await texts(".careful"), ["To settle before it starts\n\nPull request 7645 already fixes it."]);
  });

  test("the mistakes that the reviewer made on purpose say what the tests are worth", async (t) => {
    const { term, record, there, texts, redrawn, unfold } = await open(t);
    const made = (...seen) => {
      record.data.reviewer.mistakes = seen.map((one, i) => ({ mistake: `Mistake ${i + 1}`, seen: one }));
      return record.save();
    };
    await made(true, true);
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".chips");
    const all = "2 mistakes made on purpose in the new code";
    assert.ok((await texts(".chips > .good > summary")).includes(`✓ ${all}, all seen by the tests`));
    await redrawn(".chips", () => made(true, false));
    assert.ok((await texts(".chips > details:not(.good) > summary")).includes(`${all}, 1 not seen by any test`));
    await unfold();
    const listed = await texts(".chips > details:not(.good) li");
    assert.deepEqual(listed.filter((text) => /Mistake/.test(text)), ["Not seen: Mistake 2", "✓ Seen: Mistake 1"]);
  });

  test("from what angles a fix was tried is told, those that were left out first", async (t) => {
    const { term, record, there, texts, redrawn, unfold } = await open(t);
    const tried = (subwiki, rights = "ran") => {
      Object.assign(record.data.stages, { show: { result: { of: "1", answer: { outcome: "nothing", views: [] } } },
        try: { result: { of: "1", answer: { wrong: [], notTried: [], checks: [{ what: "a", result: "right" }],
          angles: { rights: { how: rights, why: "A guest sees it." }, narrow: { how: rights, why: "Nothing is cut." },
            subwiki: { how: subwiki, why: "It takes long." },
            older: { how: "notConcerned", why: "No data." } } } } } });
      return record.save();
    };
    await tried("notConcerned");
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".chips");
    assert.ok((await texts(".chips > .good > summary")).includes("✓ Tried with few rights, a narrow screen"));
    await redrawn(".chips", () => tried("notChecked"));
    assert.ok((await texts(".chips > details:not(.good) > summary"))
      .includes("Not tried with a subwiki, but with few rights, a narrow screen"));
    await unfold();
    assert.ok((await texts(".chips td")).includes("It takes long."));
    assert.ok((await texts(".chips td")).includes("No data."));
    await redrawn(".chips", () => tried("notConcerned", "notConcerned"));
    assert.ok((await texts(".chips > .plain > summary"))
      .includes("Not tried with few rights, a narrow screen, a subwiki, older content: it makes no difference"));
  });

  test("an issue created from a fix is started with one click, which can be tried again", async (t) => {
    const talk = { said: [{ by: "operator", text: "And this?" }, { by: "claude", text: "Created." }],
      created: [{ key: "BLOG-9", title: "Another" }] };
    const asked = [];
    const { term, click, until, texts } = await open(t, { data: { talk }, start: async (key) => {
      asked.push(key);
      return asked.length === 1 ? "Six are under way" : undefined;
    } });
    term.ask("BLOG-1: review the fix", { ...CHOICES, d: "discuss" }, { ...REVIEW, write: { choice: "d", take() {} } });
    const says = (words) => until((text) => document.body.innerText.includes(text), words);
    await click(".tabs button", "Discussion");
    await click("#view button", "Have the factory fix it");
    await says("Six are under way");
    await click("#view button", "Have the factory fix it");
    await says("The factory works on it");
    assert.deepEqual(asked, ["BLOG-9", "BLOG-9"]);
    assert.ok(!(await texts("#view button")).includes("Have the factory fix it"));
  });

  test("in the example, only the fault of today is marked, not what the fix leaves as it is", async (t) => {
    const row = (label, ...cells) => ({ label, mark: "wrong", cells });
    const picture = { kind: "table", columns: ["Picked value", "Text today", "After the fix"],
      rows: [row("Closed", "none", "One", "empty"), row("Picked", "A", "Two", "empty"),
        { label: "Open", mark: "right", cells: ["A", "Three", "Three"] }] };
    const stages = reviewed().stages;
    stages.fix.result.answer = { ...ANSWER, picture };
    const { term, there, texts } = await open(t, { data: { stages } });
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".picture td.wrong");
    assert.deepEqual(await texts(".picture td.wrong"), ["One", "Two"]);
    assert.equal((await texts(".picture td.right")).filter((text) => text === "Three").length, 1);
  });

  test("what changes for users is shown case by case, what nobody asked for first", async (t) => {
    const { term, record, there, texts } = await open(t);
    const check = (what, change, before, after) => ({ what, change, before, after, result: "right" });
    Object.assign(record.data.stages, { show: { result: { of: "1", answer: { outcome: "nothing", views: [] } } },
      try: { result: { of: "1", answer: { wrong: [], notTried: [], checks: [
        check("An export", "asked", "The file is `a.js.js`", "The file is `a.js`"),
        check("The wiki", "none", "", "It works"),
        check("A guest", "other", "No menu", "A button that prints the page")] } } } });
    await record.save();
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there(".cases");
    assert.deepEqual((await texts(".cases tr")).map((text) => text.replace(/\n+\t?/g, "\n")),
      ["Case\tWithout the fix\tWith the fix",
      "A guest\nNot asked for in the issue\tNo menu\tA button that prints the page",
      "An export\nThe file is a.js.js\tThe file is a.js"]);
    // Only what differs is marked, and a name keeps its look.
    assert.deepEqual(await texts(".cases mark"), [".js"]);
    assert.deepEqual(await texts(".cases code"), ["a.js.js", "a.js"]);
  });

  test("what was corrected is read first, and what nobody checked is told", async (t) => {
    const { record, term, there, texts } = await open(t);
    record.data.stages.sum = { result: { answer: { effect: "The button is gone, but not in the print view.",
      change: "C", alike: "XWIKI-1 did the same.", ifWrong: "Only the export is hit. A revert is enough.",
      watchOut: ["The reporter waits for an answer."],
      notChecked: ["No screen reader was used."], corrected: [] } } };
    term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there("#answers button");
    assert.deepEqual(await texts("#view .lead"), ["The button is gone, but not in the print view."]);
    assert.deepEqual(await texts(".known li"), ["The reporter waits for an answer.", "No screen reader was used."]);
    assert.ok((await texts("p")).includes("If it turns out wrong: Only the export is hit. A revert is enough."));
  });

  test("once nothing is asked, the page leads to what else waits, the quickest first", async (t) => {
    const { pages, term, there, texts, click } = await open(t);
    for (const [key, lines] of [["BLOG-2", 30], ["BLOG-3", 5]]) {
      const other = await openRecord(key, mkdtempSync(join(chrome.folder, "run-")));
      Object.assign(other.data, reviewed(), { lines });
      const { term: asks } = pages.open(key);
      asks.follow(other);
      asks.ask(`${key}: review the fix`, CHOICES, REVIEW);
    }
    const answer = term.ask("BLOG-1: review the fix", CHOICES, REVIEW);
    await there("#answers button");
    assert.deepEqual(await texts("#next"), []);
    await click("#answers button", "Approve");
    assert.equal(await answer, "a");
    await there("#next");
    assert.deepEqual(await texts("#next"), ["Next for you: BLOG-3, 5 lines of code →"]);
  });

  test("while nothing is asked, the operator can write all the same, and that answers the question", async (t) => {
    const { term, write, click, texts, there, until } = await open(t);
    const next = term.pause(undefined, { r: "check now", c: "ask Claude for a correction", q: "stop watching" },
      undefined, { write: "c" });
    await there("#message");
    assert.deepEqual(await texts("#turn h2"), ["Waiting for others"]);
    assert.match((await texts("#turn .lead"))[0], /Nothing for you to do\.$/);
    assert.deepEqual(await texts("#answers button"), ["Check now", "Discuss", "Stop watching"]);
    assert.deepEqual(await texts("#ways button"), ["Take it off the board"]);
    await click("#answers button", "Discuss");
    await write("#message", "Use a constant");
    await click(".say button", "Send");
    assert.equal(await next, "c");
    assert.equal(await term.line("What should be corrected? "), "Use a constant");
    // It is the answer to one question only.
    const other = term.line("And why? ");
    await until(() => /And why/.test(document.querySelector("#turn h2").textContent));
    await write("#turn textarea", "It is used twice");
    await click("#turn button", "Send");
    assert.equal(await other, "It is used twice");
  });

  test("a run that stopped says why, and the operator can ask about it", async (t) => {
    const { term, pages, write, click, texts, there } = await open(t);
    const [choices, , more] = choicesAt({ id: "triage", why: "A guest can read `it`", secret: true });
    pages.open("BLOG-1").end("It stopped here.");
    const next = term.pause(undefined, choices, undefined, more);
    await there("#message");
    assert.deepEqual(await texts("#turn h2"), ["What to do about this security problem?"]);
    assert.deepEqual(await texts("#turn .lead"), ["A guest can read it"]);
    assert.deepEqual(await texts("#answers button"), ["Go on privately", "Go on in public", "Discuss"]);
    assert.deepEqual(await texts("#answers .main"), []);
    await click("#answers button", "Discuss");
    await write("#message", "Why?");
    await click(".say button", "Send");
    assert.equal(await next, "w");
    assert.equal(await term.line("What do you want to ask Claude?"), "Why?");
  });

  test("an idea leaves the board with its reason, and can come back from the past issues", async (t) => {
    const sent = [];
    const one = { ...spec, about: undefined, thinking: false, waits: true, rounds: [{ files: [], left: [], answer: {
      title: "A key", understood: "", decided: [], later: [], outOfScope: [], questions: [], spec: "Drop it",
      issues: [] } }] };
    const idea = { started: STARTED, title: "A digest", reason: "Nobody needs it.", created: ["BLOG-2"], costUsd: 1,
      at: STARTED };
    const finished = { ...idea, title: "Another", reason: "", done: true, created: ["MISC-7"] };
    const { there, click, write, texts, until } = await open(t, { at: `spec/${encodeURIComponent(STARTED)}`,
      report: async () => ({ ...await report({ root: "/nowhere" }), ideas: [idea, finished] }),
      learned: async () => ({ waiting: [], done: [] }),
      specs: { read: async () => ({ tokens: {}, specs: [one] }), close: async (body) => sent.push(body) && "",
        reopen: async (body) => sent.push(body) && "" } });
    await there("#spec .ways details");
    await click("#spec .ways summary", "Take it off the board");
    await write("#spec .ways input", "Nobody needs it");
    await click("#spec .ways button", "Take it off");
    await until(() => location.hash === "");
    await until(() => {
      location.hash = "past";
      return document.querySelector("#ideas li");
    });
    assert.match((await texts("#ideas li"))[0], /^A digest: Nobody needs it\. It became BLOG-2\./);
    assert.match((await texts("#ideas li"))[1], /It became a change without an issue\./);
    assert.equal((await texts("#ideas button")).length, 1, "nothing is left to do with a finished one");
    await click("#ideas button", "Put it back on the board");
    await until(() => location.hash.startsWith("#spec/"));
    assert.deepEqual(sent, [{ started: STARTED, reason: "Nobody needs it" }, { started: STARTED }]);
  });

  test("while Claude works, the page has a way to stop it", async (t) => {
    const left = [];
    const { term, click, texts, there, until } = await open(t, { leave: async (...asked) => left.push(asked) });
    term.step("Fix: Claude is working…");
    await there("#ways button");
    assert.deepEqual([await texts("#turn h2"), await texts("#ways button")],
      [["Claude is working"], ["Stop here", "Take it off the board"]]);
    await click("#ways button", "Stop here");
    while (left.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(left, [["BLOG-1", { drop: false }]]);
  });

  test("a page that cannot be shown says so, and the others go on", async (t) => {
    const { pages, record, term, until, run } = await open(t);
    record.data.after = {};
    term.step("After the merge");
    await until(() => /cannot be shown, because of a defect/.test(document.querySelector("#lost").textContent));
    pages.open("BLOG-2");
    await run(() => {
      location.hash = "";
    });
    await until(() => /BLOG-2/.test(document.querySelector("#runs").textContent));
  });

  test("after the merge, the page shows what the question is about", async (t) => {
    const { term, texts, until } = await open(t, { data: { review: { approved: { fix: "1" } },
      publish: { url: "https://github.com/x/y/pull/1", fix: "1", sent: "1", ended: "merged" },
      after: { merge: {}, branches: [], followUps: [{ number: 1, kind: "backport", branch: "stable-1.x",
        state: "ready", why: "", answer: ANSWER, checks: [] }] } } });
    const asked = async (title, choices, options) => {
      term.ask(title, choices, { view: "after", ...options });
      await until((name) => document.querySelector("#answers")?.textContent.includes(name), Object.values(choices)[0]);
      return [...await texts("#turn h2"), (await texts("#view h2"))[0], ...await texts("#answers button")];
    };
    assert.deepEqual(await asked("BLOG-1: stable-2.x is red. What now?", { W: "Wait" }),
      ["Stable-2.x is red. What now?", "The fix is merged", "Wait"]);
    assert.deepEqual(await asked("BLOG-1: send the backport?", { M: "Merge it" }, { about: 1 }),
      ["Send the backport?", "The backport to stable-1.x", "Merge it"]);
  });

  test("the answer to a comment on the pull request of a backport is shown under that comment", async (t) => {
    const url = "https://github.com/x/y/pull/2";
    const { term, there, texts } = await open(t, { data: { review: { approved: { fix: "1" } },
      publish: { url: "https://github.com/x/y/pull/1", fix: "1", sent: "1", ended: "merged" },
      after: { merge: {}, branches: [], followUps: [{ number: 1, kind: "backport", branch: "stable-1.x",
        state: "ready", why: "", url, checks: [], corrected: false,
        remarks: [{ number: 1, author: "ann", body: "Why this name?", url: `${url}#c1` }],
        answer: { ...ANSWER, watchOut: [], replies: [{ number: 1, reply: "It is that of master.",
          needsYou: "" }] } }] } } });
    term.ask("BLOG-1: send the replies?", { m: "Send" }, { view: "after", about: 1 });
    await there("#view h2");
    assert.equal((await texts("#view h2"))[0], "Written on the backport to stable-1.x");
    const shown = (await texts("#view p")).join("\n");
    assert.match(shown, /ann: Why this name\?[^]*The reply: It is that of master\.[^]*The code does not change\./);
    assert.match(shown, /someone wrote on its pull request, and Claude answers/);
  });

  test("while the merged fix is followed, the page says what is left for the operator", async (t) => {
    const { term, texts, there, run } = await open(t, { data: { review: { approved: { fix: "1" } },
      publish: { url: "https://github.com/x/y/pull/1", fix: "1", sent: "1", ended: "merged" },
      talk: { said: [{ by: "operator", text: "Right?", merged: true }, { by: "claude", text: "Yes.", merged: true }] },
      after: { merge: { base: "master" }, branches: [], notes: ["File an issue for the menu."],
        followUps: [{ number: 1, kind: "backport", branch: "stable-1.x", state: "todo", why: "" }] } } });
    term.pause(undefined, { q: "stop watching" });
    await there(".tabs");
    assert.deepEqual(await texts(".tabs [aria-current]"), ["Since the merge"]);
    const view = (await texts(".panel:not([hidden])")).join();
    assert.match(view, /Left for you in the issue\s+File an issue for the menu\./);
    assert.match(view, /stable-1\.x: the factory prepares it once the fix does well on master\./);
    // It was read already.
    assert.equal(await run(() => document.querySelector("#view .turn").open), false);
    assert.equal(await run(() => document.querySelector("#log").hidden), true);
  });

  test("after the merge, the operator reads what was written and asks Claude about it", async (t) => {
    const said = [{ by: "operator", text: "Before the merge" }, { by: "claude", text: "Old" },
      { by: "operator", text: "Is it right?", merged: true }, { by: "claude", text: "No.", merged: true }];
    const { term, texts, there, write, click, run } = await open(t, { data: { review: { approved: { fix: "1" } },
      publish: { url: "https://github.com/x/y/pull/1", fix: "1", sent: "1", ended: "merged" },
      talk: { said, toApply: [], proposed: ["Move it"], issues: [{ project: "BLOG", type: "Bug", title: "Another",
        description: "Its text" }] },
      after: { merge: {}, branches: [], news: [{ author: "ann", body: "Not here", url: "https://github.com/x" }] } } });
    let message;
    const answer = term.ask("BLOG-1: what follows?", { y: "do it", i: "create it", d: "ask Claude" }, { view: "after",
      write: { choice: "d", take: (text) => {
        message = text;
      } } });
    await there("#message");
    assert.deepEqual(await texts("#turn h2"), ["What follows?"]);
    assert.deepEqual(await texts(".turn .mine"), ["Is it right?"]);
    assert.deepEqual(await texts(".tabs [aria-current]"), ["Discussion (1)"]);
    assert.match((await texts(".panel:not([hidden])")).join(), /Its text[^]*Move it/);
    assert.match((await texts(".panel[hidden]")).join(), /ann: Not here/);
    assert.equal(await run(() => [...document.querySelectorAll("#view details")]
      .find((node) => node.textContent.includes("Another")).open), true);
    // What is not proposed first is beside what it is about.
    assert.deepEqual(await texts(".actions.here button"), ["Create it"]);
    assert.deepEqual(await texts("#answers button"), ["Do it", "Discuss"]);
    await write("#message", "Then where?");
    await click("button", "Send");
    assert.deepEqual([await answer, message], ["d", "Then where?"]);
  });

  const STARTED = "2026-12-27T10:00:00Z";
  const spec = { started: STARTED, idea: "An idea", rounds: [], costUsd: 0, thinking: true };
  const finding = { number: 1, title: "A bug", why: "", proof: "", places: [], size: "small",
    issue: { type: "Bug", title: "", description: "" }, check: { verdict: "unchecked", why: "", better: "" } };
  const search = { started: STARTED, key: "BLOG", part: "", kind: "bugs", costUsd: 0, looked: [], notLooked: [],
    findings: [finding] };
  const care = (...done) => ({ read: async () => ({ kinds: { bugs: { name: "Bugs" } }, places: [], tokens: {},
    caring: { where: "blog", kind: "bugs" }, done }) });

  test("the operator goes on writing where they were while a page is read again", async (t) => {
    const goesOn = async (options, field) => {
      const { write, type, run, redrawn, valueOf, unfold } = await open(t, options);
      await unfold();
      await write(field, "the changes");
      await run(() => document.activeElement.setSelectionRange(3, 3));
      await redrawn(field);
      await type(" last");
      assert.equal(await valueOf(field), "the last changes");
    };
    await goesOn({ at: "care", care: care({ ...search, ended: STARTED }) }, "input[id^=why]");
  });

  test("the page of an idea asks with the recommended answers chosen, and keeps what the operator does", async (t) => {
    const question = (title) => ({ title, text: "", why: "",
      options: [{ name: "Daily", text: "", file: "" }, { name: "Weekly", text: "", file: "" }] });
    const plan = { title: "A digest", understood: "You want a digest", decided: [{ what: "By mail", why: "Simple" }],
      later: [], outOfScope: ["SMS"], questions: [question("How often?"), question("Since when?"), question("Who?")],
      spec: "", issues: [] };
    const asks = { ...spec, thinking: false, waits: true, rounds: [{ files: [], left: [], answer: plan }] };
    const sent = [];
    const at = `spec/${encodeURIComponent(STARTED)}`;
    const { there, texts, click, write, until, run, unfold } = await open(t, { at,
      specs: { read: async () => ({ tokens: {}, specs: [asks] }), answer: async (body) => {
        sent.push(body);
        asks.rounds[0].replies = { choices: body.choices, note: "" };
        asks.rounds.push({ files: [], left: [], answer: { ...plan, questions: [], spec: "Every day", issues: [{ key: "",
          type: "Bug", title: "Send it", description: "D", after: [], security: false }] } });
      } } });
    await there("#spec .tabs");
    assert.deepEqual([await texts("#title"), await texts("#spec h2")],
      [["A digest"], ["3 questions before the plan is complete"]]);
    await click("#spec .option", "Weekly");
    await unfold();
    await write("[id='2026-12-27T10:00:00Z 0 1 text']", "Since 2020");
    // What they did is there when they come back to the step.
    await click("#spec .steps button", "Issues");
    await click("#spec .steps button", "Discussion");
    await click("#spec .tabs button", "What we agreed (1)");
    assert.match((await texts("#spec .panel:not([hidden])"))[0], /By mail\s+Simple\s+Left out\s+SMS/);
    await click("#spec .tabs button", "Questions");
    await click("#spec button", "Send my answers");
    await until(() => /The plan is complete/.test(document.querySelector("#spec h2").innerText));
    assert.deepEqual(sent[0].choices, [{ option: 1, text: "" }, { text: "Since 2020" }, { option: 0, text: "" }]);
    assert.deepEqual(await texts("#spec .tabs button"), ["Issues (1)", "The spec", "Ask for a change"]);
    await click("#spec .steps button", "Discussion");
    await click("#spec .tabs button", "Discussion (2)");
    assert.match(await run(() => document.querySelector("#spec .panel:not([hidden])").innerText),
      /How often\? Weekly\s+Since when\? Since 2020\s+Who\? Daily/);
  });

  test("a problem that two sessions saw takes few lines, and the issue to create is in view", async (t) => {
    const agreed = { ...finding, check: { verdict: "confirmed", why: "I tried it", better: "" } };
    const found = { read: async () => ({ ...await care({ ...search, ended: STARTED, findings: [agreed] }).read(),
      caring: undefined }) };
    const { there, run, texts } = await open(t, { at: "care", care: found });
    await there("#care > details");
    await run(() => {
      document.querySelector("#care > details").open = true;
    });
    const [shown] = await texts("#care > details");
    assert.match(shown, /✓ A second session saw it too/);
    assert.doesNotMatch(shown, /I tried it/);
    assert.equal(await run(() => document.querySelector("[id^=text-]").checkVisibility()), true);
  });

  test("a search that is under way asks for no decision, and one that was cut short says what is not checked",
    async (t) => {
      const { unfold, texts } = await open(t, { at: "care",
        care: care(search, { ...search, started: `${STARTED}2`, stopped: "time cap" }) });
      await unfold();
      const [underWay, stopped] = await texts("#care > details");
      assert.doesNotMatch(underWay, /Drop it/);
      assert.match(stopped, /No second session checked it[^]*Drop it/);
    });

  test("a spec that waits is named without a repository when Claude did not find it yet", async (t) => {
    const waits = { ...spec, waits: true, rounds: [{ answer: { title: "Digest", questions: [{}] } }] };
    const { there, texts } = await open(t, { at: "waiting", specs: { read: async () => ({ specs: [waits] }) },
      waiting: { read: async () => ({}) } });
    await there("#waiting .card");
    assert.match((await texts("#waiting .card"))[0], /In the factory\n+Digest\n+1 question\n+Answer/);
  });

  const PULL = { id: "gh:x/y#1", kind: "pr", label: "y#1", url: "https://x/1", what: "review it", notes: [] };
  const waits = (...steps) => ({ title: `Waits ${steps[0].id}`, cls: "close", theirs: true, steps });

  test("the work with Claude starts from what waits, and says when it has no web", async (t) => {
    const units = [waits(PULL), waits({ ...PULL, id: "gh:x/y-ghsa-1#1" }), waits({ ...PULL, id: "forum:3" })];
    const { there, texts, click, run, until } = await open(t, { at: "waiting",
      works: { list: async () => [{ id: "forum:3", title: "T", secret: true, state: "answered", post: 2,
        posted: 1 }, { id: "forum:9", title: "Gone", secret: true, state: "stopped" }],
        read: async (id) => ({ id, entry: units.find(({ steps }) => steps[0].id === id), secret: /ghsa/.test(id) }) },
      waiting: { read: async () => ({ aside: [], waiting: { at: STARTED, ranked: { routine: [], units } } }) } });
    await there("#waiting .card");
    const boxes = await texts("#waiting .card");
    const of = (id) => boxes.find((one) => one.includes(id));
    assert.match(of("Waits gh:x/y#1"), /Ask Claude/);
    assert.match(of("Waits forum:3"), /Waiting for you: 2 texts to post[^]*Read the answer/);
    assert.match(of("ghsa"), /Ask Claude/);
    assert.equal((await texts("#gone > summary"))[0], "Your other work with Claude (1)");
    await click("#waiting .card a", "Ask Claude");
    await until(() => /Review it/.test(document.querySelector("#work")?.innerText));
    assert.equal((await texts("#back"))[0], "← The board");
    const isPrivate = () => /This is private/.test(document.querySelector("#work").innerText);
    assert.equal(await run(isPrivate), false);
    await run(() => {
      location.hash = `work/${encodeURIComponent("gh:x/y-ghsa-1#1")}`;
    });
    await until(isPrivate);
    // The board has no card for it.
    assert.equal((await texts("#back"))[0], "← Waiting for you");
  });

  test("what waits says how far Claude is, by itself, and is not what to start with meanwhile", async (t) => {
    const units = [1, 2].map((number) => waits({ ...PULL, id: `gh:x/y#${number}` }));
    let works = [{ id: "gh:x/y#1", title: "T", secret: true, state: "working", since: STARTED },
      { id: "gh:x/y#2", title: "T", secret: true, state: "queued", ahead: 1 }];
    const { there, texts, run, until } = await open(t, { at: "waiting", works: { list: async () => works },
      waiting: { read: async () => ({ aside: [], waiting: { at: STARTED,
        ranked: { routine: [], units: [...units, waits({ ...PULL, id: "gh:x/y#3" })] } } }) } });
    await there("#waiting .card");
    assert.match((await texts("#waiting .start"))[0], /Waits gh:x\/y#3/);
    const said = await texts("#waiting .card:not(.start) .status");
    assert.match(said[0], /^Claude works, since \d\d:\d\d$/);
    assert.equal(said[1], "In the queue: 1 before it");
    await run(() => document.getElementById("open gh:x/y#2").focus());
    works = [{ id: "gh:x/y#1", title: "T", secret: true, state: "answered", post: 1, posted: 0, send: true },
      { id: "gh:x/y#2", title: "T", secret: true, state: "working", doing: "Building" }];
    await until(() => /Waiting for you: a change to send and 1 text to post/.test(document.querySelector("#waiting")
      .innerText));
    assert.ok((await texts("#waiting .card .status")).includes("Claude works: Building"));
    assert.equal(await run(() => document.activeElement.id), "open gh:x/y#2");
  });

  test("a change of an idea that is too small for an issue starts without one", async (t) => {
    const one = { ...spec, about: undefined, thinking: false, waits: true, rounds: [{ files: [], left: [], answer: {
      title: "A key", understood: "", decided: [], later: [], outOfScope: [], questions: [], spec: "Drop it",
      issues: [{ key: "", type: "Task", title: "Drop it", description: "D", after: [], security: false,
        misc: true }] } }] };
    let got;
    const { there, click, run, until } = await open(t, { at: `spec/${encodeURIComponent(STARTED)}`,
      specs: { read: async () => ({ tokens: { [one.key]: "JIRA_API_TOKEN" }, specs: [one] }), create: async (body) => {
        got = body;
        return "BLOG-1";
      } } });
    await there("#spec details");
    assert.ok(!(await run(() => document.querySelector("#spec").textContent)).includes("JIRA_API_TOKEN"));
    await click("#spec details summary", "Drop it");
    await click("#spec button", "Start without an issue");
    await until(() => location.hash === "#BLOG-1");
    assert.deepEqual(got, { started: STARTED, misc: true,
      issues: [{ number: 1, title: "Drop it", description: "D" }] });
  });

  test("a pull request without an issue has its own name and steps, and leads to GitHub", async (t) => {
    const url = "https://github.com/x/y/pull/9";
    const { stages: { triage, ...stages } } = reviewed();
    triage.result.answer.work = "feature";
    const { texts, run, until } = await open(t, { data: { stages: { triage, ...stages }, key: "MISC-9",
      title: "[Misc] Simplify", taken: { noIssue: true, repository: "x/y", number: 9, url } } });
    await until(() => document.querySelector("#key").textContent !== "");
    assert.deepEqual(await run(() => [document.querySelector("#key").textContent, document.querySelector("#key").href]),
      ["y 9", url]);
    const names = await texts("#steps *");
    assert.ok(names.some((name) => name.includes("Taken over")) && names.some((name) => name.includes("Checks")));
    assert.ok(!names.some((name) => name.includes("Reproduce")));
    assert.ok(!(await run(() => document.body.textContent)).includes("MISC-9"));
  });

  test("an issue without code goes on the board from what waits, unless it is there", async (t) => {
    const issue = (key, more) => ({ title: `Waits ${key}`, cls: "not-close",
      steps: [{ id: `jira:${key}`, kind: "issue", label: key, url: "https://x.org", what: "no code yet", notes: [] }],
      ...more });
    const mine = (title, more) => ({ ...waits(PULL), title, theirs: false, ...more });
    const units = [issue("BLOG-7"), issue("BLOG-1"), issue("BLOG-8", { cls: "ready" }), waits(PULL),
      mine("BLOG-9: A fix"), mine("BLOG-10: Add automated test for it"), mine("[Misc] A fix"),
      mine("BLOG-11: Of someone else", { theirs: true })];
    let started;
    const { there, texts, click, run, until } = await open(t, { at: "waiting",
      start: async (...what) => {
        started = what;
      },
      waiting: { read: async () => ({ aside: [], waiting: { at: STARTED, ranked: { routine: [], units } } }) } });
    await there("#waiting .card");
    const offered = () => [...document.querySelectorAll("#waiting .card")]
      .filter((one) => one.textContent.includes("Have the factory f"))
      .map((one) => one.querySelector("h3").textContent);
    await until(() => document.querySelectorAll("#waiting .card").length === 7);
    // The board has it.
    assert.ok(!(await texts("#waiting .card h3")).includes("Waits BLOG-1"));
    assert.deepEqual(await run(offered), ["BLOG-9: A fix", "BLOG-10: Add automated test for it", "A fix",
      "Waits BLOG-7"]);
    await run(() => document.querySelectorAll("#waiting details").forEach((one) => Object.assign(one, { open: true })));
    await click("#waiting .card button", "Have the factory fix it");
    await until(() => /The factory works on it: see the board/.test(document.querySelector("#waiting").textContent));
    assert.deepEqual(started, ["BLOG-7", undefined]);
    await click("#waiting .card button", "Have the factory finish it");
    await until(() => document.querySelector("#waiting").textContent.split("Have the factory finish it").length === 3);
    assert.deepEqual(started, ["BLOG-9", PULL.id]);
  });

  test("only the ticked comments are posted, with the words of the operator", async (t) => {
    const text = (more) => ({ on: PULL.id, to: "", path: "", line: 0, about: "", text: "T", security: false, ...more });
    const work = { ...waits(PULL), costUsd: 1, rounds: [{ said: "Review it", answer: { reply: "Two remarks", next: [],
      texts: [text({ path: "m/A.java", line: 3 }), text({ text: "Second" }), text({ to: "inline-4" }),
        text({ security: true })] } }] };
    let got;
    const next = () => new Promise((resolve) => {
      got = resolve;
    });
    const { there, texts, click, write, run, until } = await open(t, { at: `work/${encodeURIComponent(PULL.id)}`,
      works: { list: async () => [], read: async (id) => ({ id, work }), post: async (body) => got(body),
        say: async (body) => {
          got(body);
          work.rounds.push({ said: body.words });
        } } });
    // The answer comes first, with all that can be asked next.
    await there("#work main:not([hidden]) #work-words");
    assert.deepEqual(await texts("#work main:not([hidden]) button"),
      ["Read the 3 that go out", "The answer", "What it is about", "Finish its code", "Send"]);
    await click("#work button", "Read the 3 that go out");
    const [first, , secret, answer] = await texts("#work .text");
    assert.match(first, /A\.java, line 3/);
    assert.match(answer, /Answer to a comment on y#1/);
    assert.match(secret, /may tell of a vulnerability/);
    await write("#work .text textarea", "Mine");
    await run(() => document.querySelectorAll("#work input[type=checkbox]")[1].click());
    const posted = next();
    await click("#work button", "Post what is ticked");
    assert.deepEqual((await posted).texts, [{ number: 1, text: "Mine" }]);
    // A question takes what they changed with it.
    assert.deepEqual(await texts("#key, #work .steps small"), ["y#1", "Claude answered", "3 to read"]);
    assert.equal(await run(() => document.querySelector("#key").target), "_blank");
    await click("#work button", "Ask Claude for something else");
    await write("#work-words", "Shorter");
    const asked = next();
    await click("#work button", "Send");
    const said = await asked;
    assert.deepEqual([said.words, said.texts.length, said.texts[0].text], ["Shorter", 4, "Mine"]);
    await until(() => !document.querySelector("#work-words"));
  });

  test("a page left open says that something came since, and shows it, and the older text stays", async (t) => {
    const answer = (text) => ({ reply: text, next: [], texts: [{ on: PULL.id, to: "inline-4", path: "", line: 0,
      about: "", text, security: false }] });
    const work = { ...waits(PULL), costUsd: 1, rounds: [{ said: "Review it", answer: answer("Older") }] };
    const shown = [];
    let problem;
    const { there, click, run, until } = await open(t, { at: `work/${encodeURIComponent(PULL.id)}`,
      works: { list: async () => [], read: async (id) => ({ id, work, problem }), post: async (body) => {
        shown.push(body.shown);
        problem = body.shown === work.rounds.length ? undefined : "Nothing was done: something came since";
      } } });
    await there("#work main:not([hidden]) #work-words");
    await click("#work button", "Read the text to post");
    work.rounds.push({ said: "new commits", by: "factory", answer: answer("Newer") });
    await click("#work main:not([hidden]) button", "Post it");
    await until(() => /something came since/.test(document.querySelector("#work main:not([hidden])").innerText));
    await click("#work button", "Read the text to post");
    assert.equal(await run(() => document.querySelector("#work main:not([hidden]) textarea").value), "Newer");
    await click("#work main:not([hidden]) button", "Post it");
    await until(() => !/something came since/.test(document.querySelector("#work").innerText));
    assert.deepEqual(shown, [1, 2]);
  });

  test("what is left comes before what was sent, then the pull request is approved from its page", async (t) => {
    const text = { on: PULL.id, to: "inline-4", path: "", line: 0, about: "", text: "Corrected", security: false };
    const work = { ...waits(PULL), costUsd: 1, code: { on: PULL.id, commit: "C", checks: [], sent: "https://x/c" },
      rounds: [{ said: "Correct it", answer: { reply: "Ready to send", next: [], texts: [text] } }] };
    const approve = { on: PULL.id };
    const asked = [];
    const { there, texts, click, run, until } = await open(t, { at: `work/${encodeURIComponent(PULL.id)}`,
      works: { list: async () => [], read: async (id) => ({ id, work, approve }), post: async () => {
        text.posted = "https://x/t";
      }, approve: async (body) => {
        asked.push(body.id);
        approve.url = "https://x/a";
      } } });
    const shown = "#work main:not([hidden])";
    await there(`${shown} #work-words`);
    assert.deepEqual(await texts(`${shown} .status`), ["✓ The change is sent"]);
    assert.deepEqual(await texts(`${shown} button`), ["Read the text to post", "Approve y#1", "The answer",
      "What it is about", "Is it good to be merged?", "Send"]);
    await click("#work button", "Read the text to post");
    assert.deepEqual(await texts(`${shown} .tabs button`), ["Answers (1)", "The change"]);
    assert.equal(await run(() => document.querySelector("#work main:not([hidden]) textarea").value), "Corrected");
    await click(`${shown} button`, "Post it");
    await until(() => /What went out/.test(document.querySelector("#work main:not([hidden])").innerText));
    await click(`${shown} button`, "Approve y#1");
    await until(() => /You approved y#1/.test(document.querySelector("#work main:not([hidden])").innerText));
    assert.deepEqual(asked, [PULL.id]);
    assert.ok(!(await texts("#work button")).includes("Approve y#1"));
    await click("#work .steps button", "Discussion");
    assert.deepEqual(await texts(`${shown} .status`),
      ["✓ The change is sent", "✓ The text is posted", "✓ You approved y#1"]);
  });

  test("one click does all that Claude prepared for a pull request, as the operator left it", async (t) => {
    const text = (more) => ({ on: PULL.id, to: "", path: "", line: 0, about: "", text: "Good", security: false,
      ...more });
    const work = { ...waits(PULL), costUsd: 1, rounds: [{ said: "Accept it", answer: { reply: "Ready", next: [],
      approve: true, texts: [text(), text({ description: true, text: "New" })] } }] };
    let sent;
    const got = new Promise((resolve) => {
      sent = resolve;
    });
    const { there, texts, click, write, until } = await open(t, { at: `work/${encodeURIComponent(PULL.id)}`,
      works: { list: async () => [], read: async (id) => ({ id, work, approve: { on: PULL.id } }),
        post: async (body) => sent(body), patch: async (_, number) =>
          `diff --git a/D.md b/D.md\n--- a/D.md\n+++ b/D.md\n@@ -1 +1 @@\n-Old\n+New ${number}\n` } });
    const shown = "#work main:not([hidden])";
    await there(`${shown} #work-words`);
    await click("#work button", "Read the 2 that go out");
    assert.deepEqual(await texts(`${shown} .tabs button`), ["Comments (1)", "The description"]);
    // The button that does all approves too.
    assert.ok(!(await texts("#work button")).includes("Approve y#1"));
    await click(`${shown} .tabs button`, "The description");
    await until(() => /New 2/.test(document.querySelector("#work main:not([hidden])").innerText));
    await write("#work textarea[rows='12']", "Mine");
    await click(`${shown} button`, "Change the description, post the text and approve");
    const body = await got;
    assert.deepEqual([body.approve, body.texts], [true, [{ number: 1, text: "Good" }, { number: 2, text: "Mine" }]]);
  });

  test("the proposal of an idea is written, changed and posted from its page, then followed", async (t) => {
    const one = { ...spec, about: undefined, thinking: false, waits: true, rounds: [{ files: [], left: [], answer: {
      title: "A digest", understood: "", decided: [], later: [], outOfScope: [], questions: [], spec: "Every day",
      issues: [{ key: "", type: "Bug", title: "Send it", description: "D", after: [], security: false }] } }] };
    const seen = [];
    const { there, click, write, run, until } = await open(t, { at: `spec/${encodeURIComponent(STARTED)}`,
      specs: { read: async () => ({ tokens: {}, canPost: true, specs: [one] }), draft: async (body) => {
        seen.push(body);
        one.proposal = { title: "A digest", category: "", tags: ["proposal"], body: "WDYT?" };
        one.drafts = 1;
      }, post: async (body) => {
        seen.push(body);
        one.forum = { url: "https://forum.xwiki.org/t/a/7", answers: 0, until: "2027-01-06T10:00:00Z" };
      } } });
    await there("#spec .steps button");
    await click("#spec .steps button", "Forum");
    await click("#spec button", "Write the proposal");
    await until(() => /The proposal for the forum/.test(document.querySelector("#spec h2").innerText));
    await write(`[id="${STARTED} proposal 1 title"]`, "Mine");
    await click("#spec button", "Post it on the forum");
    await until(() => /Waiting for the forum/.test(document.querySelector("#spec h2").innerText));
    assert.deepEqual(seen[1].proposal, { title: "Mine", tags: ["proposal"], body: "WDYT?" });
    const says = () => [...document.querySelectorAll("#spec .steps small")].map((one) => one.textContent);
    assert.deepEqual(await run(says), ["Done", "Waiting for the forum", "When you are ready"]);
  });

  test("what a topic agreed is turned into issues from its page", async (t) => {
    const id = "forum:7";
    const work = { id, title: "Digest", costUsd: 1, steps: [{ id, kind: "topic", label: "7", url: "https://x/7",
      what: "answer", notes: [] }], rounds: [{ said: "Who agrees?", answer: { reply: "Ann", next: [], texts: [] } }] };
    const about = { id, title: "Digest", url: "https://x/7", said: [] };
    const asked = [];
    const { there, click, write, until, run } = await open(t, { at: `work/${encodeURIComponent(id)}`,
      works: { list: async () => [], read: async () => ({ id, work }) },
      specs: { read: async () => ({ tokens: {}, specs: [{ ...spec, about }] }), start: async (body) => {
        asked.push(body);
        return STARTED;
      } } });
    await there("#work-words");
    await write("#work-words", "Only the weekly one");
    await click("#work button", "Turn it into issues");
    await until(() => /It comes from Digest/.test(document.querySelector("#spec:not([hidden])")?.innerText));
    assert.deepEqual(asked, [{ about: id, idea: "Only the weekly one" }]);
    assert.equal(await run(() => document.querySelector("#spec main a").href), "https://x/7");
  });

  test("the first thing to do is put aside, and the next one takes its place", async (t) => {
    const entry = (title, age) => ({ title, cls: "ready", age,
      steps: [{ id: title, kind: "pr", label: "a#1", url: "https://x/1", what: "merge", notes: ["A note."] }] });
    let aside = [];
    const { there, texts, click, until } = await open(t, { at: "waiting", waiting: {
      read: async () => ({ aside, waiting: { at: STARTED,
        ranked: { routine: [], units: [entry("One", 5), entry("Two", 9)] } } }),
      put: async (id, back) => {
        aside = back ? [] : [id];
      } } });
    await there(".card.start");
    assert.match((await texts(".card.start"))[0], /^Nobody else waits for you[^]*One\n[^]*Open the pull request/);
    await click(".card.start button", "Not today");
    await until(() => /Two\n/.test(document.querySelector(".card.start")?.innerText));
    assert.deepEqual(aside, ["One"]);
    await click("#aside summary", "");
    await click("#aside button", "Bring back");
    await until(() => /One\n/.test(document.querySelector(".card.start")?.innerText));
  });

  test("the page of a pull request folds what passes and what needs nothing", async (t) => {
    const item = (number, more) => ({ number, title: `T${number}`, kind: "comment", why: "W.", reply: "", evidence: "",
      needsYou: "", ...more });
    const respond = { last: [item(1, { decision: "none" }), item(2, { decision: "decline", sent: "No." }),
      item(3, { decision: "separate", needsYou: "File it?" })], done: undefined,
    pull: { checks: [{ name: "A", state: "green" }, { name: "B", state: "green" }, { name: "C", state: "pending" }] } };
    const { term, there, until, texts } = await open(t, { data: { respond, publish: { url: "https://x/1",
      sent: "a", fix: "a" }, review: { round: 1, approved: { fix: "a" } } } });
    term.step("Watching the pull request: waiting for its checks…");
    await there("#view > details");
    await until(() => /C running/.test(document.querySelector("#view")?.innerText));
    const summaries = "#view > details:not([open]) > summary";
    assert.deepEqual(await texts(summaries), ["✓ 2 checks pass",
      "Nothing for you to do on 2 points, 1 answered under your name"]);
    assert.deepEqual(await texts("#view > h3"), ["3. T3"]);
    // It asks whether these decisions are right, with no reply to send.
    term.ask("BLOG-1: Claude would not change the fix. Is that right?", { y: "yes" }, { view: "respond" });
    await until(() => document.querySelectorAll("#view > h3").length === 3);
  });

  test("a correction that is not on the pull request yet is told in the review, and where it stopped", async (t) => {
    const respond = { pull: { checks: [{ name: "Analyze", state: "red" }] }, done: ["Removed the two words."],
      last: [{ number: 1, title: "Analyze is red", decision: "fix", why: "SonarQube reports an issue." }] };
    const publish = { url: "https://x/1", sent: "old", fix: "old", ended: "" };
    const { term, record, pages, there, until, texts } = await open(t, { data: { respond, publish } });
    term.ask("BLOG-1: approve?", CHOICES, REVIEW);
    await there("#view .known");
    await until(() => /could not be compared/.test(document.querySelector("#view")?.innerText));
    assert.match((await texts("#view"))[0], /Corrected since what is on[^]*Analyze is red[^]*Removed the two words/);
    const git = (...args) => execFileSync("git", ["-C", record.path("checkout"), "-c", "user.name=a",
      "-c", "user.email=a@b", ...args], { stdio: "pipe" });
    mkdirSync(record.path("checkout"));
    git("init", "-q");
    writeFileSync(join(record.path("checkout"), "A.java"), "one\n");
    git("add", ".");
    git("commit", "-qm", "a");
    for (const [name, text] of [["sent", "void a() throws Exception"], ["fix", "void a()"]]) {
      writeFileSync(record.path(`${name}.patch`),
        `diff --git a/A.java b/A.java\n--- a/A.java\n+++ b/A.java\n@@ -1 +1,2 @@\n one\n+${text}\n`);
    }
    // The places to look at are in the whole fix, below, and only there.
    record.data.reviewer = { findings: [], places: ["gone();", "void a()"].map((code) => ({ path: "A.java", code,
      why: code })) };
    await record.save();
    term.ask("BLOG-1: approve?", CHOICES, REVIEW);
    await until(() => document.querySelectorAll("#view pre").length === 2 && document.querySelector(".place"));
    await until(() => document.querySelectorAll(".guide li").length === 1);
    assert.deepEqual(await texts(".place"), ["1void a()"]);
    record.data.review.approved = { fix: "new" };
    pages.open("BLOG-1").end("stopped");
    await until(() => /Corrected here, and not on[^]*throws Exception/
      .test(document.querySelector("#view")?.textContent));
    assert.match((await texts("#view"))[0],
      /what is on the pull request now[^]*is red[^]*Corrected, not sent yet\. Sonar/);
    // Asked by the operator, without any comment; then given up, as the pull request was merged without it.
    const { last } = record.data.respond;
    delete record.data.respond.last;
    await record.save();
    await until(() => !/Corrected, not sent yet/.test(document.querySelector("#view")?.innerText));
    assert.match((await texts("#view"))[0], /Corrected here, and not on/);
    record.data.publish.ended = "merged";
    await record.save();
    await until(() => !/Corrected here/.test(document.querySelector("#view")?.innerText));
    Object.assign(record.data, { respond: { ...record.data.respond, last } });
    record.data.publish.ended = "";
    Object.assign(record.data.publish, { sent: "new", fix: "new" });
    await record.save();
    await until(() => /Nothing for you to do on 1 point/.test(document.querySelector("#view")?.innerText));
    assert.doesNotMatch((await texts("#view"))[0], /not on the pull request yet|not sent yet/);
  });

  test("a finding is in the box of what becomes of it, with what the operator can do", async (t) => {
    const one = (number, more) => ({ number, kind: "bug", title: `Bug ${number}`, issues: [], where: "program",
      correctable: true, check: { verdict: "confirmed" }, ...more });
    const review = { started: STARTED, runs: [], costUsd: 1, findings: [one(1),
      one(2, { correction: { stopped: "no proof" } }), one(3, { correction: { url: "https://x/3", dropped: true } }),
      one(6, { correction: { dropped: true, corrected: true } }),
      one(4, { correction: { url: "https://x/4" } }), one(5, { check: { verdict: "refuted" } }),
      one(7, { correction: { stopped: "no answer", ready: { texts: { body: "B" } } } })] };
    const asked = [];
    const { there, texts, click } = await open(t, { at: "past", report: async () => ({}), learn: quiet,
      learned: async () => ({ auto: true, waiting: [], done: [review] }), correct: async (what) => asked.push(what) });
    await there("#learned .counts");
    assert.deepEqual((await texts("#learned .counts button")).map((text) => text.replace(/\s+/g, " ")),
      ["2 Waits for you", "1 Pull request opened", "1 The factory will correct it", "1 Corrected", "1 Left out"]);
    assert.match((await texts("#state-you .card"))[0], /Bug 2[^]*stopped: no proof[^]*Try again[^]*Leave it out/);
    assert.match((await texts("#state-you .card"))[1], /Bug 7[^]*could not be opened: no answer[^]*Open its pull req/);
    assert.match((await texts("#state-opened .card"))[0], /Bug 4[^]*done once you merge or close it/);
    await click("#state-you button", "corrected already");
    await click("#state-you button", "Leave it out");
    while (asked.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
    const it = { started: STARTED, number: 2, drop: true };
    assert.deepEqual(asked, [{ ...it, corrected: true }, it]);
  });

  const IDEA = { started: "2027-01-01T10-00-00Z", idea: "Dark mode", repository: "x/y", key: "BLOG", costUsd: 1,
    created: [], waits: true, thinking: false,
    about: { id: "forum:7", title: "Dark mode", url: "https://forum.xwiki.org/t/a/7", said: [] },
    forum: { url: "https://forum.xwiki.org/t/a/7", answers: 0, until: "2999-01-01T00:00:00Z" },
    rounds: [{ files: [], left: [], answer: { title: "Dark mode", understood: "U", decided: [], later: [],
      outOfScope: [], spec: "The spec", questions: [], issues: [] } }] };
  const QUESTION = { title: "Ann asks for a switch. Add it?", text: "", why: "",
    options: ["Yes", "No"].map((name) => ({ name, text: "", file: "" })) };
  /** The idea once an answer on the forum left something to decide. */
  const ASKED = { ...IDEA, forum: { url: IDEA.forum.url, answers: 1 }, rounds: [
    { ...IDEA.rounds[0], replies: { choices: [], note: "N", fromForum: true } },
    { files: [], left: [], answer: { ...IDEA.rounds[0].answer, spec: "", questions: [QUESTION] } }] };

  test("an idea that comes back to the operator shows it where they look, without a reload", async (t) => {
    for (const [at, root] of [["", "#runs"], [`spec/${IDEA.started}`, "#spec"]]) {
      let idea = IDEA;
      const { there, pages, until, run, texts } = await open(t, { at,
        specs: { read: async () => ({ specs: [idea], tokens: {}, canPost: true }) },
        waiting: { read: async () => ({}), update() {}, put() {} } });
      await there(`${root} h2`);
      await until((one) => /Waiting for the forum/.test(document.querySelector(one).innerText), root);
      // What is already shown is not drawn again.
      await run((one) => {
        document.querySelector(one).firstElementChild.dataset.old = "yes";
      }, root);
      pages.changed();
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(await run((one) => document.querySelector(one).firstElementChild.dataset.old, root), "yes");
      idea = ASKED;
      pages.changed();
      await until((one) => !document.querySelector(one).firstElementChild.dataset.old, root);
      if (at) assert.match((await texts(root))[0], /Ann asks for a switch/);
      else {
        assert.deepEqual(await texts("#runs > h2.alert"), ["1 card waits for you"]);
        assert.equal(await run(() => document.title), "● 1 waiting for you");
      }
    }
  });

  test("what is written and not sent is still there after the factory restarts, from any page", async (t) => {
    const addressFile = join(mkdtempSync(join(chrome.folder, "address-")), "address.json");
    const root = mkdtempSync(join(chrome.folder, "run-"));
    const start = async () => {
      const pages = await openPages({ start: quiet, log() {}, tell: quiet, show: quiet, addressFile });
      for (const key of ["BLOG-1", "BLOG-2"]) {
        const record = await openRecord(key, root);
        Object.assign(record.data, reviewed());
        writeFileSync(record.path("fix.patch"), "");
        const { term } = pages.open(key);
        term.follow(record);
        term.ask(`${key}: review the fix`, { ...CHOICES, d: "discuss" },
          { ...REVIEW, write: { choice: "d", take() {} } });
      }
      return pages;
    };
    let pages = await start();
    const { run, until, type, close } = await chrome.open(`${pages.url}#BLOG-1`);
    t.after(async () => {
      await close();
      await pages.close();
    });
    const discuss = () => until(() => {
      const button = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Discuss");
      button?.click();
      return Boolean(button);
    });
    const go = (hash, text = `← The board${hash}`) => run((to) => {
      location.hash = to;
    }, hash).then(() => until((words) => document.body.innerText.includes(words), text));
    await discuss();
    await until(() => document.activeElement?.id === "message");
    await type("A long message");
    await go("BLOG-2");
    await go("", "cards wait for you");
    await run(() => {
      window.isOld = true;
    });
    await pages.close();
    pages = await start();
    await until(() => !window.isOld && /cards wait for you/.test(document.body.innerText));
    await go("BLOG-1");
    await until(() => document.querySelector("#message")?.value === "A long message");
  });
});
