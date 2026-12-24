// What is missing or wrong in the fields of an issue: which corrections are possible, and how they reach JIRA.
import { oneLine } from "./terminal.mjs";

const JIRA = "https://jira.xwiki.org";
/** The fields a correction can replace: their name for the operator, and the one JIRA gives them. */
const FIELDS = {
  type: { label: "Type", id: "issuetype", single: true },
  priority: { label: "Priority", id: "priority", single: true },
  affects: { label: "Affects version", id: "versions" },
  components: { label: "Component", id: "components" },
  labels: { label: "Labels", id: "labels", form: "text" },
};
/** Those that are known once the fix is merged. A value is a `name`, unless `form` says otherwise. */
const CLOSING = {
  fix: { label: "Fix version", id: "fixVersions" },
  tests: { label: "Tests", id: "customfield_10031", form: "value" },
  documentation: { label: "Documentation", id: "customfield_10270", single: true, form: "text" },
  releaseNotes: { label: "Documentation in Release Notes", id: "customfield_10273", single: true, form: "text" },
  assignee: { label: "Assignee", id: "assignee", single: true },
  resolution: { label: "Resolution", id: "resolution", single: true },
};
const ALL = { ...FIELDS, ...CLOSING };
/** The kinds of change that users or extension developers may have to read about. */
const TO_DOCUMENT = ["api", "migration", "ui"];
const TYPES = ["Bug", "Improvement", "New Feature", "Task", "Idea"];
const PRIORITIES = ["Blocker", "Critical", "Major", "Minor", "Trivial"];
/** JIRA reads a link as "<inward issue> <outward phrase> <outward issue>". */
const RELATIONS = {
  "relates to": (key, other) => ({ type: "Related", inward: key, outward: other }),
  "is caused by": (key, other) => ({ type: "Causality", inward: other, outward: key }),
  "depends on": (key, other) => ({ type: "Blocks", inward: other, outward: key }),
};

const text = { type: "string" };
const brief = { type: "string", maxLength: 160 };
const list = (items) => ({ type: "array", items });
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const ISSUE_FIELDS = object({
  corrections: list(object({ field: { type: "string", enum: Object.keys(FIELDS) }, values: list(text), why: brief })),
  links: list(object({ relation: { type: "string", enum: Object.keys(RELATIONS) }, key: text, why: brief })),
  description: brief,
});

const same = (one, two) => one.length === two.length && one.every((value) => two.includes(value));
const names = (values) => values.join(", ") || "none";

/** What the fields of a project can hold. */
export async function readProject(key, get = fetch) {
  const response = await get(`${JIRA}/rest/api/2/project/${key}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} for the project ${key}`);
  const { versions = [], components = [] } = await response.json();
  return { versions: versions.filter(({ released }) => released).map(({ name }) => name),
    components: components.map(({ name }) => name), types: TYPES, priorities: PRIORITIES };
}

/**
 * The corrections that JIRA can take, among those that a session proposes, and what else is wrong. Each correction has
 * a `text` for the operator.
 */
export function fieldsToCorrect(issue, project, { corrections, links, description }) {
  const known = { type: project.types, priority: project.priorities, affects: project.versions,
    components: project.components };
  const now = { type: [issue.type].filter(Boolean), priority: [issue.priority].filter(Boolean),
    affects: issue.affects, components: issue.components, labels: issue.labels };
  const changes = [];
  for (const { field, values, why } of corrections) {
    const { label, single } = FIELDS[field];
    const to = [...new Set(values)];
    const valid = to.every((value) => known[field]?.includes(value) ?? /^[^\sA-Z]+$/.test(value));
    const fits = single ? to.length === 1 : to.length > 0 || field !== "affects";
    if (!valid || !fits || same(now[field], to) || changes.some((change) => change.field === field)) continue;
    changes.push({ field, from: now[field], to,
      text: `${label}: ${names(now[field])} → ${names(to)}. ${oneLine(why)}` });
  }
  for (const { relation, key, why } of links) {
    if (!/^[A-Z][A-Z0-9]*-\d+$/.test(key) || key === issue.key || changes.some((change) => change.key === key)
      || issue.links.some((link) => link.includes(` ${key}: `))) continue;
    changes.push({ field: "link", relation, key, text: `New link: ${relation} ${key}. ${oneLine(why)}` });
  }
  const notes = [];
  if (project.versions.length > 0 && issue.affects.length === 0 && !changes.some(({ field }) => field === "affects")) {
    notes.push("It has no affects version, and the factory could not find which one it should be.");
  }
  if (description.trim()) notes.push(`Its description: ${oneLine(description)}`);
  return { changes, notes };
}

const valuesOf = (field) => [field ?? []].flat().map((value) => value.name ?? value.value ?? value);

/** The fields of an issue as they are now, and the versions of its project, read without logging in. */
export async function readClosing(key, get = fetch) {
  const read = async (path) => {
    const response = await get(`${JIRA}/rest/api/2/${path}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`JIRA answered ${response.status} for ${key}`);
    return response.json();
  };
  const ids = [...Object.values(CLOSING), FIELDS.affects, FIELDS.type].map(({ id }) => id);
  const [{ fields }, { versions = [] }] = await Promise.all([read(`issue/${key}?fields=${ids.join(",")}`),
    read(`project/${key.split("-")[0]}`)]);
  return {
    now: Object.fromEntries([...Object.keys(CLOSING), "affects", "type"].map((field) =>
      [field, valuesOf(fields[ALL[field].id])])),
    versions: versions.map(({ name }) => name),
    released: versions.filter(({ released }) => released).map(({ name }) => name),
  };
}

/**
 * What is left to do on an issue whose fix is merged. `landing` is where, `affects` the oldest affected release that
 * the Fix stage found, if any, `kinds` why the change is high risk, and `me` the operator in JIRA. `missing` are the
 * fix versions that JIRA does not have, as texts, and `toCreate` their names when all are known: the issue cannot be
 * closed without them.
 */
export function fieldsToClose({ now, versions, released }, { landing, affects, kinds, me }) {
  const wanted = landing.branches.map(({ name, version }) =>
    ({ name, version, known: [version, `${version}-rc-1`].find((one) => versions.includes(one)) }));
  const absent = wanted.filter(({ known }) => !known);
  const toCreate = absent.every(({ version }) => version) ? [...new Set(absent.map(({ version }) => version))] : [];
  const missing = absent.map(({ name, version }) =>
    version ? `${version}, for the branch ${name}` : `the one of the branch ${name}, whose pom.xml does not tell it`);
  const tests = [["Unit", /Test\.java$|\.(?:test|spec)\.[cm]?[jt]sx?$/], ["Integration", /IT\.java$/]]
    .filter(([, pattern]) => landing.files.some((path) => pattern.test(path))).map(([name]) => name);
  const documented = now.type[0] !== "Bug" || kinds.some((kind) => TO_DOCUMENT.includes(kind));
  const changes = [];
  const propose = (field, to, why) => {
    if (to.length === 0 || same(now[field], to)) return;
    changes.push({ field, from: now[field], to,
      text: `${ALL[field].label}: ${names(now[field])} → ${names(to)}. ${why}` });
  };
  const fix = [...new Set(wanted.flatMap(({ known }) => known ?? []))];
  // One that someone set for a branch that the factory does not see is kept.
  propose("fix", [...now.fix, ...fix.filter((version) => !now.fix.includes(version))],
    `The fix is in ${landing.branches.map(({ name }) => name).join(" and ")}.`);
  propose("tests", [...now.tests, ...tests.filter((name) => !now.tests.includes(name))],
    "The kinds of tests that the pull request adds or changes.");
  if (affects && released.includes(affects)) {
    propose("affects", [affects], "The fix showed that the faulty code is older than was thought.");
  }
  const notes = [];
  const empty = ["documentation", "releaseNotes"].filter((field) => now[field].length === 0);
  if (!documented) {
    for (const field of empty) propose(field, ["N/A"], "It is a bug fix that restores what was meant to work.");
  } else if (empty.length > 0) {
    notes.push(`Fill it yourself, once you know where the change is documented: ${
      empty.map((field) => ALL[field].label).join(", ")}.`);
  }
  if (now.assignee.length === 0 && me) propose("assignee", [me], "You fixed it.");
  if (now.resolution.length > 0) {
    if (now.resolution[0] !== "Fixed") notes.push(`It is already closed, as ${now.resolution[0]}.`);
  } else if (missing.length === 0) {
    changes.push({ field: "resolution", from: [], to: ["Fixed"], text: "Close the issue, as Fixed." });
  }
  return { changes, notes, missing, toCreate };
}

/** Adds the version `name`, not released, to a project as the owner of `token`, unless it is there. */
export async function createVersion(project, name, { token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const call = async (path, options) => {
    const response = await request(`${JIRA}/rest/api/2/${path}`, { ...options, signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    if ([401, 403].includes(response.status)) throw new Error(`your account may not add a version to ${project}`);
    if (!response.ok) throw new Error(`JIRA answered ${response.status}. ${oneLine(await response.text())}`.trim());
    return response.json();
  };
  if ((await call(`project/${project}/versions`, { method: "GET" })).some((version) => version.name === name)) return;
  await call("version", { method: "POST", body: JSON.stringify({ name, project }) });
}

/** Resolves to the changes to make, or to undefined when the operator decides later. */
export async function askFields({ term, key, changes, notes = [], canWrite, problem, merged = false }) {
  for (;;) {
    term.say();
    term.title(merged ? "The fix is merged. What is left to do in JIRA:"
      : "The issue's fields in JIRA could be corrected:");
    for (const [i, change] of changes.entries()) term.item(`${i + 1}. ${change.text}`);
    for (const note of notes) term.block(note);
    if (problem) term.block(`JIRA was not corrected: ${problem}`);
    if (!canWrite) {
      term.block("The factory cannot do it, as JIRA_API_TOKEN is not set where you started it.");
      const seen = await term.ask(`${key}: ${merged ? "do it" : "correct them"} yourself if you agree`,
        { g: "go on", q: "decide later" });
      return seen === "g" ? [] : undefined;
    }
    const choice = await term.ask(`${key}: ${merged ? "update" : "correct"} the issue in JIRA?`, {
      a: problem ? "try again" : (merged && "do all of it") || "correct",
      ...changes.length > 1 ? { s: "choose which ones" } : {}, n: "leave it as it is", q: "decide later" });
    if (choice === "a") return changes;
    if (choice === "n") return [];
    if (choice !== "s") return undefined;
    const numbers = await term.line("\nTheir numbers, such as 1 3: ", { cancel: true });
    const chosen = (numbers?.match(/\d+/g) ?? []).map(Number);
    // A number that is not shown is a mistake: ask again rather than guess.
    if (chosen.length > 0 && chosen.every((number) => number >= 1 && number <= changes.length)) {
      return changes.filter((_, i) => chosen.includes(i + 1));
    }
  }
}

/**
 * Makes `changes` to the issue as the owner of `token`, then reads them back. One that is already there is left alone,
 * so it can be called again after a failure. It writes nothing when a field is no longer what the operator saw.
 */
export async function correctIssue(key, changes, { token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const call = async (path, method = "GET", body = undefined) => {
    const response = await request(`${JIRA}/rest/api/2/${path}`, { method, signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body) });
    if (!response.ok) throw new Error(`JIRA answered ${response.status}. ${oneLine(await response.text())}`.trim());
    return method === "GET" ? response.json() : undefined;
  };
  const read = async () => {
    const ids = Object.values(ALL).map(({ id }) => id);
    const { fields } = await call(`issue/${key}?fields=${[...ids, "issuelinks"].join(",")}`);
    const linked = (fields.issuelinks ?? []).map(({ inwardIssue, outwardIssue }) => (inwardIssue ?? outwardIssue).key);
    // Undefined when the field has neither its old value nor its new one.
    return ({ field, key: other, from, to }) => {
      if (field === "link") return linked.includes(other);
      const value = valuesOf(fields[ALL[field].id]);
      if (same(value, to)) return true;
      return same(value, from) ? false : undefined;
    };
  };
  const isDone = await read();
  const stale = changes.find((change) => isDone(change) === undefined);
  if (stale) throw new Error(`Someone changed this field since the factory read it. ${stale.text}`);
  const todo = changes.filter((change) => !isDone(change));
  const plainFields = todo.filter(({ field }) => !["link", "resolution"].includes(field));
  const fields = Object.fromEntries(plainFields.map(({ field, to }) => {
    const { id, single, form = "name" } = ALL[field];
    const values = form === "text" ? to : to.map((value) => ({ [form]: value }));
    return [id, single ? values[0] : values];
  }));
  if (Object.keys(fields).length > 0) await call(`issue/${key}`, "PUT", { fields });
  for (const { relation, key: other } of todo.filter(({ field }) => field === "link")) {
    const { type, inward, outward } = RELATIONS[relation](key, other);
    await call("issueLink", "POST",
      { type: { name: type }, inwardIssue: { key: inward }, outwardIssue: { key: outward } });
  }
  // Closed last, once its fields are right.
  const closing = todo.find(({ field }) => field === "resolution");
  if (closing) {
    const { transitions } = await call(`issue/${key}/transitions`);
    const close = ["Closed", "Resolved"].map((name) => transitions.find(({ to }) => to.name === name)).find(Boolean);
    if (!close) throw new Error("JIRA does not let you close this issue");
    await call(`issue/${key}/transitions`, "POST",
      { transition: { id: close.id }, fields: { resolution: { name: closing.to[0] } } });
  }
  const isThere = await read();
  const missing = changes.find((change) => !isThere(change));
  if (missing) throw new Error(`JIRA took the change but does not show it. ${missing.text}`);
}
