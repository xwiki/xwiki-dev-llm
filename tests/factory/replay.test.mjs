import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { replay, whyNoReplay, writeRules } from "../../factory/lib/replay.mjs";

const FINDING = { stage: "triage", issues: ["BLOG-1"], title: "It asks for a plugin", said: "Install it",
  evidence: "It is there", change: "Tell it to look", proof: "No plugin" };

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-replay-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("the rules are read with the patch, and the checkout keeps its files", async () => {
  const checkout = join(root, "checkout");
  const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b", ...args],
    { cwd: checkout, encoding: "utf8" });
  const stage = join(checkout, "factory/stages/triage.md");
  mkdirSync(join(checkout, "factory/stages"), { recursive: true });
  writeFileSync(stage, "Old\n");
  writeFileSync(join(checkout, "factory/config.json"), "{}");
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "x");
  writeFileSync(stage, "New\n");
  const patch = Buffer.from(git("diff"));
  git("checkout", "--quiet", ".");
  await writeRules({ checkout, base: "HEAD", folder: join(root, "before") });
  await writeRules({ checkout, base: "HEAD", patch, folder: join(root, "after") });
  assert.deepEqual(readdirSync(join(root, "after")), ["triage.md"]);
  assert.equal(readFileSync(join(root, "before/triage.md"), "utf8"), "Old\n");
  assert.equal(readFileSync(join(root, "after/triage.md"), "utf8"), "New\n");
  assert.equal(git("status", "--short"), "");
});

/** Runs a stage of the finding again, where the sessions give `answers`. */
async function again(finding, answers, data = {}) {
  const run = join(root, "runs", "BLOG-1");
  const rules = join(root, "rules");
  for (const folder of [join(run, "checkout"), rules]) mkdirSync(folder, { recursive: true });
  for (const name of ["triage", "fix", "writing"]) writeFileSync(join(rules, `${name}.md`), `Changed ${name}\n`);
  writeFileSync(join(run, "issue.json"), JSON.stringify({ key: "BLOG-1", title: "As it was" }));
  writeFileSync(join(run, "reproduce.patch"), "the test");
  writeFileSync(join(run, "run.json"), JSON.stringify({ key: "BLOG-1", started: "2026-12-24T16:00:00Z",
    publish: { url: "https://github.com/x/y/pull/1" },
    stages: { triage: { result: { answer: { cause: "C" } } }, reproduce: { result: { answer: { tests: [] } } } },
    ...data }));
  const before = readFileSync(join(run, "run.json"), "utf8");
  const seen = { asked: [], sandboxes: 0, patches: [], costs: { costUsd: 1 } };
  const limits = { model: "m", budgetUsd: 2, minutes: 1 };
  const outside = {
    readProject: async () => ({ versions: ["1.0"] }), trackerUser: async () => "me", checkout: async () => "url",
    prepare: async (_, { hide }) => {
      seen.sandboxes += 1;
      seen.hidden = hide;
    },
    removeSandbox: async () => {
      seen.sandboxes -= 1;
    },
    sendPatch: async (_, patch) => seen.patches.push(patch.toString()),
    sendRuns: async (_, folder) => {
      seen.said = readdirSync(folder);
    },
    runSession: async (_, asked) => {
      seen.asked.push(asked);
      return { status: "done", costUsd: 0.5, log: "", ...answers.shift() };
    },
  };
  try {
    seen.result = await replay({ root, finding, rules, folder: root, file: "with-1", costs: seen.costs, limits,
      config: { repositories: { BLOG: "x/blog" }, stages: { triage: limits, fix: limits } } }, outside);
  } catch (error) {
    seen.error = error.message;
  }
  assert.equal(seen.sandboxes, 0);
  assert.equal(readFileSync(join(run, "run.json"), "utf8"), before);
  return seen;
}

test("a stage is asked again with the changed rules, and judged without being told of the change", async () => {
  const { result, asked: [stage, judge], costs, hidden, said, patches } = await again(FINDING,
    [{ answer: { cause: "D" } }, { answer: { again: "no", why: "It says nothing of it" } }]);
  assert.deepEqual(result, { again: "no", why: "It says nothing of it" });
  assert.match(stage.prompt, /^Changed triage\nChanged writing\n[^]*"title": "As it was"[^]*"versions"/);
  assert.match(stage.prompt, /as it was on 2026-12-24T16:00:00Z/);
  // The judge has a session of its own.
  assert.equal(judge.resume, undefined);
  assert.match(judge.prompt, /It asks for a plugin[^]*"cause": "D"/);
  assert.doesNotMatch(judge.prompt, /Tell it to look|Changed/);
  assert.deepEqual([costs.costUsd, hidden, said, patches], [2, ["https://github.com/x/y/pull/1"], ["session.txt"], []]);
});

test("the Fix stage starts from the test of the bug, and what cannot be run again says why", async () => {
  const fix = { ...FINDING, stage: "fix" };
  const { patches, asked } = await again(fix, [{ answer: {} }, { answer: { again: "yes", why: "" } }]);
  assert.deepEqual(patches, ["the test"]);
  assert.match(asked[0].prompt, /"triage": \{\n +"cause": "C"/);
  assert.match((await again(fix, [], { plan: {} })).error, /had a plan/);
  assert.equal(await whyNoReplay(root, FINDING), undefined);
  const cut = await again(FINDING, [{ status: "time cap", costUsd: undefined }]);
  assert.match(cut.error, /time cap/);
  assert.equal(cut.costs.costUsd, 3);
  rmSync(join(root, "runs", "BLOG-1", "checkout"), { recursive: true });
  // A run that ended gave its code back: it is brought to another place, and goes at the end.
  const file = join(root, "runs", "BLOG-1", "run.json");
  const ended = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...ended, repository: "x/y", code: { head: "b1" } }));
  assert.equal(await whyNoReplay(root, FINDING), undefined);
  const brought = [];
  const places = [];
  const bring = (more) => replay({ root, finding: FINDING, rules: join(root, "rules"), folder: root, file: "with-1",
    costs: { costUsd: 0 }, config: { stages: { triage: { budgetUsd: 1 } }, repositories: {} }, limits: {} }, {
    readProject: async () => ({}), trackerUser: async () => "me",
    bringCode: async ({ data, path }) => {
      brought.push({ repository: data.repository, code: data.code });
      mkdirSync(path("checkout"));
    },
    checkout: async (_, folder) => places.push(folder), prepare: async () => {}, removeSandbox: async () => {},
    runSession: async () => ({ status: "time cap", log: "" }), ...more });
  await assert.rejects(bring(), /time cap/);
  assert.deepEqual([brought, places], [[{ repository: "x/y", code: { head: "b1" } }], [join(root, "past-with-1")]]);
  assert.equal(existsSync(places[0]), false);
  await assert.rejects(bring({ removeSandbox: () => assert.fail("There is none"), prepare: async () => {
    throw new Error("No sandbox");
  } }), /No sandbox/);
  assert.equal(existsSync(places[0]), false);
  writeFileSync(file, JSON.stringify(ended));
  await assert.rejects(replay({ root, finding: FINDING }, {}), /no longer there/);
  rmSync(join(root, "runs", "BLOG-1"), { recursive: true });
  assert.match(await whyNoReplay(root, FINDING), /no longer there/);
});
