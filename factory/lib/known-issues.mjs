// Before the operator is asked to create an issue: the ones of its project that already say the same, closed and
// restricted ones included. They are read here, with the operator's token. A session then compares them, without any
// tool, on this machine: it can only answer, so a restricted issue goes nowhere but to the operator. What it answers is
// never given to another session, as those can read the web, nor kept in the files of a run, which some are given.
import { tmpdir } from "node:os";
import { ownLogin } from "./own-login.mjs";
import { trackerOf } from "./trackers.mjs";
import { run } from "./sbx.mjs";
import { readSession } from "./session.mjs";
import { oneLine } from "./terminal.mjs";
import { asData, stageRules } from "./writing.mjs";

/** A tracker answers with that many issues at most. */
const MOST_READ = 1000;
/** How many of them the session compares, and how much of each. */
const MOST_COMPARED = 40;
const MOST_TEXT = 1500;

const wordsOf = (text) => text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)
  .concat(text.toLowerCase().split(/[^a-z0-9]+/)).filter((word) => word.length > 2 && !/^\d+$/.test(word));

/** How much each word of an issue counts: those of its title twice. */
function weigh({ title, description }) {
  const words = new Map([...new Set(wordsOf(description ?? ""))].map((word) => [word, 1]));
  for (const word of wordsOf(title)) words.set(word, 2);
  return words;
}

/** The `issues` that look the most like `issue`, the closest one first, by the rare words they share. */
export function mostAlike(issue, issues, most = MOST_COMPARED) {
  const all = issues.map((one) => ({ one, words: weigh(one) }));
  const having = new Map();
  for (const { words } of all) for (const word of words.keys()) having.set(word, (having.get(word) ?? 0) + 1);
  const rare = (word) => Math.log((all.length + 1) / (having.get(word) ?? 0.5));
  const lengthOf = (words) => Math.hypot(...[...words].map(([word, times]) => times * rare(word))) || 1;
  const mine = weigh(issue);
  return all.map(({ one, words }) => {
    const shared = [...mine].filter(([word]) => words.has(word))
      .reduce((sum, [word, times]) => sum + times * words.get(word) * rare(word) ** 2, 0);
    return { one, score: shared / lengthOf(words) };
  }).sort((one, other) => other.score - one.score).slice(0, most).map(({ one }) => one);
}

/** The words to ask a tracker for when a project has too many issues to read them all: the longest of the title. */
export const termsOf = ({ title }) => [...new Set(title.split(/[^\w]+/).filter((word) => word.length > 3))]
  .sort((one, other) => other.length - one.length).slice(0, 6);

/** The issues of a project of JIRA that can say the same as `issue`: those that the owner of `token` can read. */
export async function readLikely(project, issue, { token = process.env.JIRA_API_TOKEN, request = fetch } = {}) {
  const ask = async (jql, maxResults) => {
    const response = await request(`https://jira.xwiki.org/rest/api/2/search?maxResults=${maxResults}`
      + `&fields=summary,description,status,resolution,security&jql=${encodeURIComponent(jql)}`,
    { signal: AbortSignal.timeout(60_000), headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error(`JIRA answered ${response.status} for the issues of ${project}`);
    return response.json();
  };
  const of = `project = "${project}"`;
  const { total } = await ask(of, 0);
  const terms = termsOf(issue).map((term) => `text ~ "${term}"`).join(" OR ");
  const { issues } = await ask(total <= MOST_READ || !terms ? `${of} ORDER BY updated DESC`
    : `${of} AND (${terms}) ORDER BY updated DESC`, MOST_READ);
  return issues.map(({ key, fields: { summary, description, status, resolution, security } }) => ({ key,
    title: summary, description: description ?? "", state: resolution?.name ?? status.name,
    restricted: Boolean(security) }));
}

const ANSWER = { type: "object", additionalProperties: false, required: ["same"], properties: { same: { type: "array",
  maxItems: 3, items: { type: "object", additionalProperties: false, required: ["key", "why"],
    properties: { key: { type: "string" }, why: { type: "string", maxLength: 300 } } } } } };

/** Has a session without any tool say which of the `issues` are about the problem of `issue`, as `{ key, why }`. */
export async function compare(issue, issues, limits, runner = run) {
  const answer = await askAlone("known", { issue, existing: issues.map(({ key, title, description, state }) =>
    ({ key, title, state, description: description.slice(0, MOST_TEXT) })) }, ANSWER, limits, runner);
  return answer.same;
}

/**
 * Has a session without any tool answer the stage `id` from `data`, on this machine. Resolves to its answer, of the
 * form of `schema`.
 */
export async function askAlone(id, data, schema, { model, budgetUsd, minutes }, runner = run, login = ownLogin) {
  const prompt = `${await stageRules(id, { alone: true })}\n${asData(data)}`;
  // Nothing of this machine is given to it either: no settings, no server, and a folder that has nothing.
  const { code, stdout, stderr } = await runner("claude", ["-p", "--model", model, "--max-budget-usd",
    String(budgetUsd), "--json-schema", JSON.stringify(schema), "--tools", "", "--strict-mcp-config",
    "--setting-sources", "", "--no-session-persistence", "--output-format", "stream-json", "--verbose"],
  { input: prompt, timeout: minutes * 60_000, cwd: tmpdir(),
    env: { JIRA_API_TOKEN: undefined, OPENPROJECT_API_TOKEN: undefined } });
  const session = readSession(stdout.toString(), code);
  login.heard(session);
  const { status, detail, answer } = session;
  if (status !== "done") throw new Error(`The session ended with: ${status}. ${detail ?? stderr.slice(0, 300)}`);
  return answer;
}

/**
 * The issues of the project that say the same as `issue`, a `{ title, description }`, as a text for the operator
 * alone. `except` is the issue under way, which would be the closest one. It never fails: it then says what could not
 * be searched.
 */
export async function alreadyReported(project, issue, limits, { except, read, judge = compare } = {}) {
  const { name, token, readLikely: ask } = trackerOf(project);
  const all = Boolean(process.env[token]);
  const only = all ? "" : ` Restricted ones were not searched, as ${token} is not set where you started the factory.`;
  try {
    const issues = mostAlike(issue,
      (await (read ?? ask)(project, issue)).filter(({ key }) => key !== except));
    const same = issues.length > 0 ? await judge(issue, issues, limits) : [];
    const found = same.flatMap(({ key, why }) => {
      const one = issues.find((other) => other.key === key);
      return one ? [`${key} (${one.restricted ? "restricted, " : ""}${one.state}), "${oneLine(one.title)}": ${
        oneLine(why)}`] : [];
    });
    return `${found.length > 0 ? `${name} may have it already. ${found.join(" ")}`
      : `No issue of ${name} says the same.`}${only}`;
  } catch (error) {
    return `${name} could not be searched for an issue that says the same: ${oneLine(error.message)}`;
  }
}
