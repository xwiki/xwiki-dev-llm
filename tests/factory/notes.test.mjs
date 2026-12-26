import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { notesOf, notesOfSession } from "../../factory/lib/notes.mjs";

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-notes-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const output = (content) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content }] } });
const texts = (log) => notesOfSession(log).map(({ text }) => text);

test("a log shows the requests, the commands and the answers that failed", () => {
  // As in the runs of BLOG-216, BLOG-272 and JIRA-114.
  assert.deepEqual(texts([
    output("  File \"x.py\", line 17\nurllib.error.HTTPError: HTTP Error 403: \n"),
    output([{ type: "text", text: "HTTP/1.1 500 Internal Server Error" }]),
    output("Exit code 2\nModuleNotFoundError: No module named 'PIL'"),
    output("/bin/bash: line 1: file: command not found"),
    output("Output does not match required schema: /scenario: must NOT have more than 160 characters (got 162)"),
  ].join("\n")), ["HTTP 403", "HTTP 500", "The Python module PIL", "file",
    "/scenario: must NOT have more than 160 characters (got 162)"]);
});

test("what only looks like a failure is not noted", () => {
  assert.deepEqual(texts([
    output("403- #set ($x = 1)"), output("HTTP/1.1 200 OK"), output("The page answers 403 to a guest"),
    // What the session wrote itself, and a line that was cut.
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "HTTP Error 403" }] } }),
    JSON.stringify({ type: "user", message: { content: "HTTP Error 403" } }),
    output("HTTP Error 403").slice(0, 60),
  ].join("\n")), []);
});

test("the notes of a run come from its record and from the logs of all its sessions", async () => {
  const folder = join(root, "runs", "BLOG-1");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "run.json"), JSON.stringify({
    trouble: [{ stage: "fix", text: "Tests fail" }, { stage: "fix", text: "Tests fail" }],
    workedAround: [{ stage: "show", text: "No `file`: I read the first bytes." }],
    stages: { triage: {}, show: {}, fix: {
      refusals: [{ kind: "ask", site: "x.org:443" }, { kind: "noise", site: "google.com:80" }],
      result: { checked: { checks: [
        "Functional test A passes on the second try only (1 tests).", "Build passes."] } } } },
  }));
  writeFileSync(join(folder, "triage-1-1.jsonl"), output("file: command not found"));
  writeFileSync(join(folder, "show-1-1.jsonl"), output("HTTP Error 403"));
  writeFileSync(join(folder, "show-2-1.jsonl"), output("HTTP Error 403"));
  writeFileSync(join(folder, "fix-check-1-1.log"), output("HTTP Error 404"));
  assert.deepEqual((await notesOf(root, "BLOG-1")).map(({ stage, text, times }) => [stage, text, times]), [
    ["triage", "file", 1], ["show", "No `file`: I read the first bytes.", 1],
    ["show", "HTTP 403", 2], ["fix", "Tests fail", 2], ["fix", "x.org:443", 1],
    ["fix", "Functional test A passes on the second try only (1 tests).", 1]]);
});
