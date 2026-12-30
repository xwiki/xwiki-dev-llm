import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { openPages } from "../../factory/lib/page.mjs";
import {
  agreedBefore, answerSpec, closeSpec, createFromSpec, isClaudes, isFinished, newSpec, pastSpecs, problemWithSpec,
  readSpecs, reopenSpec, specFile, startFromSpec, thinkSpec,
} from "../../factory/lib/spec.mjs";
import { chosen } from "../../factory/web/spec.js";

const config = { repositories: { BLOG: "x/application-blog" }, spec: { model: "m", budgetUsd: 5, minutes: 1 } };
const option = (name, file = "") => ({ name, text: "It costs little", file });
const question = (title, ...options) => ({ title, text: "?", why: "It is simple", options });
const issue = (title, more = {}) =>
  ({ type: "Bug", title, description: "D", affects: [], components: [], security: false, key: "", after: [], ...more });
const answer = (more = {}) => ({ title: "Digest", understood: "A digest", decided: [], questions: [], later: [],
  outOfScope: [], spec: "", issues: [], ...more });
const asks = (...questions) => answer({ questions });
const written = (...issues) => answer({ spec: "# The digest", issues });
const TWO = question("How often?", option("Every day", "daily.png"), option("Every week"));
const shown = (files) => ({ files, left: [] });

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-spec-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** What a spec does outside, where each session gives the next of `answers`, and shows the next of `made`. */
function world(answers, { made = [], token = true } = {}) {
  const seen = { asked: [], sent: [], restored: [], created: [], links: [], sandboxes: 0 };
  return { seen, root, now: () => Date.parse("2026-12-27T10:00:00Z"), canCorrect: () => token,
    checkout: async (_, folder) => {
      mkdirSync(folder);
      return "url";
    },
    findTarget: async (where) => {
      const found = { BLOG: { key: "BLOG", repository: "x/application-blog" },
        "x/application-blog": { key: "BLOG", repository: "x/application-blog" },
        "x/tool": { key: "", repository: "x/tool" } }[where];
      if (!found) throw new Error(`No repository for ${where}`);
      return found;
    },
    listRepositories: async () => [{ name: "x/application-blog", about: "A blog" }, { name: "x/tool", about: "" }],
    readProject: async () => ({ versions: ["1.0"], components: [] }),
    openTitles: async () => ["BLOG-9: Known already"],
    prepare: async () => {
      seen.sandboxes += 1;
    },
    removeSandbox: async () => {
      seen.sandboxes -= 1;
    },
    sendFiles: async (_, files) => seen.sent.push(Object.keys(files)),
    takeFiles: async () => shown(made.shift() ?? {}),
    saveSession: async (_, id) => Buffer.from(`archive of ${id}`),
    restoreSession: async (_, archive) => seen.restored.push(archive.toString()),
    runSession: async (_, asked) => {
      seen.asked.push(asked);
      const given = answers.shift();
      if (given instanceof Error) return { status: "failed", detail: given.message, log: "", costUsd: 1 };
      // The cost of a session counts from its beginning.
      return { id: "s", status: "done", costUsd: seen.asked.length * 2, log: "log", answer: given };
    },
    createIssue: async (project, { title }) => {
      seen.created.push(title);
      return `${project}-${50 + seen.created.length}`;
    },
    correctIssue: async (key, [{ relation, key: other }]) => seen.links.push(`${key} ${relation} ${other}`),
  };
}
const begin = async (outside) => {
  const started = await newSpec({ root, config, where: "BLOG", idea: " A digest by mail " }, outside);
  return { started, think: () => thinkSpec({ root, config, started }, outside) };
};

test("questions are asked in rounds by one session, until the spec is written", async () => {
  const outside = world([asks(TWO), written(issue("One"))], { made: [{ "daily.png": Buffer.from("P") }] });
  const { started, think } = await begin(outside);
  assert.equal(isClaudes((await readSpecs(root))[0]), true);
  await think();
  const [spec] = await readSpecs(root);
  assert.deepEqual([spec.idea, spec.rounds.length, spec.rounds[0].files, spec.costUsd, isClaudes(spec)],
    ["A digest by mail", 1, ["daily.png"], 2, false]);
  assert.match(outside.seen.asked[0].prompt, /BLOG-9: Known already[^]*A digest by mail/);
  assert.equal(outside.seen.asked[0].budgetUsd, 5);
  // Nothing to do before the operator answers.
  await think();
  assert.equal(outside.seen.asked.length, 1);

  await answerSpec(root, { started, choices: [{ option: 1, text: "on Monday" }], note: "Not for guests" });
  await think();
  const [first, second] = outside.seen.asked;
  assert.deepEqual([first.resume, second.resume, second.budgetUsd], [undefined, "s", 7]);
  assert.match(second.prompt, /How often\?: Every week\. on Monday\n\nNot for guests/);
  assert.doesNotMatch(second.prompt, /Known already/);
  assert.deepEqual([outside.seen.restored, outside.seen.sent], [["archive of s"], [[], ["daily.png"]]]);
  const [end] = await readSpecs(root);
  assert.deepEqual([end.rounds[1].answer.spec, end.costUsd, outside.seen.sandboxes], ["# The digest", 4, 0]);
  assert.equal(existsSync(join(root, "specs", "2026-12-27T10-00-00-000Z", "checkout")), false);
});

const nowhere = async (outside) => {
  const started = await newSpec({ root, config, where: " ", idea: "A digest by mail" }, outside);
  return { started, think: () => thinkSpec({ root, config, started }, outside) };
};
const place = (name) => ({ name, why: "It has the posts" });

test("Claude finds the repository of a spec that names none, then works in it", async () => {
  const outside = world([{ sure: true, repositories: [place("x/other")] },
    { sure: true, repositories: [place("x/application-blog")] }, written()]);
  const spec = await (await nowhere(outside)).think();
  assert.match(outside.seen.asked[1].prompt, /not in `repositories`: x\/other/);
  assert.deepEqual([spec.repository, spec.key, spec.rounds.length, spec.stopped], ["x/application-blog", "BLOG", 1,
    undefined]);
  assert.match(outside.seen.asked[2].prompt, /"repository": "x\/application-blog"/);
});

test("the operator chooses when it could go in several repositories, and can correct a wrong name", async () => {
  const outside = world([{ sure: false, repositories: [place("x/application-blog"), place("x/tool")] }, written()]);
  const { started, think } = await nowhere(outside);
  const { rounds: [{ answer: { questions: [asked] } }] } = await think();
  assert.deepEqual(asked.options.map(({ name }) => name), ["x/application-blog", "x/tool"]);
  await answerSpec(root, { started, choices: [{ text: "x/typo" }] });
  const again = await think();
  assert.deepEqual([again.stopped, isClaudes(again), again.repository], ["No repository for x/typo", false, undefined]);
  await answerSpec(root, { started, choices: [{ option: 1, text: "It is only for me" }] });
  const spec = await think();
  assert.deepEqual([spec.repository, spec.key, spec.rounds.length], ["x/tool", "", 2]);
  assert.match(outside.seen.asked[1].prompt, /It is only for me/);
  // XWiki has no tracker for it.
  assert.doesNotMatch(outside.seen.asked[1].prompt, /"project"|Known already/);
  await assert.rejects(createFromSpec(root, { started, issues: [{ number: 1 }] }, outside), /no project/);
});

test("without its session, Claude goes on from what was decided", async () => {
  const outside = world([asks(TWO), written()], { made: [{ "daily.png": Buffer.from("P") }] });
  const { started, think } = await begin(outside);
  await think();
  await answerSpec(root, { started, choices: [{ option: 0 }] });
  rmSync(join(root, "specs", "2026-12-27T10-00-00-000Z", "session.tar"));
  await think();
  const { prompt, resume, budgetUsd } = outside.seen.asked[1];
  assert.deepEqual([resume, budgetUsd], [undefined, 5]);
  assert.match(prompt, /"before"[^]*A digest by mail[^]*How often\?: Every day/);
});

test("a session that cannot be kept does not cost its answer", async () => {
  const outside = world([asks(TWO), written()], { made: [{ "daily.png": Buffer.from("P") }] });
  outside.saveSession = async () => {
    throw new Error("No room");
  };
  const { started, think } = await begin(outside);
  assert.deepEqual([(await think()).stopped, (await readSpecs(root))[0].rounds.length], [undefined, 1]);
  await answerSpec(root, { started, choices: [{ option: 0 }] });
  await think();
  assert.equal(outside.seen.asked[1].resume, undefined);
});

test("a round that fails can be done again, and what it cost counts", async () => {
  const outside = world([new Error("cut"), asks(question("A?", option("1"), option("2")))]);
  const { think } = await begin(outside);
  assert.match((await think()).stopped, /cut/);
  const [stopped] = await readSpecs(root);
  assert.deepEqual([stopped.rounds.length, stopped.costUsd, isClaudes(stopped)], [0, 1, true]);
  const again = await think();
  assert.deepEqual([again.stopped, again.rounds.length], [undefined, 1]);
});

test("a session that fails twice is left, and the spec goes on from what was decided", async () => {
  const outside = world([asks(question("A?", option("1"), option("2"))), new Error("cut"), new Error("cut"),
    written()]);
  const { started, think } = await begin(outside);
  await think();
  await answerSpec(root, { started, choices: [{ option: 0 }] });
  for (const stopped of [/cut/, /cut/, /^$/]) assert.match((await think()).stopped ?? "", stopped);
  assert.deepEqual(outside.seen.asked.map(({ resume }) => resume), [undefined, "s", "s", undefined]);
});

test("an answer that cannot be shown or created goes back to the session", () => {
  const project = { versions: ["1.0"], components: [] };
  const problem = (one, files = []) => problemWithSpec(one, { project, files });
  assert.match(problem(answer()), /never both/);
  assert.match(problem({ ...asks(TWO), spec: "S" }), /never both/);
  assert.match(problem({ ...asks(TWO), issues: [issue("One")] }, ["daily.png"]), /come with the spec/);
  assert.match(problem(asks(question("Sure?", option("Yes")))), /less than two options: Sure\?/);
  assert.match(problem(asks(TWO)), /no such file .*daily\.png/);
  assert.equal(problem(asks(TWO), ["daily.png"]), undefined);
  assert.match(problem(written(issue("One"), issue("Two", { after: [2] }))), /`after` of the issue 2/);
  assert.match(problem(written(issue("One", { affects: ["9"] }))), /no such released version/);
  assert.equal(problem(written(issue("One"), issue("Two", { after: [1] }))), undefined);
});

test("an answer needs a choice or words, and is taken once", async () => {
  const outside = world([asks(question("A?", option("1"), option("2")))]);
  const { started, think } = await begin(outside);
  await assert.rejects(answerSpec(root, { started, note: "Hello" }), /nothing to answer/);
  await think();
  await assert.rejects(answerSpec(root, { started, choices: [{ text: " " }], note: "" }), /Answer something/);
  await answerSpec(root, { started, choices: [{ option: 0 }] });
  await assert.rejects(answerSpec(root, { started, choices: [{ option: 1 }] }), /nothing to answer/);
});

test("issues are created once, with the texts of the operator and a link to those they need", async () => {
  const outside = world([written(issue("One"), issue("Two", { after: [1] }), issue("Hole", { security: true }),
    issue("Four", { after: [1, 2] }))]);
  const { started, think } = await begin(outside);
  await think();
  assert.deepEqual(await createFromSpec(root, { started, issues: [{ number: 2, title: "Two\nbetter" }] }, outside),
    ["BLOG-51"]);
  assert.deepEqual(outside.seen.links, []);
  await createFromSpec(root, { started, issues: [{ number: 4 }, { number: 1 }, { number: 2 }] }, outside);
  assert.deepEqual(outside.seen.created, ["Two better", "One", "Four"]);
  assert.equal(await isFinished(root, started), false, "one is left to create");
  assert.deepEqual(outside.seen.links,
    ["BLOG-51 depends on BLOG-52", "BLOG-53 depends on BLOG-52", "BLOG-53 depends on BLOG-51"]);
  await assert.rejects(createFromSpec(root, { started, issues: [{ number: 3 }] }, outside), /restricted issue/);
  await assert.rejects(createFromSpec(root, { started, issues: [{ number: 9 }] }, outside), /no such issue/);
  await assert.rejects(createFromSpec(root, { started, issues: [{ number: 1 }] }, world([], { token: false })),
    /is not set/);
});

test("a change too small for an issue starts without one, and no tracker gets a link to it", async () => {
  const outside = world([written(issue("Drop the unused key", { misc: true }), issue("Two", { after: [1] }),
    issue("Hole", { misc: true, security: true }))]);
  const { started, think } = await begin(outside);
  await think();
  const begun = [];
  const start = (number, problem) => startFromSpec(root, { started, issues: [{ number, description: "Mine" }] },
    { now: () => 1_800_000_000_000, begin: async (...run) => {
      assert.ok(await agreedBefore(root, run[0]), "the run finds what was agreed");
      begun.push(run);
      return problem;
    } });
  await assert.rejects(start(1, "5 issues are under way"), /5 issues/);
  assert.equal(await agreedBefore(root, begun[0][0]), undefined);
  const key = await start(1);
  assert.deepEqual(begun[1], ["MISC-1800000000", { repository: "x/application-blog",
    title: "[Misc] Drop the unused key", body: "Mine" }]);
  assert.equal(key, await start(1), "it starts once");
  assert.equal(begun.length, 2);
  assert.ok(await agreedBefore(root, key));
  await createFromSpec(root, { started, issues: [{ number: 2 }] }, outside);
  assert.deepEqual(outside.seen.links, []);
  await assert.rejects(start(2), /no such change/);
  await assert.rejects(start(3), /vulnerability/);
});

test("the issue that a spec created keeps what was agreed, once the spec is closed too", async () => {
  const outside = world([asks(question("How often?", option("Daily"), option("Weekly"))), written(issue("One"))]);
  const { started, think } = await begin(outside);
  await think();
  await answerSpec(root, { started, choices: [{ option: 1, text: "On Monday" }], note: "Keep it small" });
  await think();
  assert.equal(await agreedBefore(root, "BLOG-51"), undefined);
  const [key] = await createFromSpec(root, { started, issues: [{ number: 1 }] }, outside);
  assert.equal(await isFinished(root, started), true);
  await closeSpec(root, { started });
  assert.deepEqual((await pastSpecs(root)).map(({ done, created }) => [done, created]), [[true, [key]]]);
  const { idea, decided, answers } = await agreedBefore(root, key);
  const kept = JSON.parse(readFileSync(join(root, "specs", started.replace(/[:.]/g, "-"), "spec.json"), "utf8"));
  assert.equal(idea, kept.idea);
  assert.deepEqual(decided, kept.rounds.at(-1).answer.decided);
  assert.deepEqual(answers, ["- How often?: Weekly. On Monday\n\nKeep it small"]);
});

test("an idea that comes from a topic starts from what was said there, then gets what is new", async () => {
  const outside = world([asks(TWO), written(issue("One"))], { made: [{ "daily.png": Buffer.from("P") }] });
  const posts = [{ number: 1, author: "ann", text: "A digest?" }];
  outside.readEntry = async (id) => ({ id, kind: "topic", title: "Digest", posts: [...posts] });
  const about = { id: "forum:7", title: "Digest", url: "https://forum/7",
    said: [{ operator: "Who agrees?", claude: "Ann and Bob" }] };
  const started = await newSpec({ root, config, where: "BLOG", idea: "Do it", about }, outside);
  const think = () => thinkSpec({ root, config, started }, outside);
  await think();
  assert.match(outside.seen.asked[0].prompt, /"startedFrom": [^]*A digest\?[^]*Ann and Bob/);
  posts.push({ number: 2, author: "bob", text: "Weekly is enough" });
  await answerSpec(root, { started, choices: [{ option: 0 }] });
  await think();
  assert.match(outside.seen.asked[1].prompt, /Others wrote in the topic since:[^]*Weekly is enough/);
  assert.doesNotMatch(outside.seen.asked[1].prompt, /A digest\?/);
  const [key] = await createFromSpec(root, { started, issues: [{ number: 1 }] }, outside);
  assert.deepEqual((await agreedBefore(root, key)).about, { title: "Digest", url: "https://forum/7" });
});

test("a spec that is written again keeps the issues that are created, wherever they are in it", async () => {
  const outside = world([written(issue("One"), issue("Two"), issue("Three", { after: [1] })), asks(TWO),
    written(issue("New"), issue("One", { key: "BLOG-51" }), issue("Four", { after: [1, 2] }))],
  { made: [{}, { "daily.png": Buffer.from("P") }] });
  const { started, think } = await begin(outside);
  await think();
  await createFromSpec(root, { started, issues: [{ number: 1 }] }, outside);
  await answerSpec(root, { started, note: "Drop the second" });
  await think();
  assert.match(outside.seen.asked[1].prompt, /These issues are created: BLOG-51 \(One\)\./);
  await answerSpec(root, { started, choices: [{ option: 0 }] });
  // Its session is lost: the next one gets the spec that was written before the questions.
  rmSync(join(root, "specs", "2026-12-27T10-00-00-000Z", "session.tar"));
  await think();
  assert.match(outside.seen.asked[2].prompt, /# The digest[^]*"title": "Three"/);
  assert.deepEqual(await createFromSpec(root, { started, issues: [{ number: 1 }, { number: 3 }] }, outside),
    ["BLOG-52", "BLOG-53"]);
  assert.deepEqual(outside.seen.links, ["BLOG-53 depends on BLOG-52", "BLOG-53 depends on BLOG-51"]);
  const wrong = (...issues) => problemWithSpec(written(...issues), { project: { versions: [], components: [] },
    files: [], created: [{ key: "BLOG-51", title: "One" }] });
  assert.match(wrong(issue("New")), /`key` must be there once .*BLOG-51 \(One\)/);
  assert.match(wrong(issue("One", { key: "BLOG-51" }), issue("One", { key: "BLOG-51" })), /must be there once/);
  assert.equal(wrong(issue("One", { key: "BLOG-51" })), undefined);
});

test("an issue that was created stays so when its link fails", async () => {
  const outside = world([written(issue("One"), issue("Two", { after: [1] }))]);
  const { started, think } = await begin(outside);
  await think();
  outside.correctIssue = async () => {
    throw new Error("JIRA is off");
  };
  await createFromSpec(root, { started, issues: [{ number: 1 }, { number: 2 }] }, outside);
  const [{ created, unlinked }] = await readSpecs(root);
  assert.deepEqual(created.map(({ key }) => key), ["BLOG-51", "BLOG-52"]);
  assert.match(unlinked[0], /BLOG-52 depends on BLOG-51.*JIRA is off/);
  // Its card has to stay, for the operator to add the link.
  assert.equal(await isFinished(root, started), false);
});

test("only the files of a spec are given to the browser, and a closed one is no longer shown", async () => {
  const outside = world([asks(TWO), written()], { made: [{ "daily.png": Buffer.from("P") }] });
  const { started, think } = await begin(outside);
  await think();
  assert.equal(await specFile(root, { of: started, name: "spec.md" }), undefined);
  const { content, headers } = await specFile(root, { of: started, at: "0", name: "daily.png" });
  assert.deepEqual([content.toString(), headers["Content-Type"]], ["P", "image/png"]);
  assert.equal(await specFile(root, { of: started, at: "0", name: "../spec.json" }), undefined);
  assert.equal(await specFile(root, { of: "../../x", at: "0", name: "daily.png" }), undefined);
  await answerSpec(root, { started, note: "Go" });
  await think();
  assert.equal((await specFile(root, { of: started })).content.toString(), "# The digest");
  await closeSpec(root, { started, reason: "Nobody\nneeds it" }, () => Date.parse("2026-12-30T10:00:00Z"));
  assert.deepEqual(await readSpecs(root), []);
  const [past] = await pastSpecs(root);
  assert.deepEqual([past.started, past.reason, past.at, past.created, past.done],
    [started, "Nobody needs it", "2026-12-30T10:00:00.000Z", [], false]);
  assert.match(readFileSync(join(root, "specs", "2026-12-27T10-00-00-000Z", "spec.json"), "utf8"), /digest/);
  await reopenSpec(root, { started });
  assert.deepEqual([await pastSpecs(root), (await readSpecs(root)).map(({ reason }) => reason)], [[], [undefined]]);
});

test("the page starts a spec, shows its questions with their files, and sends the answers", async () => {
  const outside = world([asks(TWO)], { made: [{ "daily.png": Buffer.from("P") }] });
  const taken = [];
  const specs = { start: async (asked) => {
    const started = await newSpec({ root, config, ...asked }, outside);
    await thinkSpec({ root, config, started }, outside);
    return started;
  }, answer: async (asked) => taken.push(asked), file: (of) => specFile(root, of),
  read: async () => ({ specs: (await readSpecs(root)).map((one) => ({ ...one, waits: !isClaudes(one) })) }) };
  const waiting = { read: async () => ({}) };
  const pages = await openPages({ specs, waiting, log: () => {}, tell: async () => {}, show: async () => {} });
  const post = (name, body) => fetch(`${pages.url}${name}`, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: new URL(pages.url).origin } });
  const get = async (name) => (await fetch(`${pages.url}${name}`)).json();
  try {
    const named = await (await post("spec-start", { where: "BLOG", idea: "A digest" })).text();
    const { specs: [{ started, rounds }] } = await get("specs");
    assert.equal(named, started);
    assert.equal(rounds[0].answer.questions[0].title, "How often?");
    const file = (name) => fetch(`${pages.url}spec-file?${new URLSearchParams({ of: started, at: 0, name })}`);
    assert.equal(await (await file("daily.png")).text(), "P");
    assert.equal((await file("no.png")).status, 404);
    // It is in what waits for the operator.
    assert.deepEqual((await get("waiting")).specs.map((one) => one.started), [started]);
    await post("spec-answer", { started, choices: [{ option: 0 }] });
    assert.deepEqual(taken, [{ started, choices: [{ option: 0 }] }]);
    assert.equal((await fetch(`${pages.url}spec.js`)).status, 200);
  } finally {
    await pages.close?.();
  }
});

test("a spec needs words and a project that has a repository", async () => {
  await assert.rejects(newSpec({ root, config, where: "BLOG", idea: " " }, world([])), /what you want/);
  await assert.rejects(newSpec({ root, config, where: "NONE", idea: "A" }, world([])), /No repository/);
  await assert.rejects(thinkSpec({ root, config, started: "../x" }, world([])), /no such spec/);
});

test("the page says what was answered in a few words", () => {
  assert.deepEqual([chosen(TWO, { option: 1, text: "Mondays" }), chosen(TWO, { text: "" }), chosen(TWO)],
    ["Every week. Mondays", "No answer", "No answer"]);
});
