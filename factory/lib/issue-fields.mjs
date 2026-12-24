// What is missing or wrong in the fields of an issue: which corrections are possible, and how they reach JIRA.
import { oneLine } from "./terminal.mjs";

const JIRA = "https://jira.xwiki.org";
/** The fields a correction can replace: their name for the operator, and the one JIRA gives them. */
const FIELDS = {
  type: { label: "Type", id: "issuetype", single: true },
  priority: { label: "Priority", id: "priority", single: true },
  affects: { label: "Affects version", id: "versions" },
  components: { label: "Component", id: "components" },
  labels: { label: "Labels", id: "labels" },
};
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

/** Resolves to the changes to make, or to undefined when the operator decides later. */
export async function askFields({ term, key, changes, canWrite, problem }) {
  for (;;) {
    term.say();
    term.title("The issue's fields in JIRA could be corrected:");
    for (const [i, change] of changes.entries()) term.item(`${i + 1}. ${change.text}`);
    if (problem) term.block(`JIRA was not corrected: ${problem}`);
    if (!canWrite) {
      term.block("The factory cannot do it, as JIRA_API_TOKEN is not set where you started it.");
      const seen = await term.ask(`${key}: correct them yourself if you agree`, { g: "go on", q: "decide later" });
      return seen === "g" ? [] : undefined;
    }
    const choice = await term.ask(`${key}: correct the issue in JIRA?`, { a: problem ? "try again" : "correct",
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
    const ids = Object.values(FIELDS).map(({ id }) => id);
    const { fields } = await call(`issue/${key}?fields=${[...ids, "issuelinks"].join(",")}`);
    const linked = (fields.issuelinks ?? []).map(({ inwardIssue, outwardIssue }) => (inwardIssue ?? outwardIssue).key);
    const values = (id) => [fields[id] ?? []].flat().map((value) => value.name ?? value);
    // Undefined when the field has neither its old value nor its new one.
    return ({ field, key: other, from, to }) => {
      if (field === "link") return linked.includes(other);
      const value = values(FIELDS[field].id);
      if (same(value, to)) return true;
      return same(value, from) ? false : undefined;
    };
  };
  const isDone = await read();
  const stale = changes.find((change) => isDone(change) === undefined);
  if (stale) throw new Error(`Someone changed this field since the factory read it. ${stale.text}`);
  const todo = changes.filter((change) => !isDone(change));
  const fields = Object.fromEntries(todo.filter(({ field }) => field !== "link").map(({ field, to }) => {
    const { id, single } = FIELDS[field];
    const values = field === "labels" ? to : to.map((name) => ({ name }));
    return [id, single ? values[0] : values];
  }));
  if (Object.keys(fields).length > 0) await call(`issue/${key}`, "PUT", { fields });
  for (const { relation, key: other } of todo.filter(({ field }) => field === "link")) {
    const { type, inward, outward } = RELATIONS[relation](key, other);
    await call("issueLink", "POST",
      { type: { name: type }, inwardIssue: { key: inward }, outwardIssue: { key: outward } });
  }
  const isThere = await read();
  const missing = changes.find((change) => !isThere(change));
  if (missing) throw new Error(`JIRA took the change but does not show it. ${missing.text}`);
}
