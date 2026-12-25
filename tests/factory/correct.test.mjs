import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { cautions, correctFinding, correctionTexts, problemWithCorrection, proveCorrection }
  from "../../factory/lib/correct.mjs";
import { run } from "../../factory/lib/sbx.mjs";

const TEST = "tests/factory/count.test.mjs";
const change = (path, more = {}) => ({ path, status: "M", added: [], removed: [], ...more });
const CHANGES = [change("factory/lib/count.mjs"), change(TEST, { added: ['test("it counts", () => {'] })];
const FINDING = { number: 1, kind: "falseClaim", title: "It counts wrongly", issues: ["BLOG-1"], said: "5",
  evidence: "4", where: "program", change: "count.mjs", proof: "A test",
  check: { number: 1, verdict: "confirmed", why: "Seen", better: "" } };
const ANSWER = { outcome: "done", problem: "", title: "count the tests right", commit: ["Count once, see #12"],
  description: "It counted twice.", clarifications: [] };
const STARTED = "2026-12-25T10:00:00.000Z";
const LIMITS = { model: "m", budgetUsd: 5, minutes: 1, rounds: 2 };

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-correct-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a correction stays in the factory, away from what protects this machine, and comes with a test", () => {
  assert.equal(problemWithCorrection(CHANGES), undefined);
  assert.match(problemWithCorrection([]), /no file/);
  for (const path of ["xwiki/kb/a.md", ".github/workflows/a.yml", "scripts/validate.mjs"]) {
    assert.match(problemWithCorrection([...CHANGES, change(path)]), /Change only files/);
  }
  for (const path of ["factory/lib/policy.mjs", "factory/config.json", "factory/template/env.sh"]) {
    assert.match(problemWithCorrection([...CHANGES, change(path)]), /protects the operator's machine/);
  }
  for (const line of ["  await createSandbox(name, { template });", "  open({ web: true });"]) {
    const opening = change("factory/lib/issue-run.mjs", { added: [line] });
    assert.match(problemWithCorrection([...CHANGES, opening]), /what a sandbox may reach/);
  }
  assert.match(problemWithCorrection([...CHANGES, change("tests/factory/a.test.mjs", { status: "D" })]), /not delete/);
  assert.match(problemWithCorrection([CHANGES[0], change(TEST, { added: ["  assert.ok(true);"] })]), /Add a test/);
});

test("the pull request says what was run, and what the tests cannot tell", () => {
  const changes = [change("factory/lib/verify.mjs"), change("factory/stages/fix.md"),
    change(TEST, { added: ['test("new"'], removed: ["  assert.equal(count(), 5);"] })];
  assert.deepEqual(cautions(CHANGES), []);
  assert.equal(cautions(changes).length, 3);
  assert.match(cautions([change("factory/lib/issue-run.mjs")])[0], /opens the sandboxes/);
  const { title, commit, body } = correctionTexts({ finding: FINDING, answer: ANSWER, changes,
    proof: { passed: 881, fail: ["it counts #3"] }, model: "Claude Opus 5.6" });
  assert.equal(title, "[Misc] Software factory: count the tests right");
  // GitHub would link it to an unrelated pull request.
  assert.match(commit, /^\[Misc\].*\n\n\* Count once, see `#12`\n\nCo-Authored-By: Claude Opus 5\.6 <.*>\n$/);
  assert.match(body, /judges its own work\*\* \(`factory\/lib\/verify\.mjs`\)/);
  assert.match(body, /\(881 tests pass\)/);
  assert.match(body, /these fail: it counts `#3`/);
});

test("the change must pass every test, and its own tests must fail without it", async () => {
  const project = join(root, "project");
  const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b", ...args],
    { cwd: project, encoding: "utf8" });
  const write = (path, content) => {
    mkdirSync(join(project, path, ".."), { recursive: true });
    writeFileSync(join(project, path), content);
  };
  const counting = (expected, name = "it counts") => `import assert from "node:assert/strict";
import { test } from "node:test";
import { count } from "../../factory/lib/count.mjs";
test("${name}", () => assert.equal(count(), ${expected}));
`;
  mkdirSync(project);
  writeFileSync(join(root, "env.sh"), "");
  git("init", "--quiet");
  write("scripts/validate.mjs", "");
  write("factory/lib/count.mjs", "export const count = () => 5;\n");
  write("tests/factory/older.test.mjs", 'import { test } from "node:test";\ntest("older", () => {});\n');
  git("add", ".");
  git("commit", "--quiet", "-m", "x");
  // Runs in this machine's shell what a sandbox would run. A test inside a test must not report to this one.
  const local = (program, args, options) => {
    const [script, name, , ...more] = args.slice(5);
    return run("env", ["-u", "NODE_TEST_CONTEXT", `HOME=${root}`, "bash", "-c", script, name, project, ...more],
      options);
  };
  const prove = async (files) => {
    for (const [path, content] of Object.entries(files)) write(path, content);
    git("add", ".");
    const patch = git("diff", "--cached", "--binary");
    git("reset", "--quiet", "--hard");
    const result = await proveCorrection("sandbox", { patch, changes: CHANGES }, local);
    git("reset", "--quiet", "--hard");
    git("clean", "-fdq");
    return result;
  };
  const right = "export const count = () => 4;\n";
  assert.deepEqual(await prove({ "factory/lib/count.mjs": right, [TEST]: counting(4) }),
    { passed: 2, fail: ["it counts"] });
  assert.match((await prove({ "factory/lib/count.mjs": right, [TEST]: counting(3) })).problem, /fails .*\n- it counts/);
  assert.match((await prove({ "factory/lib/count.mjs": `${right}//\n`, [TEST]: counting("count()") })).problem,
    /also pass without your change/);
  assert.match((await prove({ "scripts/validate.mjs": 'console.error("Too long"); process.exit(1);\n',
    [TEST]: counting(5) })).problem, /validate\.mjs` fails:\nToo long/);
});

/** Corrects the finding, where the session gives the next of `answers`, and each proof the next of `proofs`. */
function correct({ answers = [ANSWER], proofs = [{ passed: 9, fail: ["it counts"] }], finding = {}, others = [],
  more = {} } = {}) {
  const folder = join(root, "reviews", STARTED.replace(/[:.]/g, "-"));
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, "runs", "BLOG-1"), { recursive: true });
  writeFileSync(join(root, "runs", "BLOG-1", "run.json"), JSON.stringify({ key: "BLOG-1", stages: {} }));
  const file = join(folder, "review.json");
  writeFileSync(file, JSON.stringify({ started: STARTED, ended: STARTED, runs: [], costUsd: 1,
    findings: [{ ...FINDING, ...finding }, ...others] }));
  const seen = { asked: [], sandboxes: [], sent: undefined };
  const outside = {
    now: () => Date.parse("2026-12-26T10:00:00Z"), isOpen: async () => false,
    checkout: async (_, target) => {
      mkdirSync(target, { recursive: true });
      return "url";
    },
    prepare: async (name, { plugin = true }) => {
      seen.sandboxes.push(`${name} ${plugin}`);
      return "base";
    },
    removeSandbox: async (name) => seen.sandboxes.push(`-${name}`),
    sendRuns: async () => {},
    takePatch: async () => ({ patch: Buffer.from("patch"), changes: CHANGES }),
    proveCorrection: async () => proofs.shift(),
    runSession: async (_, asked) => {
      seen.asked.push(asked);
      return { id: "s", status: "done", costUsd: seen.asked.length, log: '"model":"claude-opus-5-6"',
        answer: answers.shift() };
    },
    makeCommit: async ({ message }) => {
      seen.message = message;
      return "commit";
    },
    checkBase: async () => ({ base: "master", problem: "" }),
    sendPullRequest: async (what) => {
      seen.sent = { ...what, body: readFileSync(what.bodyFile, "utf8") };
      return { url: "https://github.com/xwiki/xwiki-dev-llm/pull/9" };
    },
    ...more,
  };
  return { seen, kept: () => JSON.parse(readFileSync(file, "utf8")).findings[0].correction,
    go: () => correctFinding({ root, limits: LIMITS, started: STARTED, number: 1 }, outside), folder };
}

test("a finding is corrected, proven where no session worked, and goes out as a pull request", async () => {
  const { seen, kept, go, folder } = correct({ answers: [ANSWER, ANSWER],
    proofs: [{ problem: "Your tests also pass" }, { passed: 9, fail: ["it counts"] }] });
  const result = await go();
  assert.equal(result.url, "https://github.com/xwiki/xwiki-dev-llm/pull/9");
  assert.deepEqual(kept(), result);
  assert.equal(result.costUsd, 2);
  assert.match(seen.asked[0].prompt, /It counts wrongly/);
  assert.deepEqual([seen.asked[1].resume, seen.asked[1].prompt], ["s", "Your tests also pass"]);
  // The one of the proof has neither the plugin nor the web.
  assert.deepEqual(seen.sandboxes, ["factory-learn true", "factory-learn-proof false", "-factory-learn-proof",
    "factory-learn-proof false", "-factory-learn-proof", "-factory-learn"]);
  assert.match(seen.message, /Co-Authored-By: Claude Opus 5\.6/);
  assert.deepEqual([seen.sent.repository, seen.sent.branch, seen.sent.base],
    ["xwiki/xwiki-dev-llm", "factory-correction-2026-12-26T10-00-00-000Z", "master"]);
  assert.match(seen.sent.body, /\(9 tests pass\)/);
  assert.equal(existsSync(join(folder, "correction-2026-12-26T10-00-00-000Z", "checkout")), false);
  assert.equal(readFileSync(join(folder, "correction-2026-12-26T10-00-00-000Z", "correction.patch"), "utf8"), "patch");
});

test("nothing goes out when the session is blocked, finds no proof or tells where the operator works", async () => {
  const leak = { ...ANSWER, description: `See ${homedir()}/a` };
  for (const [given, reason] of [
    [{ answers: [{ ...ANSWER, outcome: "blocked", problem: "It is solved" }] }, /It is solved/],
    [{ answers: [ANSWER, ANSWER], proofs: [{ problem: "No proof" }, { problem: "No proof" }] }, /No proof/],
    [{ answers: [leak, leak] }, /Leave out the operator's own folder/],
    [{ more: { checkBase: async () => ({ problem: "It no longer merges" }) } }, /no longer merges/],
  ]) {
    const { seen, kept, go } = correct(given);
    assert.match((await go()).stopped, reason);
    assert.match(kept().stopped, reason);
    assert.equal(seen.sent, undefined);
    assert.equal(seen.sandboxes.at(-1), "-factory-learn");
  }
});

test("only a confirmed finding on the program is corrected, once, and while no other correction is open", async () => {
  const url = "https://github.com/xwiki/xwiki-dev-llm/pull/8";
  const check = { ...FINDING.check, verdict: "unsure" };
  for (const [given, reason] of [
    [{ finding: { where: "rules" } }, /cannot be corrected here/],
    [{ finding: { check } }, /cannot be corrected here/],
    [{ finding: { correction: { url } } }, /has its pull request already/],
    [{ others: [{ ...FINDING, number: 2, correction: { url } }], more: { isOpen: async (one) => one === url } },
      /merge or close .*pull\/8 first/],
  ]) {
    const { seen, go } = correct(given);
    await assert.rejects(go(), reason);
    assert.deepEqual(seen.sandboxes, []);
  }
  // One that stopped can be tried again, and its cost adds up.
  const again = correct({ finding: { correction: { stopped: "x", costUsd: 3 } } });
  assert.equal((await again.go()).costUsd, 4);
});
