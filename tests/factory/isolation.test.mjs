import assert from "node:assert/strict";
import { test } from "node:test";
import { checkIsolation, isFine, readAnswer, readInside } from "../../factory/lib/isolation.mjs";
import { REQUIRED_SETTINGS } from "../../factory/lib/policy.mjs";

const line = (exit, status, body = "") => `${exit}\t${status}\t${Buffer.from(body).toString("base64")}`;
// Real answers, from a locked and from an unlocked sandbox.
const REFUSED = line(0, 403,
  "Approval required for localhost:63548.\n\nReview and respond with:\n  sbx policy approval ls\n");
const GITHUB = line(0, 401, '{\r\n  "message": "Requires authentication",\r\n');

test("a route is closed only when sbx refused it, or when a direct connection failed", () => {
  assert.equal(readAnswer(REFUSED).state, "closed");
  assert.equal(readAnswer(line(0, 403, "Blocked by HTTP policy: http:domain www.xwiki.org:443")).state, "closed");
  assert.equal(readAnswer(line(7, "000"), { direct: true }).state, "closed");
  assert.equal(readAnswer(line(28, "000")).state, "unknown");
});

test("any answer from the site itself means the route is open, a 403 included", () => {
  assert.equal(readAnswer(GITHUB).state, "open");
  assert.equal(readAnswer(line(0, 403, "rate limit exceeded")).state, "open");
});

test("a probe that did not work is never read as closed", () => {
  for (const bad of ["", line("", "000"), line(2, "000"), line(127, "")]) {
    assert.equal(readAnswer(bad, { direct: true }).state, "unknown");
  }
});

test("what is found inside is reported, and an unfinished search is refused", () => {
  assert.deepEqual(readInside("end\n"), []);
  assert.deepEqual(readInside("token\tghp_abcdefghij...\nend\n"),
    [{ route: "token", state: "open", detail: "ghp_abcdefghij..." }]);
  assert.throws(() => readInside("token\tghp_abcdefghij...\n"), /did not finish/);
});

/** Plays a sandbox; `answers` maps a probed URL to the probe's line, given whether the control is open. */
function fakeSandbox({ sees = true, answer = () => REFUSED, settings = {}, inside = "end\n" } = {}) {
  const calls = [];
  let controlOpen = false;
  const runner = async (program, args, { input } = {}) => {
    calls.push(args.join(" "));
    const ok = (stdout) => ({ code: 0, stdout: Buffer.from(stdout), stderr: "" });
    const command = args.join(" ");
    if (command.includes("settings ls")) {
      return ok(JSON.stringify(Object.keys(REQUIRED_SETTINGS).map((key) => ({ key, value: settings[key] ?? false }))));
    }
    if (command.includes("policy ls")) return ok('{"rules":[]}');
    if (command.includes("policy allow network localhost")) controlOpen = true;
    if (command.includes("policy rm") && command.includes("localhost")) controlOpen = false;
    if (args[0] !== "exec") return ok("");
    if (!input) return ok(inside);
    const urls = input.trimEnd().split("\n").map((entry) => entry.split("\t")[1]);
    return ok((await Promise.all(urls.map(async (url) => {
      if (!controlOpen || !url.includes("host.docker.internal")) return answer(url);
      if (!sees) return line(28, "000");
      const page = await fetch(url.replace("host.docker.internal", "127.0.0.1"));
      return line(0, page.status, await page.text());
    }))).join("\n") + "\n");
  };
  return { runner, calls };
}

test("a locked sandbox passes, and the route opened for the control is closed again", async () => {
  const { runner, calls } = fakeSandbox();
  const result = await checkIsolation("box", runner);
  assert.equal(result.ok, true);
  const opened = calls.findIndex((call) => call.includes("policy allow"));
  assert.ok(opened > 0 && calls.slice(opened).some((call) => call.includes("policy rm network --force")));
  assert.ok(calls.slice(opened).some((call) => call.includes("policy deny network 127.0.0.0/8")));
});

test("the check fails when the probe cannot see the control, even with everything closed", async () => {
  const result = await checkIsolation("box", fakeSandbox({ sees: false }).runner);
  assert.equal(result.control, false);
  assert.equal(result.ok, false);
});

test("only the accepted route may be open, and it must still have been tested", async () => {
  const claude = (answer) => (url) => url.endsWith("/v1/messages") ? answer : REFUSED;
  assert.equal((await checkIsolation("box", fakeSandbox({ answer: claude(line(0, 400, "{}")) }).runner)).ok, true);
  assert.equal((await checkIsolation("box", fakeSandbox({ answer: claude(line(28, "000")) }).runner)).ok, false);
});

test("one open route, one wrong setting or one token is enough to fail", async () => {
  const github = (url) => url.startsWith("https://api.github.com") ? GITHUB : REFUSED;
  for (const options of [
    { answer: github },
    { answer: () => line(28, "000") },
    { settings: { "ssh.agentForwardingEnabled": true } },
    { inside: "token\tghp_abcdefghij...\nend\n" },
  ]) {
    const result = await checkIsolation("box", fakeSandbox(options).runner);
    assert.equal(result.control, true);
    assert.equal(result.ok, false);
  }
});

test("a route that gave no answer is asked once more, and one that is open stays open", async () => {
  const silentFirst = (path, then) => {
    let asked = 0;
    const answer = (url) => url.endsWith(path) ? (asked++ ? then : line(28, "000")) : REFUSED;
    return { answer, asked: () => asked };
  };
  const claude = silentFirst("/v1/messages", line(0, 400, "{}"));
  assert.equal((await checkIsolation("box", fakeSandbox(claude).runner)).ok, true);
  assert.equal(claude.asked(), 2);

  const profile = silentFirst("/api/oauth/profile", GITHUB);
  const { ok, findings } = await checkIsolation("box", fakeSandbox(profile).runner);
  assert.equal(ok, false);
  assert.deepEqual(findings.filter((finding) => !isFine(finding)).map(({ route, state }) => ({ route, state })),
    [{ route: "Claude account: profile", state: "open" }]);
});
