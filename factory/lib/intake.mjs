// The issues that the factory proposes by itself: the new ones of JIRA, and some of the backlog when the operator asks.
// It only gives them a Triage. Then the operator decides.
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { undecided } from "./record.mjs";

const JIRA = "https://jira.xwiki.org";
/** The most issues read at once. JIRA gives the first ones, by the order of the search. */
const MOST = 200;

/**
 * The keys of the open issues of `projects` that nobody has, of one of `types`: those created after `since`, the oldest
 * first, or all without it, starting with those that people voted for. `known` are left out. JIRA only gives what
 * everyone can read.
 */
export async function openIssues({ projects, types, since, known = [] }, get = fetch) {
  const names = (list) => list.map((name) => `"${name}"`).join(",");
  const query = [`project in (${names(projects)})`, "resolution is EMPTY", "status not in (Closed, Resolved)",
    "assignee is EMPTY", `issuetype in (${names(types)})`,
    // Left out by JIRA: they could otherwise fill all that it gives.
    ...known.length > 0 ? [`key not in (${known.join(",")})`] : []].join(" AND ");
  // JIRA only takes minutes, in the time zone of its server: a day more is read, then left out here.
  const day = since && new Date(Date.parse(since) - 24 * 3_600_000).toISOString().slice(0, 10);
  const jql = since ? `${query} AND created >= "${day}" ORDER BY created ASC`
    : `${query} ORDER BY votes DESC, priority DESC, created DESC`;
  const response = await get(`${JIRA}/rest/api/2/search?validateQuery=false&maxResults=${MOST}&fields=created&jql=${
    encodeURIComponent(jql)}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} to the search of issues`);
  const { issues } = await response.json();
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
  await writeFile(`${file}.new`, `${JSON.stringify({ since })}\n`);
  await rename(`${file}.new`, file);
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
