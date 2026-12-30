import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fieldsToCorrect } from "../../factory/lib/issue-fields.mjs";
import {
  correctIssue, createIssue, createVersion, openIssues, readClosing, readIssue, readProject, wasReopened,
} from "../../factory/lib/openproject.mjs";
import { projectIn } from "../../factory/lib/projects.mjs";
import { issueUrl, loadTrackers, trackerOf, trackers } from "../../factory/lib/trackers.mjs";

const API = "https://op.xwiki.org/api/v3/";
const list = (path, names, more = () => ({})) => ({ _embedded: { elements: names.map((name, i) =>
  ({ id: i + 1, name, ...more(name), _links: { self: { href: `/api/v3/${path}/${i + 1}` } } })) } });
const link = (path, title) => ({ href: `/api/v3/${path}/1`, title });

/** An OpenProject with the issue DA-1, open, which answers as the real one and keeps what is written in `wrote`. */
function openProject({ comments = [], changed, refused } = {}) {
  const wrote = [];
  const issue = { id: 11, displayId: "DA-1", lockVersion: 3, subject: "A bug", description: { raw: "It *fails*" },
    customField18: "", customField19: null, _embedded: { relations: { _embedded: { elements: [
      { type: "blocks", reverseType: "blocked", _links: { from: { href: "/api/v3/work_packages/12", title: "Other" },
        to: { href: "/api/v3/work_packages/11", title: "A bug" } } }] } } },
    _links: { schema: { href: "/api/v3/work_packages/schemas/14-7" }, project: { href: "/api/v3/projects/14" },
      type: link("types", "Bug"), status: link("statuses", "Open"), priority: link("priorities", "Normal"),
      assignee: { href: null }, category: { href: null }, labels: [], observedInVersions: [link("versions", "1.0")],
      targetVersions: [], customField21: [] } };
  const activities = comments.map((raw) => ({ createdAt: "2026-12-01T10:00:00Z", comment: { raw }, details: [],
    _links: { user: { href: "/api/v3/users/6" } } }));
  const versions = list("versions", ["1.1", "1.0", "0.9"], (name) => ({ status: name === "1.1" ? "open" : "closed",
    sharing: "none" }));
  const answers = {
    "projects/DA": { id: 14, identifier: "DA" }, "projects/14/versions": versions,
    "projects/14/types": list("types", ["Bug", "Task"]), "projects/14/categories": list("categories", ["Generic"]),
    priorities: list("priorities", ["Low", "Normal"]), "workspaces/14/labels": list("labels", []),
    statuses: list("statuses", ["Open", "Closed - Fixed", "In Progress"]), "users/6": { id: 6, name: "Ann" },
    "users/me": { id: 6, name: "Ann" }, "work_packages/12": { id: 12, displayId: "DA-2", subject: "Other",
      _links: { type: { title: "Task" } } },
    "work_packages/DA-1": issue, "work_packages/DA-1/activities": { _embedded: { elements: activities } },
    "work_packages/schemas/14-7": { customField18: { name: "Documentation" },
      customField19: { name: "Documentation in Release Notes" }, customField21: { name: "Tests" } },
    work_packages: { _embedded: { elements: [["DA-1", "Bug", "Low", 1], ["DA-3", "Bug", "Blocker", 2],
      ["DA-4", "Task", "Low", 3]].map(([displayId, type, priority, day]) => ({ displayId, subject: displayId,
      createdAt: `2026-12-0${day}T10:00:00Z`, _links: { type: { title: type }, priority: { title: priority } } })) } },
  };
  const named = { "/api/v3/versions/1": "1.1", "/api/v3/versions/2": "1.0", "/api/v3/statuses/2": "Closed - Fixed",
    "/api/v3/statuses/3": "In Progress",
    "/api/v3/users/6": "Ann", "/api/v3/categories/1": "Generic", "/api/v3/custom_options/9": "Unit" };
  const request = async (address, { method, headers, body }) => {
    const path = address.replace(API, "").split("?")[0];
    const reply = (status, json) => ({ status, ok: status < 400, json: async () => json });
    if (method === "GET") return answers[path] ? reply(200, structuredClone(answers[path])) : reply(404, {});
    assert.equal(headers.Authorization, "Bearer secret");
    if (path.endsWith("/form")) {
      const validationErrors = refused ? { x: { message: refused } } : {};
      return reply(200, { _links: { commit: {} }, _embedded: { validationErrors,
        schema: { customField21: { _embedded: {
          allowedValues: [{ value: "Unit", _links: { self: { href: "/api/v3/custom_options/9" } } }] } } } } });
    }
    if (path.startsWith("work_packages")) assert.match(address, /[?&]notify=false/);
    const sent = JSON.parse(body);
    wrote.push([method, path, sent]);
    if (method === "PATCH") {
      if (sent.lockVersion !== issue.lockVersion) return reply(409, { message: "It changed" });
      const { lockVersion, _links = {}, ...fields } = sent;
      Object.assign(issue, fields, { lockVersion: lockVersion + 1 });
      for (const [name, to] of Object.entries(_links)) {
        const known = (one) => ({ ...one, title: named[one.href] });
        issue._links[name] = Array.isArray(to) ? to.map(known) : known(to);
      }
      changed?.(issue);
    } else if (path.endsWith("/activities")) {
      issue.lockVersion += 1;
      activities.push({ createdAt: "2026-12-02T10:00:00Z", comment: sent.comment, details: [] });
    } else if (path.endsWith("/relations")) {
      issue._embedded.relations._embedded.elements.push(sent);
    }
    return reply(201, { displayId: "DA-9" });
  };
  return { request, wrote, issue, write: { token: "secret", request } };
}

test("an issue of OpenProject is read as one of JIRA", async () => {
  const { request } = openProject({ comments: ["", "Me too"] });
  const { created, ...comment } = (await readIssue("DA-1", request)).comments[0];
  assert.deepEqual(comment, { author: "Ann", body: "Me too" });
  const { comments, ...issue } = await readIssue("DA-1", request);
  assert.equal(comments.length, 1);
  assert.deepEqual(issue, { key: "DA-1", title: "A bug", description: "It *fails*", type: "Bug", status: "Open",
    resolution: undefined, assignee: undefined, priority: "Normal", affects: ["1.0"], fixVersions: [],
    documentation: [], releaseNotes: [], components: [], labels: [], restricted: false,
    links: ["blocked DA-2: Other"] });
  assert.equal(await readIssue("DA-77", request), undefined);
});

test("the open issues that nobody has are given by priority, or by date for the new ones", async () => {
  const { request } = openProject();
  const search = { projects: ["DA"], types: ["Bug"] };
  assert.deepEqual(await openIssues(search, request), ["DA-3", "DA-1"]);
  assert.deepEqual(await openIssues({ ...search, known: ["DA-3"] }, request), ["DA-1"]);
  assert.deepEqual(await openIssues({ ...search, since: "2026-12-01T12:00:00Z" }, request), ["DA-3"]);
});

test("a session can only propose what OpenProject can take", async () => {
  const { request } = openProject();
  const project = await readProject("DA", request);
  assert.deepEqual([project.versions, project.unreleased, project.components], [["0.9", "1.0"], ["1.1"], ["Generic"]]);
  const link = (relation) => ({ relation, key: "DA-3", why: "" });
  const { changes } = fieldsToCorrect(await readIssue("DA-1", request), project, { description: "",
    corrections: [{ field: "labels", values: ["new-one"], why: "" }],
    links: [link("is caused by"), { ...link("relates to"), key: "DA-4" }] });
  assert.deepEqual(changes.map(({ key }) => key), ["DA-4"]);
});

test("an issue is closed last, with its fields, its comment and nobody told by mail", async () => {
  const { wrote, issue, write } = openProject();
  const changes = [{ field: "fix", from: [], to: ["1.1"] }, { field: "assignee", from: [], to: ["Ann"] },
    { field: "tests", from: [], to: ["Unit"] }, { field: "documentation", from: [], to: ["N/A"] },
    { field: "comment", to: ["Done\n"] }, { field: "resolution", from: [], to: ["Fixed"] }];
  await correctIssue("DA-1", changes, write);
  assert.deepEqual(wrote.map(([method, path]) => `${method} ${path}`),
    ["PATCH work_packages/DA-1", "POST work_packages/DA-1/activities", "PATCH work_packages/DA-1"]);
  assert.equal(issue._links.status.title, "Closed - Fixed");
  assert.equal(issue.customField18, "N/A");
  // What is there already is not written again.
  await correctIssue("DA-1", changes, write);
  assert.equal(wrote.length, 3);
  await correctIssue("DA-1", [{ field: "reopen", text: "Open it" }], write);
  assert.equal(issue._links.status.title, "In Progress");
});

test("nothing is written over what someone changed, and what did not stick is told", async () => {
  const { wrote, write } = openProject();
  await assert.rejects(correctIssue("DA-1", [{ field: "affects", from: ["0.9"], to: ["1.1"], text: "Affects" }], write),
    /Someone changed this field.*Affects/);
  await assert.rejects(correctIssue("DA-1", [{ field: "assignee", from: [], to: ["Bob"] }], write), /not to Bob/);
  assert.equal(wrote.length, 0);
  const strict = openProject({ refused: "Status is invalid." });
  await assert.rejects(correctIssue("DA-1", [{ field: "resolution", from: [], to: ["Fixed"] }], strict.write),
    /OpenProject refuses it: Status is invalid/);
  assert.equal(strict.wrote.length, 0);
  const deaf = openProject({ changed: (issue) => {
    issue._links.category = { href: null };
  } });
  await assert.rejects(correctIssue("DA-1", [{ field: "components", from: [], to: ["Generic"], text: "Component" }],
    deaf.write), /does not show it. Component/);
});

test("an issue and a version are created in the project of the key", async () => {
  const { wrote, write } = openProject();
  assert.equal(await createIssue("DA", { type: "Bug", title: "New", description: "Text", affects: ["1.0"],
    components: ["Generic"] }, write), "DA-9");
  assert.deepEqual(wrote[0][2], { subject: "New", description: { format: "markdown", raw: "Text" }, _links: {
    project: { href: "/api/v3/projects/14" }, type: { href: "/api/v3/types/1" },
    observedInVersions: [{ href: "/api/v3/versions/2" }], category: { href: "/api/v3/categories/1" } } });
  await createVersion("DA", "1.1", write);
  assert.equal(wrote.length, 1);
  await createVersion("DA", "2.0.0", write);
  assert.deepEqual([wrote[1][1], wrote[1][2].name], ["versions", "2.0.0"]);
});

test("what a closing issue has comes with the versions that can be chosen", async () => {
  const { request } = openProject();
  const { now, versions, released, others } = await readClosing("DA-1", ["12", "DA-99"], request);
  assert.deepEqual([now.affects, now.fix, now.resolution], [["1.0"], [], []]);
  assert.deepEqual([versions, released], [["0.9", "1.0", "1.1"], ["0.9", "1.0"]]);
  assert.deepEqual(others, { "DA-2": { type: "Task", title: "Other" } });
});

test("an issue is opened again when its status leaves the closed ones after the merge", async () => {
  const reopened = (raw) => wasReopened("DA-1", "2026-12-01T00:00:00Z", async () => ({ ok: true, status: 200,
    json: async () => ({ _embedded: { elements: [{ createdAt: "2026-12-02T00:00:00Z", details: [{ raw }] }] } }) }));
  assert.equal(await reopened("Status changed from Closed - Fixed to Open"), true);
  assert.equal(await reopened("Status changed from Closed - Fixed to Closed - Invalid"), false);
  assert.equal(await reopened("Status changed from Open to Closed - Fixed"), false);
});

test("the key of an issue tells its tracker, and a silent OpenProject does not stop those of JIRA", async () => {
  const root = mkdtempSync(join(tmpdir(), "factory-trackers-"));
  const realFetch = globalThis.fetch;
  const token = process.env.JIRA_API_TOKEN;
  try {
    await loadTrackers(root, async () => {
      throw new Error("503");
    });
    assert.equal(trackerOf("BLOG-1").name, "JIRA");
    // The folder can be missing at the first start.
    await loadTrackers(join(root, "new"), async () => ["DA"]);
    assert.equal(trackerOf("DA-1").name, "OpenProject");
    assert.equal(issueUrl("DA-1"), "https://op.xwiki.org/work_packages/DA-1");
    assert.equal(issueUrl("DAX-1"), "https://jira.xwiki.org/browse/DAX-1");
    let down = ["op.xwiki.org"];
    globalThis.fetch = async (address) => {
      if (down.some((site) => String(address).includes(site))) throw new Error("no answer");
      return { ok: true, status: 200, json: async () => ({ issues: [{ key: "BLOG-1" }] }) };
    };
    // The token that reads the confidential issues of JIRA goes nowhere else.
    const asked = [];
    const { fetch } = globalThis;
    process.env.JIRA_API_TOKEN = "of-jira";
    globalThis.fetch = async (address, { headers = {} } = {}) => {
      asked.push([new URL(address).host, headers.Authorization === "Bearer of-jira"]);
      return { ok: false, status: 404, json: async () => ({}) };
    };
    for (const key of ["BLOG-1", "DA-1"]) await trackers.readPrivately(key);
    assert.deepEqual([asked[0], asked.at(-1)], [["jira.xwiki.org", true], ["op.xwiki.org", false]]);
    globalThis.fetch = fetch;
    const search = { projects: ["BLOG", "DA"], types: ["Bug"] };
    assert.deepEqual(await trackers.openIssues(search), ["BLOG-1"]);
    down = ["xwiki.org"];
    await assert.rejects(trackers.openIssues(search), /no answer/);
  } finally {
    globalThis.fetch = realFetch;
    if (token === undefined) delete process.env.JIRA_API_TOKEN;
    else process.env.JIRA_API_TOKEN = token;
    rmSync(root, { recursive: true, force: true });
  }
  const pom = "<xwiki.issueManagement.url>https://op.xwiki.org/projects/documentation-app</xwiki.issueManagement.url>";
  assert.deepEqual(await projectIn(pom, async (name) => name === "documentation-app" ? "DA" : undefined),
    { key: "DA" });
});
