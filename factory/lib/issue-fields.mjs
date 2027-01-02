// What is missing or wrong in the fields of an issue: which corrections are possible, and how they reach JIRA.
import { NEEDS_ACCESS, list, object, text } from "./schema.mjs";
import { oneLine } from "./text.mjs";
import { CREDIT } from "./writing.mjs";

const JIRA = "https://jira.xwiki.org";
/** The fields a correction can replace: their name for the operator, and the one JIRA gives them. */
const FIELDS = {
  type: { label: "Type", id: "issuetype", single: true },
  priority: { label: "Priority", id: "priority", single: true },
  affects: { label: "Affects version", id: "versions" },
  components: { label: "Component", id: "components" },
  labels: { label: "Labels", id: "labels", form: "text" },
};
/** Those that are known once the issue can be closed. A value is a `name`, unless `form` says otherwise. */
export const CLOSING = {
  fix: { label: "Fix version", id: "fixVersions" },
  tests: { label: "Tests", id: "customfield_10031", form: "value" },
  documentation: { label: "Documentation", id: "customfield_10270", single: true, form: "text" },
  releaseNotes: { label: "Documentation in Release Notes", id: "customfield_10273", single: true, form: "text" },
  assignee: { label: "Assignee", id: "assignee", single: true },
  resolution: { label: "Resolution", id: "resolution", single: true },
};
const ALL = { ...FIELDS, ...CLOSING };
/** The values of the field Tests. */
const TESTS = ["Unit", "Integration"];
const TYPES = ["Bug", "Improvement", "New Feature", "Task", "Idea"];
const PRIORITIES = ["Blocker", "Critical", "Major", "Minor", "Trivial"];
/** JIRA reads a link as "<inward issue> <outward phrase> <outward issue>". */
const RELATIONS = {
  "relates to": (key, other) => ({ type: "Related", inward: key, outward: other }),
  "is caused by": (key, other) => ({ type: "Causality", inward: other, outward: key }),
  "depends on": (key, other) => ({ type: "Blocks", inward: other, outward: key }),
  duplicates: (key, other) => ({ type: "Duplicate", inward: key, outward: other }),
};
/** How an issue can be closed without a fix. */
export const RESOLUTIONS = ["Duplicate", "Solved By", "Cannot Reproduce", "Won't Fix", "Invalid"];

const brief = { type: "string", maxLength: 160 };

/** An issue to create: its description is in JIRA's own syntax. */
export const NEW_ISSUE = object({ type: { type: "string", enum: TYPES }, title: { type: "string", maxLength: 250 },
  description: { type: "string", maxLength: 6000 }, affects: list(text), components: list(text) });

/** Its `project` is empty for the one of the issue of the run. */
export const ISSUE = object({ project: { type: "string", pattern: "^[A-Z]{0,20}$" }, ...NEW_ISSUE.properties });

/** What the issues of a repository without a tracker can have. */
export const NO_PROJECT = { versions: [], components: [] };

export const ISSUE_FIELDS = object({
  corrections: list(object({ field: { type: "string", enum: Object.keys(FIELDS) }, values: list(text), why: brief })),
  links: list(object({ relation: { type: "string", enum: Object.keys(RELATIONS) }, key: text, why: brief })),
  description: brief,
});

/** How to close an issue that needs no fix; all empty for the others. */
export const RESOLVE = object({ resolution: { type: "string", enum: ["", ...RESOLUTIONS] }, why: brief,
  versions: list(text), assignee: text, documentation: text, releaseNotes: text,
  comment: { type: "string", maxLength: 600 } });

/** Other issues to close, each with how. */
export const CLOSE_TOO = list(object({ key: { type: "string", pattern: "^[A-Z][A-Z0-9]*-[0-9]+$" },
  ...RESOLVE.properties }), 5);

const same = (one, two) => one.length === two.length && one.every((value) => two.includes(value));
const names = (values) => values.join(", ") || "none";

/** What the fields of a project can hold. */
export async function readProject(key, get = fetch) {
  const response = await get(`${JIRA}/rest/api/2/project/${key}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} for the project ${key}`);
  const { versions = [], components = [] } = await response.json();
  const named = (wanted) => versions.filter(({ released }) => Boolean(released) === wanted).map(({ name }) => name);
  return { versions: named(true), unreleased: named(false),
    components: components.map(({ name }) => name), types: TYPES, priorities: PRIORITIES };
}

/**
 * The corrections that JIRA can take, among those that a session proposes, and what else is wrong. Each correction has
 * a `text` for the operator.
 */
export function fieldsToCorrect(issue, project, { corrections, links, description }) {
  const known = { type: project.types, priority: project.priorities, affects: project.versions,
    components: project.components, labels: project.labels };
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
    if (project.relations && !project.relations.includes(relation)) continue;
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

/** What JIRA could not take in how to close an issue that needs no fix; undefined when nothing is wrong. */
export function problemWithResolving({ resolution, why, versions, assignee, documentation, releaseNotes }, project,
  operator) {
  if (resolution && !why.trim()) return "In `closing`, say in `why` why the issue can be closed.";
  const address = [documentation, releaseNotes].find((one) => one && !isAddress(one));
  if (address) return `In \`closing\`, this is neither N/A nor an address: ${oneLine(address)}`;
  const odd = versions.find((one) => ![...project.versions, ...project.unreleased ?? []].includes(one));
  if (odd) return `The tracker has no version ${oneLine(odd)}, in \`closing\`.`;
  return assignee && assignee !== operator
    ? "In `closing`, `assignee` is the `operator`, or empty." : undefined;
}

/** The changes that close an issue that needs no fix, from the answer of Triage; none when it is not to be closed. */
export function changesToResolve(issue,
  { resolution, why, versions, assignee, documentation, releaseNotes, comment }) {
  if (!resolution) return [];
  const changes = [];
  const propose = (field, from, to) => {
    if (to.length === 0 || same(from, to)) return;
    changes.push({ field, from, to, text: `${ALL[field].label}: ${names(from)} → ${names(to)}.` });
  };
  propose("fix", issue.fixVersions, [...new Set(versions)]);
  propose("assignee", [issue.assignee].filter(Boolean), [assignee].filter(Boolean));
  propose("documentation", issue.documentation, [documentation].filter(Boolean));
  propose("releaseNotes", issue.releaseNotes, [releaseNotes].filter(Boolean));
  if (comment.trim()) {
    const body = `${comment.trim()}\n\n${CREDIT}`;
    changes.push({ field: "comment", to: [body], text: `New comment: "${oneLine(body, 1000)}"` });
  }
  changes.push({ field: "resolution", from: [], to: [resolution],
    text: `Close the issue, as ${resolution}. ${oneLine(why)}` });
  return changes;
}

const valuesOf = (field) => [field ?? []].flat().map((value) => value.name ?? value.value ?? value);

/**
 * What a closing issue has and can have: its fields `now`, the `versions` of its project and those `released`, and the
 * type of each of the issues `others`. Read without logging in.
 */
export async function readClosing(key, others = [], get = fetch) {
  const read = async (path) => {
    const response = await get(`${JIRA}/rest/api/2/${path}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`JIRA answered ${response.status} for ${key}`);
    return response.json();
  };
  const ids = [...Object.values(CLOSING), FIELDS.affects, FIELDS.components, FIELDS.type].map(({ id }) => id);
  // Without its validation, JIRA leaves out a key that does not exist instead of failing.
  const search = `search?validateQuery=false&maxResults=100&fields=issuetype,summary&jql=${
    encodeURIComponent(`key in (${others.join(",")})`)}`;
  const [{ fields }, { versions = [], components = [] }, { issues }] = await Promise.all([
    read(`issue/${key}?fields=${ids.join(",")}`), read(`project/${key.split("-")[0]}`),
    others.length > 0 ? read(search) : { issues: [] }]);
  return {
    now: Object.fromEntries([...Object.keys(CLOSING), "affects", "components", "type"].map((field) =>
      [field, valuesOf(fields[ALL[field].id])])),
    versions: versions.map(({ name }) => name),
    released: versions.filter(({ released }) => released).map(({ name }) => name),
    components: components.map(({ name }) => name),
    others: Object.fromEntries(issues.map((one) =>
      [one.key, { type: one.fields.issuetype.name, title: one.fields.summary }])),
  };
}

/** What JIRA could not take in the issues to create in a project; undefined when nothing is wrong. */
export function problemWithNewIssues(issues, { versions, components }) {
  for (const { title, affects, components: chosen } of issues) {
    const wrong = [...affects.filter((one) => !versions.includes(one)),
      ...chosen.filter((one) => !components.includes(one))];
    if (!title.trim()) return "An issue in `issues` has no title.";
    if (wrong.length > 0) return `The tracker has no such released version or component: ${oneLine(wrong.join(", "))}.`;
  }
  return undefined;
}

/** Creates an issue in a project as the owner of `token`, never public if it is `confidential`. Resolves to its key. */
export async function createIssue(project, { type, title, description, affects, components, confidential },
  { token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const named = (values) => values.map((name) => ({ name }));
  const fields = { project: { key: project }, issuetype: { name: type }, summary: oneLine(title), description,
    ...affects.length > 0 ? { versions: named(affects) } : {},
    ...components.length > 0 ? { components: named(components) } : {},
    ...confidential ? { security: { name: "Confidential" } } : {} };
  let response;
  try {
    response = await request(`${JIRA}/rest/api/2/issue`, { method: "POST", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ fields }) });
  } catch (error) {
    // It may be there all the same: a second try would then make another one.
    throw new Error(`JIRA did not answer (${error.message}). Look there for the issue before you try again.`);
  }
  if (!response.ok) throw new Error(`JIRA answered ${response.status}. ${oneLine(await response.text())}`.trim());
  return (await response.json()).key;
}

/** Puts the address of the security advisory of an issue on it, as the owner of `token`, unless it is there. */
export async function linkAdvisory(key, url, { token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const call = async (method, body) => {
    const response = await request(`${JIRA}/rest/api/2/issue/${key}/remotelink`, { method, body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`JIRA answered ${response.status}. ${oneLine(await response.text())}`.trim());
    return response.json();
  };
  if ((await call("GET")).some(({ object }) => object.url === url)) return;
  await call("POST", { object: { url, title: "Security Advisory" } });
}

/** Attaches the PNG picture `content` to an issue, as the owner of `token`. */
export async function attachToIssue(key, name, content,
  { token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const body = new FormData();
  body.append("file", new Blob([content], { type: "image/png" }), name);
  const response = await request(`${JIRA}/rest/api/2/issue/${key}/attachments`, { method: "POST", body,
    signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, "X-Atlassian-Token": "no-check" } });
  if (!response.ok) throw new Error(`JIRA answered ${response.status}. ${oneLine(await response.text())}`.trim());
}

const ADDRESS = /^https:\/\/\S+$/;
/** Whether JIRA can take `values` in a field that the Close stage may fill in. */
const takes = {
  affects: (values, { released }) => values.length > 0 && values.every((one) => released.includes(one)),
  components: (values, { components }) => values.every((one) => components.includes(one)),
  tests: (values) => values.every((one) => TESTS.includes(one)),
  documentation: ([value], _, count) => count === 1 && isAddress(value),
  releaseNotes: ([value], _, count) => count === 1 && isAddress(value),
  assignee: ([value], { me }, count) => count === 1 && value === me,
};
const isAddress = (value) => value.length <= 255
  && (value === "N/A" || value.split(" ").every((one) => ADDRESS.test(one)));

export const CLOSE_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  branches: list(object({ name: text, version: text, other: text, why: brief })),
  fields: list(object({ field: { type: "string", enum: Object.keys(takes) }, values: list(text), why: brief })),
  resolution: object({ value: { type: "string", enum: ["Fixed", ""] }, why: brief }),
  backports: list(object({ branch: text, why: brief })),
  notes: list(brief),
  needsAccess: NEEDS_ACCESS,
});

/** What is wrong with the answer of the Close stage, which JIRA could not take; undefined when nothing is. */
export function problemWithClosing({ branches, fields, backports = [] }, issue, landing) {
  const names = landing.branches.map(({ name }) => name);
  if (!same(branches.map(({ name }) => name), names)) {
    return `\`branches\` must have one entry for each of: ${names.join(", ")}.`;
  }
  const unknown = backports.find(({ branch }) => !landing.without?.includes(branch));
  if (unknown) {
    return `No backport can go to ${oneLine(unknown.branch)}: \`withoutTheFix\` lists the branches that can get one.`;
  }
  const odd = branches.flatMap(({ version, other }) => [version, other])
    .find((one) => one && !issue.versions.includes(one) && !/^\d+\.\d+\.\d+(?:-[a-z]+-\d+)?$/.test(one));
  if (odd) return `${oneLine(odd)} is not a version.`;
  const wrong = fields.find(({ field, values }) => !takes[field](values, issue, values.length));
  return wrong
    && `The tracker or the factory cannot take this value of \`${wrong.field}\`: ${oneLine(wrong.values.join(", "))}.`;
}

/**
 * The changes that the Close stage's answer makes to the issue as it is `now`. Each branch has its fix version as
 * `release`: the issue is not closed when one has none.
 */
export function fieldsToClose({ now }, { landing, fields, resolution, notes }) {
  const changes = [];
  const propose = (field, to, why) => {
    if (same(now[field], to) || changes.some((change) => change.field === field)) return;
    changes.push({ field, from: now[field], to,
      text: `${ALL[field].label}: ${names(now[field])} → ${names(to)}. ${oneLine(why)}` });
  };
  const releases = landing.branches.map(({ release }) => release);
  // One that a person set for a branch that the factory does not see is kept.
  propose("fix", [...new Set([...now.fix, ...releases.filter(Boolean)])],
    `The fix is in ${landing.branches.map(({ name }) => name).join(" and ")}.`);
  for (const { field, values, why } of fields) propose(field, values, why);
  if (resolution.value && now.resolution.length === 0 && releases.every(Boolean)) {
    changes.push({ field: "resolution", from: [], to: [resolution.value],
      text: `Close the issue, as ${resolution.value}. ${oneLine(resolution.why)}`.trim() });
  }
  return { changes, notes: notes.map((note) => oneLine(note)) };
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

/** What the operator is asked, by why the issue changes. The name of its tracker goes in the title. */
const REASONS = {
  correct: { title: "The issue's fields in TRACKER could be corrected:", act: "correct", yes: "correct",
    alone: "correct them" },
  merged: { title: "The fix is merged. What is left to do in TRACKER:", act: "update", yes: "do all of it",
    alone: "do it" },
  resolve: { title: "There is nothing to fix. The factory can do this in TRACKER, under your name:", act: "close",
    yes: "do all of it", alone: "do it", view: "triage" },
  other: { title: "What closing it does in TRACKER, under your name:", act: "close", yes: "do all of it",
    alone: "do it" },
};

/** What the operator can do instead of answering a question about the Triage, by what the question resolves to. */
export const ON_TRIAGE = { t: "discuss", b: "start again" };

/**
 * Resolves to the changes to make, or to undefined when the operator decides later. With `talk`, the `write` of a
 * question about the Triage, it can also be one of ON_TRIAGE. `reason` is one of REASONS.
 */
export async function askFields({ term, key, changes, notes = [], canWrite, problem, reason = "correct", talk,
  tracker = { name: "JIRA", token: "JIRA_API_TOKEN" } }) {
  const { title, act, yes, alone, view = talk && "triage" } = REASONS[reason];
  for (;;) {
    term.say();
    term.title(title.replace("TRACKER", tracker.name));
    for (const [i, change] of changes.entries()) term.item(`${i + 1}. ${change.text}`);
    for (const note of notes) term.block(note);
    if (problem) term.block(`${tracker.name} was not corrected: ${problem}`);
    if (!canWrite) {
      term.block(`The factory cannot do it, as ${tracker.token} is not set where you started it.`);
      const seen = await term.ask(`${key}: ${alone} yourself if you agree`,
        { g: "go on", ...talk && ON_TRIAGE, q: "decide later" }, { view, write: talk,
          what: { g: "The factory goes on, whether you did it or not." } });
      if (Object.hasOwn(ON_TRIAGE, seen)) return seen;
      return seen === "g" ? [] : undefined;
    }
    const choice = await term.ask(`${key}: ${act} the issue in ${tracker.name}?`, {
      a: problem ? "try again" : yes,
      ...changes.length > 1 ? { s: "choose which ones" } : {}, n: "leave it as it is", ...talk && ON_TRIAGE,
      q: "decide later" }, { view, write: talk,
      what: { a: "All that is listed above is done now, under your name.", s: "You give their numbers.",
        n: `Nothing changes in ${tracker.name}.` } });
    if (Object.hasOwn(ON_TRIAGE, choice)) return choice;
    if (choice === "a") return changes;
    if (choice === "n") return [];
    if (choice !== "s") return undefined;
    const numbers = await term.line("\nTheir numbers, such as 1 3: ", { cancel: true });
    const chosen = (numbers?.match(/\d+/g) ?? []).map(Number);
    // A number that is not shown is a mistake: ask again rather than guess.
    if (chosen.length > 0 && chosen.every((number) => number >= 1 && number <= changes.length)) {
      const kept = changes.filter((_, i) => chosen.includes(i + 1));
      const lacks = (field) => !kept.some((change) => change.field === field);
      if (lacks("resolution") || !lacks("fix") || !changes.some(({ field }) => field === "fix")) return kept;
      problem = "the issue cannot be closed without its fix version. Choose both, or leave it open.";
    }
  }
}

/** The name in JIRA of the owner of `token`. */
export async function whoAmI({ token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const response = await request(`${JIRA}/rest/api/2/myself`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} to who you are`);
  return (await response.json()).name;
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
    const { fields } = await call(`issue/${key}?fields=${[...ids, "issuelinks", "comment"].join(",")}`);
    const linksTo = (other, relation) => (fields.issuelinks ?? []).some(({ type, inwardIssue, outwardIssue }) => {
      if ((inwardIssue ?? outwardIssue).key !== other) return false;
      // Any link says at least that they relate.
      if (relation === "relates to") return true;
      // Each issue only shows the other end.
      const wanted = RELATIONS[relation](key, other);
      return type.name === wanted.type && (outwardIssue ? wanted.outward : wanted.inward) === other;
    });
    // Undefined when the field has neither its old value nor its new one.
    return ({ field, relation, key: other, from, to }) => {
      if (field === "link") return linksTo(other, relation);
      if (field === "comment") {
        // JIRA can change the ends of the lines.
        const words = (body) => body.split(/\s+/).join(" ").trim();
        return (fields.comment?.comments ?? []).some(({ body }) => words(body) === words(to[0]));
      }
      if (field === "reopen") return valuesOf(fields[ALL.resolution.id]).length === 0;
      const value = valuesOf(fields[ALL[field].id]);
      if (same(value, to)) return true;
      return same(value, from) ? false : undefined;
    };
  };
  const isDone = await read();
  const stale = changes.find((change) => isDone(change) === undefined);
  if (stale) throw new Error(`Someone changed this field since the factory read it. ${stale.text}`);
  const todo = changes.filter((change) => !isDone(change));
  const plainFields = todo.filter(({ field }) => !["link", "comment", "resolution", "reopen"].includes(field));
  const fields = Object.fromEntries(plainFields.map(({ field, to }) => {
    const { id, single, form = "name" } = ALL[field];
    const values = form === "text" ? to : to.map((value) => ({ [form]: value }));
    // Null empties it.
    return [id, single ? values[0] ?? null : values];
  }));
  if (Object.keys(fields).length > 0) await call(`issue/${key}`, "PUT", { fields });
  for (const { relation, key: other } of todo.filter(({ field }) => field === "link")) {
    const { type, inward, outward } = RELATIONS[relation](key, other);
    await call("issueLink", "POST",
      { type: { name: type }, inwardIssue: { key: inward }, outwardIssue: { key: outward } });
  }
  for (const { to } of todo.filter(({ field }) => field === "comment")) {
    await call(`issue/${key}/comment`, "POST", { body: to[0] });
  }
  if (todo.some(({ field }) => field === "reopen")) {
    const { transitions } = await call(`issue/${key}/transitions`);
    const open = transitions.find(({ to }) => /^(?:re)?open(?:ed)?$/i.test(to.name));
    if (!open) throw new Error("JIRA does not let you open this issue again");
    await call(`issue/${key}/transitions`, "POST", { transition: { id: open.id } });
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

/** Whether an issue was opened again after `since`. */
export async function wasReopened(key, since, get = fetch) {
  const response = await get(`${JIRA}/rest/api/2/issue/${key}?fields=resolution&expand=changelog`,
    { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} for ${key}`);
  const { changelog } = await response.json();
  // JIRA writes the offset of a date without a colon.
  const at = (date) => Date.parse(date.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return changelog.histories.some(({ created, items }) => at(created) > Date.parse(since)
    && items.some((item) => item.field === "resolution" && item.to === null));
}
