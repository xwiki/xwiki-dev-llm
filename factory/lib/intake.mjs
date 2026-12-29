// The issues that the factory proposes by itself: the new ones of JIRA, and some of the backlog when the operator asks.
// It only gives them a Triage. Then the operator decides. Easy ones are fixed without asking, when the operator wants
// so.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { askAlone } from "./known-issues.mjs";
import { undecided, writeJson } from "./record.mjs";
import { list, object, text } from "./schema.mjs";

const JIRA = "https://jira.xwiki.org";
/** The most issues read at once. JIRA gives the first ones, by the order of the search. */
const MOST = 200;
/** How much of the description of each one tells whether it is easy. */
const MOST_TEXT = 700;

async function search(jql, fields, get) {
  const response = await get(`${JIRA}/rest/api/2/search?validateQuery=false&maxResults=${MOST}&fields=${fields}&jql=${
    encodeURIComponent(jql)}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} to the search of issues`);
  return (await response.json()).issues;
}

/** The start of the search of the open issues of `projects` that nobody has, of one of `types`, but the `known`. */
const freeIssues = ({ projects, types, known }) => {
  const names = (all) => all.map((name) => `"${name}"`).join(",");
  return [`project in (${names(projects)})`, "resolution is EMPTY", "status not in (Closed, Resolved)",
    "assignee is EMPTY", `issuetype in (${names(types)})`,
    // Left out by JIRA: they could otherwise fill all that it gives.
    ...known.length > 0 ? [`key not in (${known.join(",")})`] : []].join(" AND ");
};

/**
 * The keys of the open issues of `projects` that nobody has, of one of `types`: those created after `since`, the oldest
 * first, or all without it, starting with those that people voted for. `known` are left out. JIRA only gives what
 * everyone can read.
 */
export async function openIssues({ projects, types, since, known = [] }, get = fetch) {
  const query = freeIssues({ projects, types, known });
  // JIRA only takes minutes, in the time zone of its server: a day more is read, then left out here.
  const day = since && new Date(Date.parse(since) - 24 * 3_600_000).toISOString().slice(0, 10);
  const jql = since ? `${query} AND created >= "${day}" ORDER BY created ASC`
    : `${query} ORDER BY votes DESC, priority DESC, created DESC`;
  const issues = await search(jql, "created", get);
  return issues.filter(({ fields }) => !since || Date.parse(fields.created) > Date.parse(since))
    .map(({ key }) => key);
}

/** The issues of `projects` that had a run, even one that was set aside. */
const knownIssues = async (root, projects) =>
  [...new Set((await readdir(join(root, "runs")).catch(() => [])).map((name) => name.split(".")[0]))]
    .filter((name) => /^[A-Z][A-Z0-9]*-\d+$/.test(name) && projects.includes(name.split("-")[0]));

/** From when on an issue is new: the first time the factory looked. It keeps that moment in `root`. */
async function firstLook(root, now) {
  const file = join(root, "intake.json");
  try {
    return JSON.parse(await readFile(file, "utf8")).since;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const since = new Date(now).toISOString();
  await writeJson(file, { since });
  return since;
}

/**
 * The issues to propose now: new ones, or some of the backlog with `backlog`. At most `most` wait for the operator, so
 * that nothing is spent on what nobody reads. Resolves to `{ keys }`, or to `{ keys: [], full }` with those that
 * wait, when they are too many already.
 */
export async function toPropose({ root, projects, limits, backlog = false }, { now, openIssues: read }) {
  const { most, types } = limits;
  const since = await firstLook(root, now());
  const waiting = await undecided(root);
  if (waiting.length >= most) return { keys: [], full: waiting };
  const known = await knownIssues(root, projects);
  const found = await read({ projects, types, known, ...backlog ? {} : { since } });
  return { keys: found.slice(0, most - waiting.length) };
}

const EASY = object({ easiest: list(object({ key: text, why: text })) });

/**
 * The issues of `projects` that nobody has and that look the easiest to fix and to review, the easiest first: at most
 * `most` keys, that a session without any tool chose among the latest ones.
 */
export async function easiestIssues({ projects, types, known, most, limits }, get = fetch, ask = askAlone) {
  const found = await search(`${freeIssues({ projects, types, known })} ORDER BY created DESC`,
    "summary,description,priority,components,issuelinks", get);
  if (found.length === 0) return [];
  const { easiest } = await ask("easy", { most, issues: found.map(({ key, fields }) => ({ key, title: fields.summary,
    priority: fields.priority?.name, components: (fields.components ?? []).map(({ name }) => name),
    description: (fields.description ?? "").slice(0, MOST_TEXT) })) }, EASY, limits);
  const keys = new Set(found.map(({ key }) => key));
  return [...new Set(easiest.map(({ key }) => key))].filter((key) => keys.has(key)).slice(0, most);
}

const easyFile = (root) => join(root, "easy.json");

/**
 * Chooses the easy issues of `projects` to fix, for `count` fixes to review. Twice as many are chosen, as Triage finds
 * some that are already fixed, or that need a decision. Resolves to how many were chosen.
 */
export async function chooseEasy({ root, projects, count, types, limits }, { easiestIssues: read }) {
  const keys = await read({ projects, types, known: await knownIssues(root, projects), most: 2 * count, limits });
  await writeJson(easyFile(root), { projects, count, keys });
  return keys.length;
}

/**
 * The easy issues to start now: as many as still miss, as those that cannot go on by themselves do not count. One that
 * the operator took off the board does, and is not started again.
 */
export async function nextEasy(root) {
  const { count = 0, keys = [] } = await readFile(easyFile(root), "utf8").then(JSON.parse).catch(() => ({}));
  // One that was taken off the board has a date after its key.
  const known = new Set((await readdir(join(root, "runs")).catch(() => [])).map((name) => name.split(".")[0]));
  const isTaken = async (key) => {
    const data = await readFile(join(root, "runs", key, "run.json"), "utf8").then(JSON.parse).catch(() => undefined);
    if (!data?.stages) return true;
    // The next one would be refused too, as when the usage limit is reached.
    if (Object.values(data.stages).some(({ stopped }) => /^The session ended early \(failed\)/.test(stopped))) {
      return true;
    }
    const isStuck = ({ stopped, result }) => stopped
      || !["done", "nothing"].includes(result?.answer?.outcome ?? "done");
    if (Object.values(data.stages).some(isStuck)) return false;
    // Its plan waits for the operator.
    if (data.stages.plan?.result && !data.plan?.approved) return false;
    return data.outcome ? data.outcome.state === "accepted" : !data.stages.triage?.result;
  };
  const started = keys.filter((key) => known.has(key));
  const taken = (await Promise.all(started.map(isTaken))).filter(Boolean).length;
  return keys.filter((key) => !known.has(key)).slice(0, Math.max(0, count - taken));
}
