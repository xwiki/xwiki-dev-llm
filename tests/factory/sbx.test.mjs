import assert from "node:assert/strict";
import { test } from "node:test";
import { execIn, run, sbx } from "../../factory/lib/sbx.mjs";

test("run reports the program's own exit code and output", async () => {
  const result = await run("bash", ["-c", "cat; echo problem >&2; exit 3"], { input: "in" });
  assert.equal(result.code, 3);
  assert.equal(result.stdout.toString(), "in");
  assert.equal(result.stderr, "problem\n");
});

test("run rejects instead of returning a cut result", async () => {
  await assert.rejects(run("sleep", ["5"], { timeout: 50 }), /no answer within/);
  await assert.rejects(run("no-such-program-here", []), /ENOENT/);
});

test("an sbx failure is told apart from the command's own failure", async () => {
  const answer = (code) => async () => ({ code, stdout: Buffer.from(""), stderr: "why" });
  assert.equal((await execIn("box", "false", {}, answer(1))).code, 1);
  await assert.rejects(execIn("box", "true", {}, answer(125)), /could not run a command in box: why/);
  await assert.rejects(sbx(["ls"], {}, answer(1)), /sbx ls failed \(1\): why/);
});
