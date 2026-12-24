import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { openRecord, withLock } from "../../factory/lib/record.mjs";
import { readSession, runSession } from "../../factory/lib/session.mjs";
import { oneLine, plain, terminal, wrap } from "../../factory/lib/terminal.mjs";
import { openPullRequests, readIssue, triagePrompt } from "../../factory/lib/triage.mjs";

const event = (fields) => `{"type":"system","subtype":"init"}\n${JSON.stringify({ type: "result", ...fields })}\n`;

test("a session is done only with a structured answer", () => {
  const done = {
    subtype: "success", is_error: false, total_cost_usd: 0.08, session_id: "s", structured_output: { a: 1 },
  };
  assert.deepEqual(readSession(event(done), 0), { id: "s", costUsd: 0.08, answer: { a: 1 }, status: "done" });
  assert.equal(readSession(event({ ...done, structured_output: undefined }), 0).status, "failed");
  assert.equal(readSession(event({ ...done, is_error: true }), 0).status, "failed");
  assert.equal(readSession(event(done), 1).status, "failed");
  assert.equal(readSession("", 0).status, "failed");
});

test("a capped session is recognised, though it exits with code 0", () => {
  const capped = event({ subtype: "error_max_budget_usd", is_error: true, total_cost_usd: 0.004 });
  assert.equal(readSession(capped, 0).status, "cost cap");
  assert.equal(readSession('{"type":"assistant","mess', 124).status, "time cap");
});

test("the prompt goes in as input, and the issue's text never reaches the command", async () => {
  let call;
  await runSession("box", { prompt: "$(id)", schema: {}, model: "m", budgetUsd: 1, minutes: 2, tools: ["Bash"] },
    async (program, args, options) => {
      call = { args, options };
      return { code: 0, stdout: Buffer.from(""), stderr: "" };
    });
  assert.equal(call.options.input, "$(id)");
  assert.ok(!call.args.includes("$(id)"));
  assert.ok(call.args.includes("120"));
});

test("text from outside cannot rewrite what the operator reads", () => {
  assert.equal(plain("ok\u001b[2K\u001b[1Agone"), "ok\uFFFD[2K\uFFFD[1Agone");
  assert.equal(plain("a\u202Eb\u200Bc"), "a\uFFFDb\uFFFDc");
  assert.equal(oneLine("a\r\n  [o] allow\tb"), "a [o] allow b");
  assert.equal(plain("été 😀"), "été 😀");
});

test("a text is wrapped under its label, and a long word is not cut", () => {
  assert.equal(wrap("one two three four", { label: "  A", indent: 5, width: 13 }),
    "  A  one two\n     three\n     four");
  assert.equal(wrap("a https://example.org/long b", { width: 6 }), "a\nhttps://example.org/long\nb");
  assert.equal(wrap(""), "");
});

test("the operator is asked until the answer is one of the choices, and an ended input is no answer", async () => {
  const output = { text: "", write(text) { this.text += text; } };
  const told = [];
  const term = terminal({ input: Readable.from(["yes\n", "A\n"]), output, tell: async (title) => told.push(title) });
  assert.equal(await term.ask("Question?", { a: "accept", r: "refuse" }), "a");
  assert.equal(await term.ask("Again?", { a: "accept" }), undefined);
  assert.deepEqual(told, ["Question?", "Again?"]);
  term.close();
});

test("the record survives, and only one run holds the lock", async () => {
  const root = mkdtempSync(join(tmpdir(), "factory-record-"));
  try {
    const record = await openRecord("BLOG-1", root);
    record.data.costUsd = 2;
    await record.save();
    assert.equal((await openRecord("BLOG-1", root)).data.costUsd, 2);
    await assert.rejects(openRecord("../BLOG-1", root), /Not an issue key/);
    await withLock(() => assert.rejects(withLock(() => {}, root), /under way/), root);
    // A process that is gone: pids stay below this.
    writeFileSync(join(root, "lock"), "99999999");
    assert.equal(await withLock(async () => "ran", root), "ran");
    assert.equal(existsSync(join(root, "lock")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a restricted issue is not found, and a JIRA problem is not taken for one", async () => {
  const answer = (status, body) => async () => ({ status, ok: status < 400, json: async () => body });
  assert.equal(await readIssue("BLOG-1", answer(404)), undefined);
  assert.equal(await readIssue("BLOG-1", answer(401)), undefined);
  await assert.rejects(readIssue("BLOG-1", answer(503)), /503/);
  const issue = await readIssue("BLOG-1", answer(200, { fields: { summary: "T", assignee: { name: "x" } } }));
  assert.equal(issue.assignee, "x");
});

test("only the pull requests of this very issue count", async () => {
  const list = [
    { title: "BLOG-27: other", body: "", headRefName: "a", url: "no" },
    { title: "Fix", body: "See blog-2.", headRefName: "a", url: "body" },
    { title: "Fix", body: "", headRefName: "BLOG-2-fix", url: "branch" },
    { title: "XBLOG-2: other", body: "", headRefName: "a", url: "no" },
  ];
  const runner = async () => ({ code: 0, stdout: Buffer.from(JSON.stringify(list)), stderr: "" });
  assert.deepEqual(await openPullRequests("BLOG-2", "x/y", runner), ["body", "branch"]);
  await assert.rejects(openPullRequests("BLOG-2", "x/y", async () => ({ code: 1, stdout: "", stderr: "offline" })),
    /offline/);
});

test("an issue cannot end its own block in the prompt", async () => {
  const [one, two] = [await triagePrompt({ title: "a" }), await triagePrompt({ title: "a" })];
  const marker = /ISSUE-[0-9a-f-]{36}/.exec(one)[0];
  assert.equal(one.split(marker).length, 3);
  assert.match(await triagePrompt({ title: "a" }, { versions: ["9.4"] }), /"versions": \[\s+"9\.4"/);
  assert.ok(!two.includes(marker));
});
