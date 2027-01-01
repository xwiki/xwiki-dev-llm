import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { askAlone } from "../../factory/lib/known-issues.mjs";
import { createLogin } from "../../factory/lib/own-login.mjs";
import { runSignedIn } from "../../factory/lib/session.mjs";

const LIMITS = { model: "opus", budgetUsd: 1, minutes: 1 };
const says = (text, code = 0) => async () => ({ code, stdout: Buffer.from(text), stderr: "" });
const ended = (result) => JSON.stringify({ type: "result", session_id: "s", ...result });

test("a session tells whether the login of this machine works, and only when it fails because of it", async () => {
  const login = createLogin();
  const ask = (result, code) => askAlone("forum", {}, {}, LIMITS, says(ended(result), code), login).catch(() => {});
  const plan = "Claude Code can't use your Claude subscription, usually because its plan has ended";
  await ask({ is_error: true, result: plan }, 1);
  assert.equal(login.problem(), plan);
  // Such a failure says nothing of the login.
  await ask({ is_error: true, result: "API Error: 529 Overloaded" }, 1);
  assert.equal(login.problem(), plan);
  await ask({ structured_output: { clear: true } });
  assert.equal(login.problem(), undefined);
  await ask({ is_error: true, result: "API Error: 529 Overloaded" }, 1);
  assert.equal(login.problem(), undefined);
  // So does one that its caps stopped.
  login.heard({ status: "failed", isError: true, detail: plan });
  login.heard({ status: "time cap" });
  assert.equal(login.problem(), plan);
  login.heard({ status: "done" });
  // Its own words.
  await ask({ is_error: false, result: "They ask about OAuth and /bin/login/XWiki" });
  assert.equal(login.problem(), undefined);
});

test("a login that is missing is seen before any session", async () => {
  const problem = async (runner) => {
    const login = createLogin(runner);
    await login.check();
    return login.problem();
  };
  assert.equal(await problem(says('{ "loggedIn": false }', 1)), "Not logged in.");
  assert.equal(await problem(says('{ "loggedIn": true }')), undefined);
  assert.equal(await problem(async () => Promise.reject(Object.assign(new Error("No"), { code: "ENOENT" }))),
    "`claude` is missing.");
  assert.equal(await problem(async () => Promise.reject(new Error("It took too long"))), undefined);
});

test("a session whose login is refused in the sandbox waits, then goes on where it was", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "factory-login-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".claude"));
  const tokens = join(home, ".claude", ".credentials.json");
  const write = (accessToken, refreshToken, expiresAt) => writeFileSync(tokens,
    JSON.stringify({ claudeAiOauth: { accessToken, expiresAt, refreshToken, scopes: ["user:inference"] } }));
  const GIVEN = ["sk-ant-oat01-proxy-managed", "sk-ant-ort01-proxy-managed"];
  const refused = { is_error: true, result: "Failed to authenticate: OAuth session expired" };
  const done = { structured_output: { a: 1 }, total_cost_usd: 3 };
  /** What Claude says, one after the other, to the session and to those who ask for a word. */
  const go = async (...answers) => {
    const login = createLogin();
    const problems = [];
    login.follow((problem) => problems.push(problem));
    const asked = [];
    const limits = [];
    write(...GIVEN, 5);
    let clock = 0;
    const session = await runSignedIn("box", { prompt: "Fix it", schema: {}, model: "m", budgetUsd: 9, minutes: 9,
      tools: [] }, { login, now: () => clock, wait: async () => {
      clock += 60_000;
    }, runner: async (program, args, { input }) => {
      assert.deepEqual([program, args[2]], ["sbx", "box"]);
      if (/proxy-managed/.test(args[5]) && answers[0]) {
        execFileSync("bash", ["-c", args[5]], { env: { ...process.env, HOME: home } });
        return { code: 0, stdout: Buffer.from(""), stderr: "" };
      }
      const resumed = args.indexOf("--resume");
      asked.push([input, resumed > 0 ? args[resumed + 1] : undefined]);
      if (args.includes("--json-schema")) {
        limits.push(Number(args[args.indexOf("factory") + 2]));
        clock += 120_000;
      }
      const answer = answers.shift();
      if (!answer) return { code: 125, stdout: Buffer.from(""), stderr: "sandbox not found" };
      // Claude erases its tokens when they are refused.
      const { accessToken, refreshToken, scopes } = JSON.parse(readFileSync(tokens, "utf8")).claudeAiOauth;
      assert.deepEqual([accessToken, refreshToken, scopes], [...GIVEN, ["user:inference"]]);
      if (answer.is_error) write("", "", 0);
      return { code: answer.is_error ? 1 : 0, stdout: Buffer.from(`${ended(answer)}\n`), stderr: "" };
    } });
    assert.equal(answers.length, 0);
    return { session, asked, problems, limits };
  };
  const word = ["Answer with the word: ok", undefined];
  const { session, asked, problems, limits } = await go({ ...refused, total_cost_usd: 2 }, refused,
    { result: "ok" }, done);
  assert.deepEqual([session.status, session.answer, session.costUsd, session.waitedMs], ["done", { a: 1 }, 3, 120_000]);
  assert.deepEqual(asked, [["Fix it", undefined], word, word,
    ["You were stopped for a while. Go on where you were, then answer as you were asked.", "s"]]);
  assert.deepEqual(problems, [refused.result, undefined]);
  // It worked 2 of its 9 minutes before.
  assert.deepEqual(limits, [9 * 60, 7 * 60]);
  // All that it did is in its log.
  assert.equal(session.log.trim().split("\n").length, 2);
  // One that did nothing yet starts afresh.
  const fresh = await go({ ...refused, total_cost_usd: 0 }, { result: "ok" }, done);
  assert.deepEqual(fresh.asked, [["Fix it", undefined], word, ["Fix it", undefined]]);
  // Another failure is not waited for.
  const other = await go({ is_error: true, result: "API Error: 529 Overloaded" });
  assert.deepEqual([other.session.status, other.session.waitedMs], ["failed", 0]);
  // The operator stopped the run, which removes its sandbox.
  await assert.rejects(go({ ...refused, total_cost_usd: 2 }, undefined), /sandbox not found/);
});
