import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachToIssue, changesToResolve, correctIssue, createIssue, createVersion, fieldsToClose, fieldsToCorrect,
  problemWithClosing, problemWithResolving, readClosing, readProject,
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
  assert.deepEqual([project.versions, project.unreleased, project.components], [["1.0"], ["2.0"], ["UI"]]);
});

/** A JIRA with one issue. */
function jira({ versions = ["2.0"], ignores = false, refusesLinks = 0, links = [] } = {}) {
  const fields = { issuetype: { name: "Bug" }, versions: versions.map((name) => ({ name })), labels: ["a"],
    issuelinks: links };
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
    // An issue only shows the other end.
    const { type, inwardIssue, outwardIssue } = data;
    if (type) fields.issuelinks.push({ type, ...inwardIssue.key === "BLOG-1" ? { outwardIssue } : { inwardIssue } });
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

test("a link of another kind or in the other direction does not count as the one wanted", async () => {
  const related = { type: { name: "Related" }, outwardIssue: { key: "BLOG-9" } };
  const reversed = { type: { name: "Duplicate" }, inwardIssue: { key: "BLOG-9" } };
  const there = { type: { name: "Duplicate" }, outwardIssue: { key: "BLOG-9" } };
  const sends = async (relation, ...links) => {
    const { sent, go } = jira({ links });
    await go([{ field: "link", relation, key: "BLOG-9", text: "New link." }]);
    return sent.length;
  };
  assert.deepEqual([await sends("duplicates", related), await sends("duplicates", reversed),
    await sends("duplicates", there), await sends("relates to", reversed)], [1, 1, 0, 0]);
});

test("a field that someone changed meanwhile is left alone, and a change that JIRA drops is told", async () => {
  const changed = jira({ versions: ["1.5"] });
  await assert.rejects(changed.go(CHANGES), /Someone changed this field/);
  assert.deepEqual(changed.sent, []);
  await assert.rejects(jira({ ignores: true }).go(CHANGES), /does not show it/);
});

const NOW = { fix: [], tests: [], documentation: [], releaseNotes: [], assignee: [], resolution: [], affects: ["2.0"],
  type: ["Bug"] };
const LANDING = { branches: [{ name: "master", release: "3.0" }] };
const fill = (field, ...values) => ({ field, values, why: "Because." });
const FIELDS = [fill("tests", "Unit"), fill("documentation", "N/A"), fill("releaseNotes", "N/A"),
  fill("assignee", "op")];
const toClose = ({ now, ...more } = {}) => fieldsToClose({ now: { ...NOW, ...now } },
  { landing: LANDING, fields: FIELDS, resolution: { value: "Fixed", why: "" }, notes: [], ...more });
const said = ({ changes }) => changes.map(({ field, to }) => `${field} ${to}`);

test("the fields that the session gives are proposed, and the issue is closed last", () => {
  const all = toClose({ notes: ["Write\nthe page"] });
  assert.deepEqual(said(all), ["fix 3.0", "tests Unit", "documentation N/A", "releaseNotes N/A", "assignee op",
    "resolution Fixed"]);
  assert.equal(all.changes[0].text, "Fix version: none → 3.0. The fix is in master.");
  assert.equal(all.changes[1].text, "Tests: none → Unit. Because.");
  assert.deepEqual(all.notes, ["Write the page"]);
  assert.ok(!said(toClose({ resolution: { value: "", why: "" } })).includes("resolution Fixed"));
});

test("the issue gets the version of each branch, and stays open when one has none", () => {
  const [master, stable] = [{ name: "master", release: "3.0" }, { name: "stable-1.x", release: "1.9" }];
  assert.equal(said(toClose({ landing: { branches: [master, stable] } }))[0], "fix 3.0,1.9");
  assert.equal(said(toClose({ landing: { branches: [master, { ...stable, release: "3.0" }] } }))[0], "fix 3.0");
  const without = said(toClose({ landing: { branches: [master, { ...stable, release: null }] } }));
  assert.equal(without[0], "fix 3.0");
  assert.ok(!without.some((one) => one.startsWith("resolution")));
});

test("what is right already is not proposed, and a version that a person set stays", () => {
  const now = { fix: ["2.5"], tests: ["Unit"], documentation: ["N/A"], releaseNotes: ["N/A"], assignee: ["op"],
    resolution: ["Duplicate"] };
  assert.deepEqual(said(toClose({ now })), ["fix 2.5,3.0"]);
  assert.deepEqual(said(toClose({ now: { ...now, fix: ["3.0"] } })), []);
});

test("an answer that JIRA cannot take is refused", () => {
  const issue = { versions: ["1.0", "2.0", "3.0-beta"], released: ["1.0", "2.0"], components: ["UI"], me: "op" };
  const check = ({ version = "3.0.0", other = "", name = "master" } = {}, ...fields) =>
    problemWithClosing({ branches: [{ name, version, other }], fields }, issue, LANDING);
  assert.equal(check({}, ...FIELDS, fill("affects", "1.0"), fill("components", "UI"),
    fill("documentation", "https://a.b/c https://a.b/d")), undefined);
  for (const version of ["", "3.0-beta", "18.0.0-rc-1"]) assert.equal(check({ version }), undefined);
  assert.match(check({ name: "main" }), /one entry for each of: master/);
  assert.match(check({ version: "the next one" }), /not a version/);
  assert.match(check({ other: "3.0" }), /not a version/);
  for (const wrong of [fill("affects", "3.0"), fill("affects"), fill("components", "Other"), fill("tests", "Manual"),
    fill("documentation", "later"), fill("documentation"), fill("releaseNotes", "N/A", "N/A"),
    fill("documentation", `https://${"a".repeat(255)}`), fill("assignee", "ann")]) {
    assert.match(check({}, wrong), /cannot take this value/, JSON.stringify(wrong));
  }
});

test("the fields are read whatever their form", async () => {
  const fields = { fixVersions: [{ name: "3.0" }], customfield_10031: [{ value: "Unit" }], customfield_10270: "N/A",
    customfield_10273: null, assignee: { name: "op" }, resolution: null, versions: [], issuetype: { name: "Bug" } };
  const types = { "BLOG-2": "Bug", "BLOG-3": "Improvement" };
  const get = async (url) => {
    if (url.includes("/search?")) {
      assert.match(decodeURIComponent(url), /jql=key in \(BLOG-2,BLOG-3\)$/);
      return Response.json({ issues: Object.entries(types).map(([key, name]) =>
        ({ key, fields: { issuetype: { name }, summary: "A title" } })) });
    }
    return Response.json(url.includes("/project/")
      ? { versions: [{ name: "3.0", released: false }, { name: "2.0", released: true }],
        components: [{ name: "UI" }] } : { fields });
  };
  assert.deepEqual((await readClosing("BLOG-1", [], get)).others, {});
  assert.deepEqual(await readClosing("BLOG-1", ["BLOG-2", "BLOG-3"], get), { versions: ["3.0", "2.0"],
    released: ["2.0"], components: ["UI"],
    others: { "BLOG-2": { type: "Bug", title: "A title" }, "BLOG-3": { type: "Improvement", title: "A title" } },
    now: { fix: ["3.0"], tests: ["Unit"], documentation: ["N/A"], releaseNotes: [], assignee: ["op"], resolution: [],
      affects: [], components: [], type: ["Bug"] } });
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
  const again = [{ field: "reopen", text: "Open it" }];
  await assert.rejects(correctIssue("BLOG-1", again, { token: "secret", request }), /does not let you open/);
  transitions = [{ id: "3", to: { name: "Open" } }];
  const opens = async (url, { method, body }) => {
    if (method === "POST") {
      assert.deepEqual(JSON.parse(body), { transition: { id: "3" } });
      fields.resolution = null;
      return new Response(null, { status: 204 });
    }
    return request(url, { method });
  };
  fields.resolution = { name: "Fixed" };
  await correctIssue("BLOG-1", again, { token: "secret", request: opens });
  assert.equal(fields.resolution, null);
  fields.resolution = { name: "Duplicate" };
  await assert.rejects(correctIssue("BLOG-1", changes, { token: "secret", request }), /Someone changed this field/);
  fields.resolution = null;
  transitions = [];
  await assert.rejects(correctIssue("BLOG-1", changes, { token: "secret", request }), /does not let you close/);
});

test("an issue that needs no fix is closed after its comment, which is not sent twice", async () => {
  const issue = { fixVersions: [], assignee: undefined, documentation: ["N/A"], releaseNotes: [] };
  const closing = { resolution: "Solved By", why: "See BLOG-2.", versions: ["3.0"], assignee: "op",
    documentation: "N/A", releaseNotes: "N/A", comment: "Solved by BLOG-2,\nin 3.0." };
  const project = { versions: ["2.0"], unreleased: ["3.0"] };
  assert.equal(problemWithResolving(closing, project, "op"), undefined);
  assert.match(problemWithResolving(closing, project, "other"), /`assignee`/);
  assert.match(problemWithResolving({ ...closing, versions: ["4.0"] }, project, "op"), /no version 4\.0/);
  assert.deepEqual(changesToResolve(issue, { ...closing, resolution: "" }), []);
  assert.match(problemWithResolving({ ...closing, documentation: "later" }, project, "op"), /neither N\/A/);
  const changes = changesToResolve(issue, closing);
  assert.deepEqual(changes.map(({ field }) => field), ["fix", "assignee", "releaseNotes", "comment", "resolution"]);
  const fields = { comment: { comments: [] }, issuelinks: [] };
  const sent = [];
  const request = async (url, { method, body }) => {
    if (method === "GET") {
      return Response.json(url.endsWith("/transitions") ? { transitions: [{ id: "2", to: { name: "Closed" } }] }
        : { fields });
    }
    sent.push(url.split("BLOG-1")[1]);
    const data = JSON.parse(body);
    if (url.endsWith("/comment")) fields.comment.comments.push({ body: data.body.replaceAll("\n", "\r\n") });
    Object.assign(fields, data.fields);
    return new Response(null, { status: 204 });
  };
  await correctIssue("BLOG-1", changes, { token: "secret", request });
  assert.deepEqual(sent, ["", "/comment", "/transitions"]);
  assert.match(fields.comment.comments[0].body,
    /^Solved by BLOG-2[^]*PS: This post was co-written with Claude Code\.$/);
  await correctIssue("BLOG-1", changes, { token: "secret", request });
  assert.equal(sent.length, 3);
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

test("an issue is created with what JIRA has, and an answer that never came asks to look first", async () => {
  const issue = { type: "Improvement", title: "Skip\nmonths", description: "h2. Why", affects: ["2.0"],
    components: [] };
  let sent;
  const key = await createIssue("BLOG", issue, { token: "secret", request: async (url, { method, body, headers }) => {
    assert.deepEqual([url, method, headers.Authorization],
      ["https://jira.xwiki.org/rest/api/2/issue", "POST", "Bearer secret"]);
    sent = JSON.parse(body).fields;
    return Response.json({ key: "BLOG-9" }, { status: 201 });
  } });
  assert.equal(key, "BLOG-9");
  assert.deepEqual(sent, { project: { key: "BLOG" }, issuetype: { name: "Improvement" }, summary: "Skip months",
    description: "h2. Why", versions: [{ name: "2.0" }] });
  await createIssue("BLOG", { ...issue, confidential: true }, { token: "secret", request: async (_, { body }) => {
    assert.deepEqual(JSON.parse(body).fields.security, { name: "Confidential" });
    return Response.json({ key: "BLOG-10" }, { status: 201 });
  } });
  const failing = (request) => createIssue("BLOG", issue, { token: "secret", request });
  await assert.rejects(failing(async () => new Response("no", { status: 400 })), /JIRA answered 400\. no/);
  await assert.rejects(failing(async () => {
    throw new Error("timeout");
  }), /Look there for the issue before you try again/);
});

test("a picture is attached to the issue under its name", async () => {
  const attach = (response) => attachToIssue("BLOG-1", "BLOG-1-after.png", Buffer.from("png"), { token: "secret",
    request: async (url, { method, body, headers }) => {
      assert.deepEqual([url, method, headers], ["https://jira.xwiki.org/rest/api/2/issue/BLOG-1/attachments", "POST",
        { Authorization: "Bearer secret", "X-Atlassian-Token": "no-check" }]);
      const file = body.get("file");
      assert.deepEqual([file.name, file.type, await file.text()], ["BLOG-1-after.png", "image/png", "png"]);
      return response;
    } });
  await attach(Response.json([{}]));
  await assert.rejects(attach(new Response("no", { status: 403 })), /JIRA answered 403\. no/);
});
