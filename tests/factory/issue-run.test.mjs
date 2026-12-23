import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { runIssue } from "../../factory/lib/issue-run.mjs";

const KEY = "BLOG-272";
const NPM = { site: "registry.npmjs.org:443", kind: "ask", methods: ["POST"], paths: ["/x"], requests: 1 };
const CHROME = { site: "www.google.com:443", kind: "noise", methods: ["POST"], paths: ["/"], requests: 9 };
const MAC = { site: "localhost:9999", kind: "never", methods: [], paths: [], requests: 1 };
const DONE = {
  outcome: "done",
  problem: "Wrong parent",
  fix: "One line",
  proof: "A page test",
  watchOut: ["Another test must change"],
  stillApplies: { answer: true, evidence: "CategoriesCode.xml:120" },
  agreement: { needed: false, exists: false, why: "plain bug", link: "" },
  failingCheck: { possible: true, how: "page test", needsUiTest: false },
  tier: { level: "low", why: "one page" },
  needsAccess: [],
};
const BLOCKED = {
  ...DONE, outcome: "blocked", needsAccess: [{ site: "https://registry.npmjs.org", why: "install it" }],
};

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-run-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const saved = () => JSON.parse(readFileSync(join(root, "runs", KEY, "run.json"), "utf8"));

/** A run where each session gives the next of `sessions`, and the operator the next of `answers`. */
function play({ sessions = [], answers = [], issue = {}, pullRequests = [], config = {} } = {}) {
  const seen = { prompts: [], allowed: [], always: [], questions: [], said: [], removed: 0, prepared: 0, options: [] };
  let refusals = [];
  let clock = 0;
  const outside = {
    root,
    now: () => clock,
    readConfig: async () => ({
      template: "t",
      repositories: { BLOG: "xwiki-contrib/application-blog" },
      run: { budgetUsd: 25, activeMinutes: 180 },
      stages: { triage: { model: "m", budgetUsd: 3, minutes: 20 } },
      allowedAccess: [],
      ...config,
    }),
    allowAlways: async (entry) => seen.always.push(entry.site),
    readIssue: async () => issue && { key: KEY, title: "A bug", status: "Open", ...issue },
    openPullRequests: async () => pullRequests,
    checkout: async () => "https://github.com/xwiki-contrib/application-blog.git",
    prepare: async () => {
      seen.prepared += 1;
      refusals = [{ ...NPM, site: "from-the-isolation-check.org:443" }];
    },
    takeRefusals: async () => refusals.splice(0),
    allowAccess: async (name, { site }) => seen.allowed.push(site),
    removeSandbox: async () => {
      seen.removed += 1;
    },
    runSession: async (name, options) => {
      seen.prompts.push(options.prompt);
      seen.options.push(options);
      const next = sessions.shift();
      if (next instanceof Error) throw next;
      refusals = next.refusals ?? [];
      clock += next.ms ?? 60_000;
      return { id: "s1", status: "done", costUsd: 1, log: "", ...next };
    },
  };
  const term = {
    say: (text) => seen.said.push(text),
    title: (text) => seen.said.push(text),
    field: (label, text) => seen.said.push(`${label}: ${text}`),
    item: (text) => seen.said.push(text),
    block: (text) => seen.said.push(text),
    line: async () => answers.shift(),
    ask: async (title) => {
      seen.questions.push(title);
      return answers.shift();
    },
  };
  return { seen, go: (options) => runIssue(KEY, term, options, outside) };
}

test("an accepted issue is asked about once, and its sandbox is removed", async () => {
  const { seen, go } = play({ sessions: [{ answer: DONE }], answers: ["a"] });
  assert.equal(await go(), 0);
  assert.equal(saved().outcome.state, "accepted");
  assert.deepEqual(seen.questions, ["BLOG-272: may the factory take this issue?"]);
  assert.equal(seen.removed, 1);
  assert.equal(await go(), 0);
  assert.equal(seen.questions.length, 1);
});

test("with nobody to answer, the run waits, and asks again without a new session", async () => {
  const first = play({ sessions: [{ answer: DONE }] });
  assert.equal(await first.go(), 3);
  assert.equal(saved().outcome, undefined);
  const second = play({ answers: ["r", "too vague"] });
  assert.equal(await second.go(), 0);
  assert.equal(second.seen.prepared, 0);
  assert.deepEqual(saved().outcome, { state: "refused", by: "operator", reason: "too vague" });
});

test("the evidence is shown on demand only, and kept as a page", async () => {
  const { seen, go } = play({ sessions: [{ answer: DONE }], answers: ["d", "a"] });
  assert.equal(await go(), 0);
  const asked = seen.said.indexOf("Another test must change");
  assert.ok(asked > 0 && seen.said.indexOf("CategoriesCode.xml:120") > asked);
  assert.equal(seen.questions.length, 2);
  assert.match(readFileSync(join(root, "runs", KEY, "triage.md"), "utf8"), /CategoriesCode\.xml:120/);
  const short = play({ sessions: [{ answer: DONE }], answers: ["a"] });
  await short.go({ restart: true });
  assert.ok(!short.seen.said.includes("CategoriesCode.xml:120"));
});

test("facts refuse an issue before any session", async () => {
  for (const [options, reason] of [
    [{ issue: null }, /does not exist or is restricted/],
    [{ issue: { restricted: true } }, /restricted/],
    [{ issue: { status: "Closed" } }, /Closed/],
    [{ issue: { assignee: "someone" } }, /assigned to someone/],
    [{ pullRequests: ["https://github.com/x/y/pull/1"] }, /pull\/1/],
  ]) {
    const { seen, go } = play(options);
    assert.equal(await go({ restart: true }), 0);
    assert.match(saved().outcome.reason, reason);
    assert.equal(seen.prepared, 0);
  }
});

test("the script refuses what this version does not take, whatever the session concludes", async () => {
  for (const [change, reason] of [
    [{ tier: { level: "high", why: "API" } }, /high risk/],
    [{ failingCheck: { possible: true, how: "browser", needsUiTest: true } }, /UI test/],
    [{ failingCheck: { possible: false, how: "none", needsUiTest: false } }, /No check/],
    [{ stillApplies: { answer: false, evidence: "fixed" } }, /no longer applies/],
    [{ agreement: { needed: true, exists: true, why: "API", link: "" } }, /agreement first/],
  ]) {
    const { seen, go } = play({ sessions: [{ answer: { ...DONE, ...change } }] });
    assert.equal(await go({ restart: true }), 0);
    assert.match(saved().outcome.reason, reason);
    assert.deepEqual(seen.questions, []);
  }
});

test("a blocked stage goes on in the same session once the site is allowed", async () => {
  const { seen, go } = play({
    sessions: [{ answer: BLOCKED, refusals: [NPM, CHROME, MAC] }, { answer: DONE, costUsd: 1.5 }],
    answers: ["o", "a"],
  });
  assert.equal(await go(), 0);
  assert.deepEqual(seen.allowed, [NPM.site]);
  assert.deepEqual(seen.always, []);
  assert.equal(seen.options[1].resume, "s1");
  assert.match(seen.prompts[1], /Now open: registry\.npmjs\.org:443 POST/);
  assert.equal(seen.prepared, 1);
  assert.deepEqual(seen.questions,
    ["BLOG-272: allow access to registry.npmjs.org?", "BLOG-272: may the factory take this issue?"]);
  assert.ok(seen.said.includes('It says: "install it"'));
  assert.ok(seen.said.includes("Needed: yes: the stage could not finish"));
  const { allowed, stages, costUsd, activeMs } = saved();
  assert.deepEqual(allowed, [{ site: NPM.site, methods: ["POST"] }]);
  assert.deepEqual(stages.triage.refusals.map(({ kind }) => kind), ["ask", "noise", "never"]);
  // The second cost includes the first one.
  assert.equal(costUsd, 1.5);
  assert.equal(activeMs, 120_000);
});

test("always allow is kept in the configuration, and a refusal is not asked again", async () => {
  const always = play({ sessions: [{ answer: DONE, refusals: [NPM] }], answers: ["a", "a"] });
  await always.go();
  assert.deepEqual(always.seen.always, [NPM.site]);
  assert.ok(always.seen.said.includes("Needed: no: the stage finished without it"));
  const refused = play({
    sessions: [{ answer: BLOCKED, refusals: [NPM] }, { answer: DONE, refusals: [NPM] }],
    answers: ["n", "a"],
  });
  assert.equal(await refused.go({ restart: true }), 0);
  assert.deepEqual(refused.seen.allowed, []);
  assert.match(refused.seen.prompts[1], /Refused: registry\.npmjs\.org:443/);
  assert.equal(refused.seen.questions.length, 2);
});

test("an unanswered site is asked about first at the next start, then opened in the new sandbox", async () => {
  const first = play({ sessions: [{ answer: BLOCKED, refusals: [NPM] }] });
  assert.equal(await first.go(), 3);
  assert.equal(first.seen.removed, 1);
  const second = play({ sessions: [{ answer: DONE }], answers: ["o", "a"] });
  assert.equal(await second.go(), 0);
  assert.deepEqual(second.seen.allowed, [NPM.site]);
  assert.equal(saved().stages.triage.attempts, 2);
});

test("a stage that names a site sbx never refused is not believed", async () => {
  const { seen, go } = play({ sessions: [{ answer: BLOCKED, refusals: [MAC] }] });
  assert.equal(await go(), 3);
  assert.deepEqual(seen.questions, []);
  assert.deepEqual(seen.allowed, []);
});

test("a stage that stays blocked is stopped", async () => {
  const sites = ["a.org:443", "b.org:443", "c.org:443", "d.org:443", "e.org:443"];
  const sessions = sites.map((site) => ({ answer: BLOCKED, refusals: [{ ...NPM, site }] }));
  const { seen, go } = play({ sessions, answers: ["o", "o", "o", "o", "o"] });
  assert.equal(await go(), 3);
  assert.equal(seen.prompts.length, 4);
});

test("a session cut by a cap counts for its whole cap, and the run's caps hold across starts", async () => {
  const cut = play({ sessions: [{ status: "time cap", costUsd: undefined, answer: undefined }] });
  assert.equal(await cut.go(), 3);
  assert.equal(saved().costUsd, 3);
  assert.equal(cut.seen.removed, 1);
  const spent = play({ config: { run: { budgetUsd: 3, activeMinutes: 180 } } });
  assert.equal(await spent.go(), 3);
  assert.equal(spent.seen.prompts.length, 0);
  const almost = play({ sessions: [{ answer: DONE }], config: { run: { budgetUsd: 4, activeMinutes: 180 } } });
  await almost.go();
  assert.equal(almost.seen.options[0].budgetUsd, 1);
});

test("a stage killed in the middle starts again at the next command", async () => {
  await assert.rejects(play({ sessions: [new Error("killed")] }).go(), /killed/);
  const { go } = play({ sessions: [{ answer: DONE }], answers: ["a"] });
  assert.equal(await go(), 0);
  assert.equal(saved().stages.triage.attempts, 2);
});
