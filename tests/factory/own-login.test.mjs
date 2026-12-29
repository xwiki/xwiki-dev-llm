import assert from "node:assert/strict";
import { test } from "node:test";
import { askAlone } from "../../factory/lib/known-issues.mjs";
import { createLogin } from "../../factory/lib/own-login.mjs";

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
