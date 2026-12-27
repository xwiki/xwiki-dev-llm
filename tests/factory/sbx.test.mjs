import assert from "node:assert/strict";
import { test } from "node:test";
import { afterAwake, execIn, run, sbx } from "../../factory/lib/sbx.mjs";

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

test("the time that the machine sleeps is not counted", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let time = 0;
  let ended = false;
  const pass = (ms) => {
    time += ms;
    t.mock.timers.tick(5000);
  };
  afterAwake(30_000, () => {
    ended = true;
  }, { now: () => time });
  pass(5000);
  // An hour with the lid closed: it counts as two intervals.
  pass(3_600_000);
  for (let i = 0; i < 2; i += 1) pass(5000);
  assert.equal(ended, false);
  pass(5000);
  assert.equal(ended, true);
});

test("sbx is asked again while the machine wakes up, and only then", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waking = "error: docker login service unavailable: the host is not fully awake docker session could not be "
    + "refreshed due to a network issue; this should resolve automatically, try again shortly";
  const answers = [waking, waking, undefined];
  let asked = 0;
  const runner = async () => {
    const stderr = answers[asked];
    asked += 1;
    return { code: stderr ? 1 : 0, stdout: Buffer.from("done"), stderr: stderr ?? "" };
  };
  const ended = execIn("box", "true", {}, runner);
  for (let i = 0; i < 2; i += 1) {
    await new Promise(setImmediate);
    t.mock.timers.tick(10_000);
  }
  assert.equal((await ended).stdout.toString(), "done");
  assert.equal(asked, 3);

  let once = 0;
  await assert.rejects(sbx(["rm", "box"], {}, async () => {
    once += 1;
    return { code: 1, stdout: Buffer.from(""), stderr: "no such sandbox" };
  }), /no such sandbox/);
  assert.equal(once, 1);
});
