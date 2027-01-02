import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createIssue } from "../../factory/lib/openproject.mjs";
import { world } from "../../factory/lib/run/world.mjs";
import { PUBLISHES, asSecret, goPrivately, isSecret, secretKey, stayPrivate, titleOf } from "../../factory/lib/secret.mjs";
import { runSession, securityPlugin, sendPlugin } from "../../factory/lib/session.mjs";
import { choicesAt, stopOf } from "../../factory/lib/stop.mjs";

const KEY = "BLOG-1";
const AT = Date.parse("2026-12-30T20:00:00Z");
const FOUND = { fix: { attempts: 1, stopped: "A guest can read it", isVulnerability: true } };

test("a private run can use nothing that publishes", async () => {
  // What a name like these does without anyone else reading it: in the sandbox, on this machine or in the tracker,
  // where asSecret() has its own rules.
  const inside = ["sendPatch", "sendImages", "sendPictures", "sendFiles", "sendRuns", "mergeIntoMain", "createVersion",
    "createIssue", "attachToIssue", "correctIssue", "addFact", "writeRules", "createAdvisory"];
  const named = Object.keys(world).filter((name) =>
    /^(send|push|post|merge|approve|describe|ask|create|attach|correct|publish|write|comment|add)[A-Z]/.test(name));
  assert.deepEqual(named.filter((name) => !inside.includes(name)).sort(), [...PUBLISHES].sort());
  const outside = asSecret({ key: KEY, secret: { restricted: true } }, world);
  for (const name of PUBLISHES) await assert.rejects(outside[name]({}), /This run is private/);
  // Only what says that it goes to the private fork of an advisory goes out.
  const sent = [];
  const fork = "xwiki/jira-ghsa-aaaa-bbbb-cccc";
  const send = async (what) => sent.push(what);
  const open = asSecret({ key: KEY, repository: "xwiki/jira", secret: {} },
    { sendPullRequest: send, pushCommit: send });
  for (const remote of [undefined, "origin", "https://github.com/xwiki/jira.git",
    "https://github.com/someone/jira-ghsa-aaaa-bbbb-cccc.git", `https://evil.org/${fork}.git`]) {
    await assert.rejects(open.sendPullRequest({ repository: fork, remote }), /is private/);
    await assert.rejects(open.pushCommit({ remote }), /is private/);
  }
  const remote = `https://github.com/${fork}.git`;
  await assert.rejects(open.sendPullRequest({ repository: "xwiki/jira", remote }), /is private/);
  await open.sendPullRequest({ repository: fork, remote });
  await open.pushCommit({ remote });
  assert.equal(sent.length, 2);
  // The title of a confidential issue does not get to a public branch.
  const own = asSecret({ key: KEY, title: "A guest can read it", secret: { restricted: true } }, { land: send });
  await assert.rejects(own.land({ message: "JIRA-1: Fix\n\n* a guest can read it" }), /has the title/);
  await own.land({ message: "JIRA-1: Read it once" });
  assert.equal(sent.length, 3);
});

test("a private run writes to its own issue only when that one is confidential", async () => {
  const seen = [];
  const keep = (name) => async (...args) => {
    seen.push([name, ...args]);
  };
  const outer = { correctIssue: keep("correct"), attachToIssue: keep("attach"), createIssue: keep("create") };
  const comment = [{ field: "comment", to: ["A guest can read it"] }];
  const found = asSecret({ key: KEY, secret: { restricted: false } }, outer);
  await assert.rejects(found.correctIssue(KEY, comment), /BLOG-1 is public/);
  await assert.rejects(found.attachToIssue(KEY, "a.png", ""), /BLOG-1 is public/);
  await assert.rejects(asSecret({ key: KEY, stages: FOUND }, outer).correctIssue(KEY, comment), /is public/);
  await found.correctIssue(KEY, [{ field: "assignee", to: ["op"] }]);
  const given = asSecret({ key: KEY, secret: { restricted: true } }, outer);
  await given.correctIssue(KEY, comment);
  await given.attachToIssue(KEY, "a.png", "");
  await assert.rejects(given.correctIssue("BLOG-2", comment), /BLOG-2 is public/);
  await found.createIssue("BLOG", { title: "T" });
  assert.deepEqual(seen.map(([name]) => name), ["correct", "correct", "attach", "create"]);
  assert.equal(seen.at(-1)[2].confidential, true);
});

test("OpenProject gets no confidential issue, which everyone could read there", async () => {
  await assert.rejects(createIssue("DA", { confidential: true }, { request: () => assert.fail("nothing is sent") }),
    /no confidential issues/);
});

test("a run is private from the stop on a vulnerability until the operator says that anyone may know", () => {
  const data = { key: KEY, title: "A guest can read it", stages: FOUND };
  assert.deepEqual([isSecret(data), titleOf(data)], [true, "🔒 Private work"]);
  assert.equal(isSecret({ ...data, openly: { at: "" } }), false);
  goPrivately(data, { at: AT });
  data.stages = { fix: { attempts: 2, result: {} } };
  assert.deepEqual([isSecret(data), data.secret.restricted, data.raised[0].kinds], [true, false, ["security"]]);
  assert.equal(isSecret({ stages: {} }), false);
});

test("only an issue that was created confidential is the one of the vulnerability", () => {
  const open = { key: "BLOG-300", title: "Public" };
  const data = { key: KEY, secret: { restricted: false }, talk: { created: [open] } };
  assert.equal(secretKey(data), undefined);
  data.talk.created.push({ key: "BLOG-301", title: "Confidential", confidential: true });
  assert.equal(secretKey(data), "BLOG-301");
});

test("a run that stopped at a vulnerability starts again privately, but for one that cannot be private", () => {
  const again = (before) => {
    const data = {};
    stayPrivate(data, before, { at: AT });
    return data.secret?.restricted;
  };
  assert.equal(again({ stages: FOUND }), false);
  assert.equal(again({ secret: { restricted: true } }), true);
  for (const more of [{ openly: { at: "" } }, { taken: { url: "u" } }, { small: {} }, { noSecurity: "No access" }]) {
    assert.equal(again({ stages: FOUND, ...more }), undefined);
  }
  assert.equal(again({ stages: {} }), undefined);
});

test("a run whose pull request is public, or that has no issue, cannot go on privately", () => {
  const ids = (data) => Object.keys(choicesAt(stopOf({ stages: FOUND, ...data }))[0]);
  assert.deepEqual(ids({}), ["p", "w", "n"]);
  for (const data of [{ publish: { url: "u" } }, { taken: { url: "u" } }, { small: {} }]) {
    assert.deepEqual(ids(data), ["g", "w", "n"]);
  }
});

test("the security plugin is the newest one that is enabled, and goes in the sandbox beside the other", async () => {
  const listed = [["xwiki@a", "9.0.0", true], ["xwiki-security@a", "0.4.9", true], ["xwiki-security@b", "0.4.10", true],
    ["xwiki-security@c", "1.0.0", false]].map(([id, version, enabled]) =>
    ({ id, version, enabled, installPath: `/p/${version}` }));
  const says = (stdout, code = 0) => async () => ({ code, stdout: Buffer.from(stdout), stderr: "" });
  assert.equal(await securityPlugin(says(JSON.stringify(listed))), "/p/0.4.10");
  assert.equal(await securityPlugin(says(JSON.stringify(listed.slice(0, 1)))), undefined);
  assert.equal(await securityPlugin(says("", 1)), undefined);
  const folder = mkdtempSync(join(tmpdir(), "factory-plugin-"));
  writeFileSync(join(folder, "a.md"), "");
  const calls = [];
  const runner = async (command, args) => {
    calls.push([command, ...args].join(" "));
    return { code: 0, stdout: Buffer.from('{"type":"result","is_error":false,"structured_output":{}}'), stderr: "" };
  };
  await sendPlugin("one", runner, { folder, to: "xwiki-security" });
  assert.match(calls[0], new RegExp(`^tar cf - -C ${folder} \\.$`));
  assert.match(calls[1], /mkdir -p "\$HOME\/\$1"[^]* xwiki-security$/);
  await runSession("one", { prompt: "", schema: {}, model: "m", budgetUsd: 1, minutes: 1, tools: [] }, runner);
  assert.match(calls[2], /if \[ -d "\$HOME\/xwiki-security" \]; then\s+set -- --plugin-dir "\$HOME\/xwiki-security"/);
});
