import assert from "node:assert/strict";
import { test } from "node:test";
import { correctIssue, fieldsToCorrect, readProject } from "../../factory/lib/issue-fields.mjs";

const ISSUE = { key: "BLOG-1", type: "Bug", priority: "Major", affects: ["2.0"], components: [], labels: ["a"],
  links: ["relates to BLOG-2: Other"] };
const PROJECT = { versions: ["1.0", "2.0"], components: ["UI"], types: ["Bug", "Task"], priorities: ["Major"] };
const correct = (field, ...values) => ({ field, values, why: "Because." });
const proposed = (corrections, more = {}) =>
  fieldsToCorrect(ISSUE, PROJECT, { corrections, links: [], description: "", ...more });

test("only corrections that JIRA can take, and that change something, are proposed", () => {
  const { changes } = proposed([correct("affects", "1.0"), correct("components", "UI"), correct("labels")]);
  assert.deepEqual(changes.map(({ text }) => text), ["Affects version: 2.0 → 1.0. Because.",
    "Component: none → UI. Because.", "Labels: a → none. Because."]);
  for (const wrong of [correct("affects", "3.0"), correct("affects"), correct("affects", "2.0"), correct("type", "Bug"),
    correct("type", "Bug", "Task"), correct("priority", "Huge"), correct("components", "Other"),
    correct("labels", "Two words")]) {
    assert.deepEqual(proposed([wrong]).changes, [], JSON.stringify(wrong));
  }
  assert.equal(proposed([correct("affects", "1.0"), correct("affects", "1.0", "2.0")]).changes.length, 1);
});

test("a link is proposed once, and not when the issue has it", () => {
  const links = ["BLOG-2", "BLOG-1", "BLOG-22", "BLOG-22", "../x"].map((key) =>
    ({ relation: "is caused by", key, why: "It broke it." }));
  assert.deepEqual(proposed([], { links }).changes.map(({ text }) => text),
    ["New link: is caused by BLOG-22. It broke it."]);
});

test("a missing affects version is told, except in a project without versions", () => {
  const none = { ...ISSUE, affects: [] };
  const nothing = { corrections: [], links: [], description: "" };
  assert.match(fieldsToCorrect(none, PROJECT, nothing).notes[0], /no affects version/);
  assert.deepEqual(fieldsToCorrect(none, { ...PROJECT, versions: [] }, nothing).notes, []);
  assert.match(proposed([], { description: "The steps." }).notes[0], /The steps/);
});

test("only released versions can be affected", async () => {
  const versions = [{ name: "1.0", released: true }, { name: "2.0", released: false }];
  const project = await readProject("BLOG", async () => Response.json({ versions, components: [{ name: "UI" }] }));
  assert.deepEqual([project.versions, project.components], [["1.0"], ["UI"]]);
});

/** A JIRA with one issue. */
function jira({ versions = ["2.0"], ignores = false, refusesLinks = 0 } = {}) {
  const fields = { issuetype: { name: "Bug" }, versions: versions.map((name) => ({ name })), labels: ["a"],
    issuelinks: [] };
  const sent = [];
  let refusals = refusesLinks;
  const request = async (url, { method, headers, body }) => {
    assert.equal(headers.Authorization, "Bearer secret");
    if (method === "GET") return Response.json({ fields });
    if (url.endsWith("/issueLink") && refusals > 0) {
      refusals -= 1;
      return new Response("No such type", { status: 404 });
    }
    const data = JSON.parse(body);
    sent.push([method, url.replace(/.*\/2\//, ""), data]);
    if (data.fields && !ignores) Object.assign(fields, data.fields);
    if (data.type) fields.issuelinks.push({ inwardIssue: data.inwardIssue });
    return new Response(null, { status: 204 });
  };
  return { sent, go: (changes) => correctIssue("BLOG-1", changes, { token: "secret", request }) };
}
const CHANGES = [{ field: "affects", from: ["2.0"], to: ["1.0"], text: "A" },
  { field: "labels", from: ["a"], to: ["b"] },
  { field: "type", from: ["Bug"], to: ["Task"] }, { field: "link", relation: "is caused by", key: "BLOG-9" }];

test("the corrections are sent in the form JIRA wants, and not twice after a failure", async () => {
  const { sent, go } = jira({ refusesLinks: 1 });
  await assert.rejects(go(CHANGES), /JIRA answered 404\. No such type/);
  await go(CHANGES);
  assert.deepEqual(sent, [
    ["PUT", "issue/BLOG-1", { fields: { versions: [{ name: "1.0" }], labels: ["b"], issuetype: { name: "Task" } } }],
    ["POST", "issueLink",
      { type: { name: "Causality" }, inwardIssue: { key: "BLOG-9" }, outwardIssue: { key: "BLOG-1" } }],
  ]);
});

test("a field that someone changed meanwhile is left alone, and a change that JIRA drops is told", async () => {
  const changed = jira({ versions: ["1.5"] });
  await assert.rejects(changed.go(CHANGES), /Someone changed this field/);
  assert.deepEqual(changed.sent, []);
  await assert.rejects(jira({ ignores: true }).go(CHANGES), /does not show it/);
});
