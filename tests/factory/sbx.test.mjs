import assert from "node:assert/strict";
import { test } from "node:test";
import { afterAwake, execIn, pipe, run, sbx } from "../../factory/lib/sbx.mjs";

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
  const waking = '{"level":"WARN"}\nerror: cannot look up sandbox \'box\': docker login service unavailable: the host '
    + "is not fully awake docker session could not be refreshed due to a network issue; this should resolve "
    + "automatically, try again shortly";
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

test("a clock set back lengthens no limit, and what a script prints does not run it again", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let time = 0;
  let ended = false;
  afterAwake(10_000, () => {
    ended = true;
  }, { now: () => time });
  for (const ms of [-3_600_000, 5000, 5000]) {
    time += ms;
    t.mock.timers.tick(5000);
  }
  assert.equal(ended, true);
  let ran = 0;
  const { code } = await execIn("box", "false", {}, async () => {
    ran += 1;
    return { code: 1, stdout: Buffer.from(""), stderr: "The docker login service unavailable page says: try again" };
  });
  assert.deepEqual([code, ran], [1, 1]);
});

test("pipe says which of the two programs failed, and why", async () => {
  await pipe(["echo", "a"], ["grep", "-q", "a"]);
  await assert.rejects(pipe(["yes"], ["bash", "-c", "echo full >&2; exit 4"]), /^Error: bash failed \(4\): full$/);
  await assert.rejects(pipe(["bash", "-c", "echo gone >&2; exit 3"], ["cat"]), /bash failed \(3\): gone/);
  await assert.rejects(pipe(["sleep", "5"], ["cat"], { timeout: 50 }), /failed .*no answer within 0.05 s/);
  await assert.rejects(pipe(["no-such-program-here"], ["cat"]), /ENOENT/);
});
