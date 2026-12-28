import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUIRED_SETTINGS } from "../../factory/lib/policy.mjs";
import { checkSetup, describeSetup } from "../../factory/lib/setup.mjs";
import { templateName } from "../../factory/lib/template.mjs";

const [repository, tag] = (await templateName()).split(":");
const READY = {
  "sbx version": "v0.57.0", "sbx diagnose": JSON.stringify({ checks: [{ name: "Daemon", status: "pass" }] }),
  "sbx settings": JSON.stringify(Object.entries(REQUIRED_SETTINGS).map(([key, value]) => ({ key, value }))),
  "sbx policy": JSON.stringify({ rules: [] }), "sbx secret": "anthropic\n",
  "sbx template": JSON.stringify([{ repository, tag }]),
  "gh --version": "gh version 2.103.3 (2026-10-26)", "gh auth": "", "claude auth": "{}", "docker info": "29.9.3",
};
/** What a machine whose programs answer as `answers` lacks; one without an answer is not there. */
const setup = (answers, options) => checkSetup({
  env: { JIRA_API_TOKEN: "x", OPENPROJECT_API_TOKEN: "x" }, memory: 32 * 1024 ** 3, free: async () => 100,
  runner: async (program, args) => {
    const answer = answers[`${program} ${args.filter((arg) => arg !== "--no-input")[0]}`];
    if (answer === undefined) throw new Error("ENOENT");
    return { code: 0, stdout: Buffer.from(answer), stderr: "" };
  }, ...options });
const missing = (needs) => needs.filter(({ ok }) => !ok).map(({ name }) => name);

test("a machine that has all can start, and one without Docker Sandboxes is told of that first", async () => {
  const ready = await setup(READY);
  assert.deepEqual(missing(ready), []);
  assert.match(describeSetup(ready).at(-1), /can start/);
  const none = await setup({});
  assert.deepEqual(missing(none), ["Docker Sandboxes", "Claude on this machine", "GitHub's command line", "Docker"]);
  assert.match(describeSetup(none).join("\n"), /`sbx` is missing\n {4}Install it: https:[^]*to do, from the top/);
});

test("each thing that is missing comes with what to do", async () => {
  const needs = async (more, options) => {
    const found = (await setup({ ...READY, ...more }, options)).filter(({ ok }) => !ok);
    assert.equal(found.length, 1);
    return `${found[0].detail} > ${found[0].todo.join(" > ")}`;
  };
  assert.match(await needs({ "sbx diagnose": JSON.stringify({ checks: [
    { name: "Authentication", status: "fail", message: "not signed in", hint: "Run sbx login" }] }) }),
  /not signed in > Run sbx login/);
  const settings = JSON.parse(READY["sbx settings"]);
  settings[0].value = "true";
  assert.match(await needs({ "sbx settings": JSON.stringify(settings) }),
    /open today: ssh\.agent[^>]* > sbx settings set ssh\.agent\w+ false > sbx daemon restart/);
  assert.match(await needs({ "sbx policy": undefined }), /could not be read > .*sbx policy ls > .*init deny-all/);
  assert.match(await needs({ "sbx policy": JSON.stringify({ rules: [{ scope: "global", decision: "allow",
    resource_type: "network", resources: ["github.com"] }] }) }), /can reach github\.com > Look at your rules/);
  // Another version of `sbx` can answer something else.
  assert.match(await needs({ "sbx settings": "{}" }), /could not be read > See why: sbx settings ls/);
  assert.match(await needs({ "sbx diagnose": "{}" }), /gives no report/);
  assert.match(await needs({ "sbx template": undefined }), /does not answer/);
  assert.match(await needs({ "sbx secret": "" }), /no sandbox can use Claude yet > .*\/login/);
  assert.match(await needs({ "gh auth": undefined }), /not logged in > gh auth login/);
  assert.match(await needs({ "sbx template": "[]" }), /not built yet > node factory\/factory\.mjs template/);
  // The factory starts without these.
  const without = [[{ "gh --version": "gh version 2.80.0" }], [{}, { env: { JIRA_API_TOKEN: "x" } }],
    [{}, { memory: 2e10 }], [{}, { free: async () => 9 }]];
  for (const [more, options] of without) {
    await needs(more, options);
    assert.match(describeSetup(await setup({ ...READY, ...more }, options)).join("\n"), /\(optional\)[^]*can start/);
  }
});
