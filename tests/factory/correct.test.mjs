import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  cautions, closeEnded, correctFinding, correctionTexts, nextToCorrect, problemWithCorrection, proveCorrection,
} from "../../factory/lib/correct.mjs";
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
  for (const line of ["  await createSandbox(name, { template });", "  open({ web: true });",
    "export const pullRequestsOn = () => [];", "const context = { hide: [], url };",
    "const context = { hide, url };", "  const outside = isSecret(data) ? asSecret(data, known) : known;",
    "  const { isPrivate } = outside;", "    if (await outer.isConfidential(key)) goPrivately(data, { at });"]) {
    const opening = change("factory/lib/issue-run.mjs", { added: [line] });
    assert.match(problemWithCorrection([...CHANGES, opening]), /what a sandbox may reach/);
  }
  assert.match(problemWithCorrection([...CHANGES, change("tests/factory/a.test.mjs", { status: "D" })]), /not delete/);
  assert.match(problemWithCorrection([CHANGES[0], change(TEST, { added: ["  assert.ok(true);"] })]), /Add a test/);
});

test("a correction adds little code, and one of the shape of the code removes some and keeps every test", () => {
  const code = (added, removed) => change("factory/lib/count.mjs", { added: Array(added).fill("  count();"),
    removed: Array(removed).fill("  count();") });
  const limits = { kind: "bug", mostLines: 3 };
  assert.equal(problemWithCorrection([code(4, 1), CHANGES[1]], undefined, limits), undefined);
  // Comments and tests are free.
  const free = [change("factory/lib/a.mjs", { added: ["// Why", "", " * What"] }), change("factory/README.md",
    { added: ["More"] })];
  assert.equal(problemWithCorrection([code(3, 0), ...free, CHANGES[1]], undefined, limits), undefined);
  assert.match(problemWithCorrection([code(4, 0), CHANGES[1]], undefined, limits), /4 lines longer, .* add 3 at most/);
  for (const kind of ["design", "architecture"]) {
    assert.equal(problemWithCorrection([code(1, 2)], undefined, { kind }), undefined);
    assert.match(problemWithCorrection([code(2, 2)], undefined, { kind }), /must get shorter/);
    assert.match(problemWithCorrection([code(1, 2), change(TEST, { removed: ['test("older", () => {'] })], undefined,
      { kind }), /Keep every test/);
  }
});

test("what a session is told needs no test, but nothing else goes without one", () => {
  const rules = change("factory/stages/triage.md");
  assert.equal(problemWithCorrection([rules, change("factory/README.md")], "triage"), undefined);
  assert.match(problemWithCorrection(CHANGES, "triage"), /Change what the session of the stage is told/);
  assert.match(problemWithCorrection([rules, CHANGES[0]], "triage"), /Add a test/);
  // The stage that is run again is covered, and the others are not.
  assert.deepEqual(cautions([rules], "triage"), []);
  assert.match(cautions([rules, change("factory/stages/writing.md")], "triage")[0], /`factory\/stages\/writing\.md`\)/);
});

test("each file that opens a sandbox is refused or told, wherever that code moves", () => {
  const lib = new URL("../../factory/lib/", import.meta.url);
  const open = readdirSync(lib, { recursive: true }).filter((name) => name.endsWith(".mjs")
    && /\b(prepare|createSandbox|allowAccess|allowAlways)\(/.test(readFileSync(new URL(name, lib), "utf8")));
  assert.ok(open.includes("proof.mjs") && open.includes("run/world.mjs"));
  assert.match(problemWithCorrection([change("factory/stages/private.md")]), /may reach/);
  for (const name of open) {
    const changes = [change(`factory/lib/${name}`)];
    assert.ok(problemWithCorrection(changes)?.includes("may reach") || /opens the sandboxes/.test(cautions(changes)[0]),
      name);
  }
});

test("the pull request says what was run, and what the tests cannot tell", () => {
  const changes = [change("factory/lib/verify.mjs"), change("factory/stages/fix.md"),
    change(TEST, { added: ['test("new"'], removed: ["  assert.equal(count(), 5);"] })];
  assert.deepEqual(cautions([change("factory/lib/notes.mjs"), CHANGES[1]]), []);
  // Also for a file that is new, or that nobody thought of.
  assert.match(cautions(CHANGES).join(), /^\*\*It changes how the factory works.*`factory\/lib\/count\.mjs`/);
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
  const prove = async (files, more) => {
    for (const [path, content] of Object.entries(files)) write(path, content);
    git("add", ".");
    const patch = git("diff", "--cached", "--binary");
    git("reset", "--quiet", "--hard");
    const result = await proveCorrection("sandbox", { patch, changes: CHANGES, ...more }, local);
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
  assert.deepEqual(await prove({ "factory/lib/count.mjs": `${right}//\n`, [TEST]: counting("count()") },
    { reshapes: true }), { passed: 2, fail: [] });
  assert.match((await prove({ "scripts/validate.mjs": 'console.error("Too long"); process.exit(1);\n',
    [TEST]: counting(5) })).problem, /validate\.mjs` fails:\nToo long/);
});

/** Corrects the finding, where the session gives the next of `answers`, and each proof the next of `proofs`. */
function correct({ answers = [ANSWER], proofs = [{ passed: 9, fail: ["it counts"] }], finding = {}, others = [],
  judged = [], changes = CHANGES, more = {} } = {}) {
  const folder = join(root, "reviews", STARTED.replace(/[:.]/g, "-"));
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, "runs", "BLOG-1"), { recursive: true });
  writeFileSync(join(root, "runs", "BLOG-1", "run.json"), JSON.stringify({ key: "BLOG-1", stages: {} }));
  const file = join(folder, "review.json");
  writeFileSync(file, JSON.stringify({ started: STARTED, ended: STARTED, runs: [], costUsd: 1,
    findings: [{ ...FINDING, ...finding }, ...others] }));
  const seen = { asked: [], sandboxes: [], replayed: [], sent: undefined };
  const outside = {
    now: () => Date.parse("2026-12-26T10:00:00Z"), isOpen: async () => false,
    checkout: async (_, target) => {
      mkdirSync(target, { recursive: true });
      return "url";
    },
    writeRules: async () => {},
    replay: async ({ file, costs }) => {
      seen.replayed.push(file);
      costs.costUsd += 0.5;
      return { again: judged.shift(), why: `Judged ${file}` };
    },
    prepare: async (name, { plugin = true }) => {
      seen.sandboxes.push(`${name} ${plugin}`);
      return "base";
    },
    removeSandbox: async (name) => seen.sandboxes.push(`-${name}`),
    sendRuns: async () => {},
    takePatch: async () => ({ patch: Buffer.from("patch"), changes }),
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
      return { url: "https://github.com/xwiki/xwiki-dev-llm/pull/9", unassigned: "It is not assigned to you: 502" };
    },
    ...more,
  };
  return { seen, kept: () => JSON.parse(readFileSync(file, "utf8")).findings[0].correction,
    go: (auto, drop) => correctFinding({ root, started: STARTED, number: 1, auto, drop,
      config: { learn: { correct: LIMITS, judge: LIMITS } } }, outside), folder };
}

test("a finding is corrected, proven where no session worked, and goes out as a pull request", async () => {
  const { seen, kept, go, folder } = correct({ answers: [ANSWER, ANSWER],
    proofs: [{ problem: "Your tests also pass" }, { passed: 9, fail: ["it counts"] }] });
  const result = await go();
  assert.equal(result.url, "https://github.com/xwiki/xwiki-dev-llm/pull/9");
  assert.equal(result.unassigned, "It is not assigned to you: 502");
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

test("a correction that nobody asked for is made and proven, and goes out once the operator asks", async () => {
  const { seen, kept, go } = correct();
  const { ready, url, stopped } = await go(true);
  assert.deepEqual([url, stopped, seen.sent, seen.asked.length], [undefined, undefined, undefined, 1]);
  assert.match(ready.texts.body, /the factory prepared this correction by itself/);
  assert.deepEqual(kept().ready, ready);
  assert.equal((await go()).url, "https://github.com/xwiki/xwiki-dev-llm/pull/9");
  // No session works again.
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.sent.body, ready.texts.body);
  assert.deepEqual([kept().costUsd, kept().ready], [1, undefined]);
});

test("a prepared correction outlives a pull request that could not open, and goes when nobody wants it", async () => {
  const failures = [new Error("502")];
  const { seen, kept, go } = correct({ more: { checkBase: async () => {
    if (failures.length > 0) throw failures.shift();
    return { base: "master", problem: "" };
  } } });
  const { ready } = await go(true);
  await go();
  const { commits, ...same } = kept().ready;
  assert.deepEqual([same, commits.length, kept().stopped, kept().url], [ready, 1, "502", undefined]);
  await go(false, true);
  assert.deepEqual([kept().ready, kept().stopped, kept().dropped, kept().costUsd], [undefined, undefined, true, 1]);
  assert.deepEqual([seen.asked.length, seen.sent], [1, undefined]);
});

test("a correction whose sending failed is sent again as it is, on the same branch", async () => {
  for (const auto of [true, false]) {
    const sent = [];
    let now = Date.parse("2026-12-26T10:00:00Z");
    const { seen, kept, go } = correct({ more: { now: () => now += 60_000,
      sendPullRequest: async ({ branch, commit, earlier }) => {
        // The pull request can be there, and its answer not.
        sent.push({ branch, commit, earlier });
        if (sent.length === 1) throw new Error("no answer");
        return { url: "https://github.com/xwiki/xwiki-dev-llm/pull/1" };
      } } });
    if (auto) await go(true);
    await go();
    assert.deepEqual([kept().stopped, kept().url], ["no answer", undefined]);
    await go();
    assert.deepEqual([kept().ready, kept().stopped, sent.length, seen.asked.length], [undefined, undefined, 2, 1]);
    assert.match(kept().url, /pull\/1$/);
    assert.equal(sent[1].branch, sent[0].branch);
    assert.deepEqual(sent[1].earlier, [sent[0].commit]);
  }
});

test("a correction is done once its pull request is merged or closed, and not when that cannot be read", async () => {
  const { kept, go } = correct();
  await go();
  const url = kept().url;
  const seen = [];
  const close = (answer, isMerged = async () => true) => closeEnded(root, { isMerged, isOpen: async (asked) => {
    seen.push(asked);
    return answer();
  } });
  await close(() => true);
  await close(() => Promise.reject(new Error("no network")));
  await close(() => false, () => Promise.reject(new Error("no network")));
  assert.equal(kept().dropped, undefined);
  await close(() => false);
  assert.deepEqual([kept().dropped, kept().corrected, kept().url], [true, true, url]);
  // It is not asked again.
  await close(() => false);
  assert.deepEqual(seen, [url, url, url, url]);
  // An older version only kept that it had ended.
  const file = join(root, "reviews", STARTED.replace(/[:.]/g, "-"), "review.json");
  writeFileSync(file, readFileSync(file, "utf8").replace(/,\s*"corrected": true/, ""));
  assert.equal(kept().corrected, undefined);
  await close(() => false);
  assert.equal(kept().corrected, true);
});

test("a finding that the factory cannot correct can be left out", async () => {
  const { kept, go } = correct({ finding: { check: { ...FINDING.check, verdict: "unsure" } } });
  await go(false, true);
  assert.deepEqual(kept(), { dropped: true, corrected: false });
});

test("a prepared correction that no longer applies is made again when the operator tries again", async () => {
  const failures = [new Error("git apply failed (1): error: patch failed: factory/lib/a.mjs:3")];
  const makeCommit = async () => {
    if (failures.length > 0) throw failures.shift();
    return "c";
  };
  const { seen, kept, go } = correct({ answers: [ANSWER, ANSWER], proofs: [GREEN, GREEN], more: { makeCommit } });
  await go(true);
  await go();
  assert.equal(kept().ready, undefined);
  assert.match(kept().stopped, /changed since this correction was prepared/);
  assert.ok((await go()).url);
  assert.equal(seen.asked.length, 2);
});

const TOLD = { finding: { where: "rules", stage: "triage" }, changes: [change("factory/stages/triage.md")] };
const GREEN = { passed: 9, fail: [] };

test("what a stage is told is corrected once the error is seen again, and until two runs do without it", async () => {
  const { seen, go } = correct({ ...TOLD, answers: [ANSWER, ANSWER], proofs: [GREEN, { ...GREEN }],
    judged: ["yes", "no", "yes", "no", "no"] });
  const { url, costUsd } = await go();
  assert.ok(url);
  assert.deepEqual(seen.replayed, ["without", "with-1-1", "with-1-2", "with-2-1", "with-2-2"]);
  // The two rounds of the session cost 2 in all, and each run 0.5.
  assert.equal(costUsd, 4.5);
  assert.match(seen.asked[1].prompt, /2 times on BLOG-1 with your change\. It made the error again: Judged with-1-2/);
  assert.match(seen.sent.body, /without the change, made the error again: Judged without\n/);
  assert.match(seen.sent.body, /run 2 of 2 did not: Judged with-2-2\n/);
  assert.doesNotMatch(seen.sent.body, /these fail/);
});

test("a run that fails does not leave the other one behind", async () => {
  let ended = false;
  const { seen, kept, go } = correct({ ...TOLD, proofs: [GREEN], more: { replay: async ({ file, costs }) => {
    if (file === "without") return { again: "yes", why: "" };
    if (file === "with-1-1") throw new Error("The session ended early");
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    costs.costUsd += 0.5;
    ended = true;
    return { again: "no", why: "" };
  } } });
  assert.match((await go()).stopped, /ended early/);
  assert.equal(ended, true);
  assert.equal(kept().costUsd, 1.5);
  assert.equal(seen.sent, undefined);
});

test("without the error in a new run, no session corrects what the stage is told", async () => {
  for (const judged of ["no", "unsure"]) {
    const { seen, go } = correct({ ...TOLD, judged: [judged] });
    assert.match((await go()).stopped, /Nothing would prove a correction.* Judged without/);
    assert.deepEqual([seen.asked, seen.sandboxes], [[], []]);
  }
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

test("a missing rule is proposed for the knowledge base, or the operator is told why not", async () => {
  const source = { url: "https://dev.xwiki.org/xwiki/bin/view/Community/Testing", version: "3.1", sections: [] };
  const fact = { outcome: "done", problem: "", title: "where a test goes", fact: "Put it there", sources: [source],
    target: "kb/testing/strategy.md", probe: "Where?", note: "Elsewhere" };
  const given = (answers, proofs) => ({ finding: { where: "knowledge" }, answers, proofs, more: {
    checkout: async (_, target) => {
      mkdirSync(join(target, "eval"), { recursive: true });
      writeFileSync(join(target, "eval", "backlog.json"), "[]");
      return "url";
    },
    addFact: async (_, answer) => ({ patch: Buffer.from("fact"),
      entry: { id: "F01", fact: answer.fact, sources: answer.sources, kb_target: answer.target, probe: answer.probe,
        note: answer.note } }) } });
  const wrong = { ...fact, sources: [] };
  const { seen, go } = correct(given([wrong, fact], [GREEN]));
  assert.ok((await go()).url);
  assert.match(seen.asked[1].prompt, /sources need/);
  assert.equal(seen.sent.title, "[Misc] KB backlog: where a test goes");
  assert.match(seen.sent.body, /\(9 tests pass\)/);
  const leak = { ...fact, note: `Fails in ${homedir()}/a` };
  const leaking = correct(given([leak, leak], []));
  assert.match((await leaking.go()).stopped, /Leave out the operator's own folder/);
  assert.equal(leaking.seen.sent, undefined);
  const blocked = correct(given([{ ...fact, outcome: "blocked", problem: "No page says it" }], []));
  assert.match((await blocked.go()).stopped, /No page says it/);
  assert.equal(blocked.seen.sent, undefined);
});

test("the oldest finding that waits is corrected by itself, whatever waits for the operator", async () => {
  const url = "https://github.com/xwiki/xwiki-dev-llm/pull/8";
  const later = { ...FINDING, number: 2, kind: "design", issues: [] };
  const next = (given) => {
    correct(given);
    return nextToCorrect(root);
  };
  assert.deepEqual(await next({ others: [later] }), { started: STARTED, number: 1 });
  assert.deepEqual(await next({ finding: { correction: { url } }, others: [later] }), { started: STARTED, number: 2 });
  assert.deepEqual(await next({ finding: { correction: { ready: {} } }, others: [later] }),
    { started: STARTED, number: 2 });
  assert.equal(await next({ finding: { correction: { dropped: true } } }), undefined);
  // One that stopped, or whose run cannot be played again, is left to the operator.
  assert.equal(await next({ finding: { correction: { stopped: "x" } },
    others: [{ ...later, where: "rules", stage: "triage", issues: ["BLOG-9"] }] }), undefined);
  const { body } = correctionTexts({ finding: later, answer: ANSWER, auto: true, model: "Claude",
    changes: [change("factory/lib/a.mjs", { removed: ["a();", "b();"] })], proof: { passed: 9, fail: [] } });
  assert.match(body, /by reviewing its own code, .* the factory prepared this correction by itself\./);
  assert.match(body, /gets 2 lines of code shorter\./);
});

test("only a confirmed finding on the program is corrected, once, and while no other correction is open", async () => {
  const url = "https://github.com/xwiki/xwiki-dev-llm/pull/8";
  const check = { ...FINDING.check, verdict: "unsure" };
  for (const [given, reason] of [
    [{ finding: { where: "rules" } }, /cannot be corrected here/],
    [{ finding: { where: "rules", stage: "discuss" } }, /cannot be corrected here/],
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
