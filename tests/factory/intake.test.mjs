import assert from "node:assert/strict";
import { test } from "node:test";
import { openIssues } from "../../factory/lib/intake.mjs";
import { turnOf } from "../../factory/lib/queue.mjs";

const answering = (issues, asked) => async (url) => {
  asked.push(new URL(url).searchParams.get("jql"));
  return { ok: true, json: async () => ({ issues: issues.map(([key, created]) => ({ key, fields: { created } })) }) };
};

test("only what was created since the factory first looked is new", async () => {
  const asked = [];
  const get = answering([["BLOG-1", "2026-12-25T23:30:00.000+0100"],
    ["BLOG-2", "2026-12-26T00:30:00.000+0100"]], asked);
  const search = { projects: ["BLOG", "JIRA"], types: ["Bug"] };
  assert.deepEqual(await openIssues({ ...search, since: "2026-12-25T23:00:00.000Z" }, get), ["BLOG-2"]);
  assert.match(asked[0], /^project in \("BLOG","JIRA"\) .*issuetype in \("Bug"\) AND created >= "2026-12-24" ORDER BY/);
  assert.deepEqual(await openIssues(search, get), ["BLOG-1", "BLOG-2"]);
  assert.doesNotMatch(asked[1], /created >=|not in \(BLOG/);
  await openIssues({ ...search, known: ["BLOG-7", "JIRA-8"] }, get);
  assert.match(asked[2], / AND key not in \(BLOG-7,JIRA-8\) ORDER BY/);
});

test("the Triage of an issue that the factory suggests comes after everything else", () => {
  assert.equal(turnOf("triage", { proposed: "new" }), "proposed");
  assert.equal(turnOf("triage", {}), "triage");
  assert.equal(turnOf("reproduce", { proposed: "new" }), "reproduce");
});
