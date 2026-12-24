import assert from "node:assert/strict";
import { test } from "node:test";
import {
  correctIssue, createVersion, fieldsToClose, fieldsToCorrect, readClosing, readProject,
} from "../../factory/lib/issue-fields.mjs";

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

const NOW = { fix: [], tests: [], documentation: [], releaseNotes: [], assignee: [], resolution: [], affects: ["2.0"],
  type: ["Bug"] };
const LANDING = { files: ["a/src/test/java/BTest.java", "a/src/main/java/C.java"],
  branches: [{ name: "master", version: "3.0" }] };
const toClose = ({ now, landing, versions = ["1.9", "3.0"], ...more } = {}) =>
  fieldsToClose({ now: { ...NOW, ...now }, versions, released: ["1.0", "2.0"] },
    { landing: { ...LANDING, ...landing }, kinds: [], me: "op", ...more });
const said = ({ changes }) => changes.map(({ field, to }) => `${field} ${to}`);

test("what the merge tells is proposed, and the issue is closed last", () => {
  const all = toClose();
  assert.deepEqual(said(all), ["fix 3.0", "tests Unit", "documentation N/A", "releaseNotes N/A", "assignee op",
    "resolution Fixed"]);
  assert.match(all.changes[0].text, /^Fix version: none → 3\.0\. The fix is in master\.$/);
  const files = ["x/FooIT.java", "y/foo.test.ts"];
  assert.ok(said(toClose({ landing: { files } })).includes("tests Unit,Integration"));
  assert.ok(!said(toClose({ landing: { files: [] } })).some((one) => one.startsWith("tests")));
});

test("a version is found as JIRA names it, and the issue stays open without one", () => {
  const two = { branches: [{ name: "master", version: "3.0" }, { name: "stable-1.x", version: "1.9" }] };
  assert.equal(said(toClose({ landing: two }))[0], "fix 3.0,1.9");
  assert.equal(said(toClose({ versions: ["3.0-rc-1"] }))[0], "fix 3.0-rc-1");
  const without = toClose({ versions: [] });
  assert.deepEqual([without.missing, without.toCreate], [["3.0, for the branch master"], ["3.0"]]);
  const oneUnknown = { branches: [{ name: "master" }, { name: "b", version: "4.0" }] };
  assert.deepEqual(toClose({ landing: oneUnknown }).toCreate, []);
  assert.ok(!said(without).some((one) => /^(fix|resolution)/.test(one)));
  assert.match(toClose({ landing: { branches: [{ name: "master" }] } }).missing[0], /does not tell it/);
});

test("the documentation of a change that users may read about is left to the operator", () => {
  for (const one of [toClose({ kinds: ["ui"] }), toClose({ now: { type: ["Improvement"] } })]) {
    assert.ok(!said(one).some((text) => /N\/A/.test(text)));
    assert.match(one.notes[0], /Documentation, Documentation in Release Notes/);
  }
  assert.ok(said(toClose({ kinds: ["legacy"] })).includes("documentation N/A"));
});

test("what a person already filled in stays", () => {
  const now = { fix: ["2.5"], tests: ["Integration"], documentation: ["https://x"], releaseNotes: ["https://y"],
    assignee: ["ann"], resolution: ["Fixed"] };
  assert.deepEqual(said(toClose({ now })), ["fix 2.5,3.0", "tests Integration,Unit"]);
  assert.match(toClose({ now: { resolution: ["Duplicate"] } }).notes[0], /closed, as Duplicate/);
  assert.deepEqual(said(toClose({ now: { ...now, fix: ["3.0"], tests: ["Unit"] } })), []);
});

test("an older cause found by the fix corrects the affects version, when it is a release", () => {
  assert.ok(said(toClose({ affects: "1.0" })).includes("affects 1.0"));
  for (const affects of ["", undefined, "3.0", "nonsense"]) {
    assert.ok(!said(toClose({ affects })).some((one) => one.startsWith("affects")));
  }
});

test("the fields are read whatever their form", async () => {
  const fields = { fixVersions: [{ name: "3.0" }], customfield_10031: [{ value: "Unit" }], customfield_10270: "N/A",
    customfield_10273: null, assignee: { name: "op" }, resolution: null, versions: [], issuetype: { name: "Bug" } };
  const get = async (url) => Response.json(url.includes("/project/")
    ? { versions: [{ name: "3.0", released: false }, { name: "2.0", released: true }] } : { fields });
  assert.deepEqual(await readClosing("BLOG-1", get), { versions: ["3.0", "2.0"], released: ["2.0"],
    now: { fix: ["3.0"], tests: ["Unit"], documentation: ["N/A"], releaseNotes: [], assignee: ["op"], resolution: [],
      affects: [], type: ["Bug"] } });
});

test("an issue is closed once its fields are right, by the way JIRA offers", async () => {
  const fields = {};
  const sent = [];
  let transitions = [{ id: "4", to: { name: "In Progress" } }, { id: "2", to: { name: "Closed" } }];
  const request = async (url, { method, body }) => {
    if (method === "GET") return Response.json(url.endsWith("/transitions") ? { transitions } : { fields });
    const data = JSON.parse(body);
    sent.push(data);
    Object.assign(fields, data.fields);
    return new Response(null, { status: 204 });
  };
  const { changes } = toClose();
  await correctIssue("BLOG-1", changes, { token: "secret", request });
  assert.deepEqual(sent, [{ fields: { fixVersions: [{ name: "3.0" }], customfield_10031: [{ value: "Unit" }],
    customfield_10270: "N/A", customfield_10273: "N/A", assignee: { name: "op" } } },
  { transition: { id: "2" }, fields: { resolution: { name: "Fixed" } } }]);
  await correctIssue("BLOG-1", changes, { token: "secret", request });
  assert.equal(sent.length, 2);
  fields.resolution = { name: "Duplicate" };
  await assert.rejects(correctIssue("BLOG-1", changes, { token: "secret", request }), /Someone changed this field/);
  fields.resolution = null;
  transitions = [];
  await assert.rejects(correctIssue("BLOG-1", changes, { token: "secret", request }), /does not let you close/);
});

test("a version is created once, and a refusal is told plainly", async () => {
  const versions = [{ name: "2.0" }];
  const sent = [];
  const request = async (url, { method, body, headers }) => {
    assert.equal(headers.Authorization, "Bearer secret");
    if (method === "GET") return Response.json(versions);
    sent.push([url.replace(/.*\/2\//, ""), JSON.parse(body)]);
    versions.push(JSON.parse(body));
    return Response.json({}, { status: 201 });
  };
  await createVersion("BLOG", "3.0", { token: "secret", request });
  await createVersion("BLOG", "3.0", { token: "secret", request });
  assert.deepEqual(sent, [["version", { name: "3.0", project: "BLOG" }]]);
  await assert.rejects(createVersion("BLOG", "4.0", { token: "secret",
    request: async () => new Response("", { status: 403 }) }), /may not add a version to BLOG/);
});
