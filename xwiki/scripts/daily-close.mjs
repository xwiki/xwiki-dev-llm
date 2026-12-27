#!/usr/bin/env node
/**
 * Gathers a developer's open work — GitHub pull requests, JIRA issues, OpenProject work packages, forum
 * topics they started, and what others wait for them to answer (daily-close-asked.mjs) — applies the
 * deterministic "how close is it to done" rules of the
 * xwiki-daily-close skill, and ranks what is worth closing today.
 *
 * The rules live here rather than in the skill's prose so that "ready" means the same thing every
 * day and for every developer, and can be reviewed in a pull request. What code cannot decide (did
 * this thread reach a conclusion, does this comment ask something of you) is left as questions for
 * the session's model, which answers them into a file that `rank` merges back.
 *
 *   node daily-close.mjs collect [--only gh|jira|op|forum] [--full]
 *                                                          gather + classify, write today's run file; reads again only
 *                                                          what changed since the last run, unless --full
 *   node daily-close.mjs pending [--json]                  items still waiting for a judgement, whole with --json
 *   node daily-close.mjs show <itemId>                     one item's facts, questions and evidence
 *   node daily-close.mjs rank [--budget N] [--others-budget N] [--json]
 *                                                          merge the answers, rank, print the report, or all the ranked
 *                                                          work as JSON for a program that shows it
 *   node daily-close.mjs accept <topicId> <postNumber>      mark a forum post as the solution (writes)
 *   node daily-close.mjs done <itemId> <action>            record an action taken through the skill
 *   node daily-close.mjs config [key=value ...]            show or set github/jira/forum/budget/othersBudget
 *
 * State lives in `<work root>/daily-close/` (see state-dir.mjs): `config.json`, `history.jsonl`,
 * `actions.jsonl`, and `runs/<date>.json` with the model's `runs/<date>.answers.json` next to it.
 * `answers.json` keeps every run's judgements: `pending` and `rank` carry one into a later day's
 * answers while its item is unchanged (daily-close-answers.mjs), and `rank` records the new ones.
 *
 * Every remote failure is an error that names the category it broke, never an empty result: the
 * GitHub search API answers HTTP 403 once past 30 requests a minute, and a script that read that as
 * "nothing found" would report every issue as having no commit.
 *
 * Node built-ins only, plus the `gh` CLI for GitHub (it owns the developer's login).
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { carryOver, remember } from "./daily-close-answers.mjs";
import { askedSince, isOpenTopic, unanswered } from "./daily-close-asked.mjs";
import { MOST_FOUND, keysIn, lastRunWith, reusableIssue, reusableTopic, sinceDay } from "./daily-close-reuse.mjs";
import { workRoot } from "./state-dir.mjs";

const JIRA = "https://jira.xwiki.org";
const OPENPROJECT = "https://op.xwiki.org";
const FORUM = "https://forum.xwiki.org";
const DAY = 864e5;
// Past this much time without human activity an item is stale: counted in the stats, never offered.
const STALE_DAYS = 180;
// A repository where the developer wrote at least this share of the last year's commits has no
// second reviewer to wait for, so the approval rule does not hold its pull requests back.
const SOLE_COMMITTER_SHARE = 0.9;
const DEFAULT_BUDGET = 10;
const DEFAULT_OTHERS_BUDGET = 5;
// Accounts whose comments are not a human waiting for an answer.
const BOTS = new Set(["claude", "sonarqubecloud", "socket-security", "renovate-bot", "renovate",
  "dependabot", "github-actions", "codecov", "xwikiorg", "system", "discobot"]);

const dir = join(workRoot(), "daily-close");
const runsDir = join(dir, "runs");
// The judgements of every earlier run, reused while their item's facts stay the same.
const memoryFile = join(dir, "answers.json");
const today = new Date().toISOString().slice(0, 10);

// ---- small helpers ---------------------------------------------------------------------------

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const days = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DAY) : null);
const isBot = (login) => !login || login.endsWith("[bot]") || BOTS.has(login);
const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback);
const writeJson = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);
const latest = (...isos) => isos.filter(Boolean).sort().at(-1) ?? null;
const keyPattern = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? true : argv[++i] ?? true;
    else out._.push(argv[i]);
  }
  return out;
}

// The search API allows 30 requests a minute; spacing them is cheaper than being refused.
let lastSearch = 0;
function gh(argv, { search = false, json = true } = {}) {
  for (let attempt = 0; ; attempt++) {
    if (search) {
      sleep(Math.max(0, lastSearch + 2100 - Date.now()));
      lastSearch = Date.now();
    }
    const r = spawnSync("gh", argv, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.status === 0) return json ? JSON.parse(r.stdout || "null") : r.stdout;
    const err = `${r.stderr ?? ""}${r.error?.message ?? ""}`.trim();
    if (attempt < 4 && /rate limit|secondary|abuse|HTTP 403|HTTP 429|HTTP 50[234]/i.test(err)) {
      sleep(15000 * (attempt + 1));
      continue;
    }
    throw new Error(`gh ${argv.slice(0, 2).join(" ")}: ${err.split("\n")[0] || `exit ${r.status}`}`);
  }
}

async function http(url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    // `gh` blocks this process, which then misses that the server closed a connection: a new one for each request.
    const res = await fetch(url, { headers: { Accept: "application/json", Connection: "close", ...headers },
      signal: AbortSignal.timeout(60_000) }).catch((error) => {
      if (attempt >= 4) throw new Error(`${url.split("?")[0]}: ${error.cause?.message ?? error.message}`);
    });
    if (!res) {
      sleep(5000 * (attempt + 1));
      continue;
    }
    if (res.ok) return res.json();
    if (attempt < 4 && (res.status === 429 || res.status >= 502)) {
      sleep((Number(res.headers.get("retry-after")) || 5 * (attempt + 1)) * 1000);
      continue;
    }
    throw new Error(`${url.split("?")[0]}: HTTP ${res.status}`);
  }
}

const jiraHeaders = () => (process.env.JIRA_API_TOKEN ? { Authorization: `Bearer ${process.env.JIRA_API_TOKEN}` } : {});
const jira = (path) => http(`${JIRA}${path}`, jiraHeaders());
const op = (path) => http(`${OPENPROJECT}/api/v3${path}`,
  { Authorization: `Bearer ${process.env.OPENPROJECT_API_TOKEN}` });
const forumHeaders = () => (process.env.DISCOURSE_API_KEY && process.env.DISCOURSE_API_USERNAME
  ? { "Api-Key": process.env.DISCOURSE_API_KEY, "Api-Username": process.env.DISCOURSE_API_USERNAME } : {});
const forum = (path) => http(`${FORUM}${path}`, forumHeaders());

async function jiraSearch(jql, fields) {
  const issues = [];
  for (let startAt = 0; ;) {
    // validateQuery=warn: a `key in (...)` naming one unknown or restricted key would otherwise fail
    // the whole query.
    const page = await jira(`/rest/api/2/search?validateQuery=warn&maxResults=100&startAt=${startAt}`
      + `&fields=${fields}&jql=${encodeURIComponent(jql)}`);
    issues.push(...page.issues);
    startAt += page.issues.length;
    if (!page.issues.length || startAt >= page.total) return issues;
  }
}

// ---- configuration and identity --------------------------------------------------------------

function config() {
  return readJson(join(dir, "config.json"), {});
}

function orgs() {
  return ["xwiki", "xwiki-contrib", ...(process.env.XWIKI_LLM_ORGS ?? "").split(/[\s,]+/).filter(Boolean)];
}

// ---- GitHub ----------------------------------------------------------------------------------

const PR_FIELDS = `number title url body isDraft createdAt mergeable reviewDecision
author{login __typename} repository{nameWithOwner}
latestReviews(first:30){nodes{state submittedAt body url author{login}}} participants(first:100){nodes{login}}
reviewThreads(first:100){nodes{isResolved isOutdated comments(first:1){nodes{author{login} body url}}}}
comments(last:8){nodes{author{login} createdAt body url}}
commits(last:1){nodes{commit{committedDate statusCheckRollup{state}}}}`;

// How many pull requests one query reads: GitHub gives up on a query that takes more than 10 seconds.
const PRS_AT_ONCE = 15;

/** The pull requests at `urls`, by URL. */
function fetchPrs(urls) {
  const found = new Map();
  const read = (some) => {
    for (let i = 0; i < some.length; i += PRS_AT_ONCE) {
      const asked = some.slice(i, i + PRS_AT_ONCE);
      const parts = asked.map((url, n) => {
        const [, owner, name, number] = url.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/);
        return `p${n}:repository(owner:"${owner}",name:"${name}"){pullRequest(number:${number}){${PR_FIELDS}}}`;
      });
      const { data } = gh(["api", "graphql", "-f", `query=query{${parts.join("\n")}}`]);
      asked.forEach((url, n) => found.set(url, data[`p${n}`].pullRequest));
    }
  };
  read(urls);
  // GitHub computes mergeability lazily: the first read of a PR nobody looked at lately is UNKNOWN.
  const unknown = urls.filter((url) => found.get(url).mergeable === "UNKNOWN");
  if (unknown.length) {
    sleep(3000);
    read(unknown);
  }
  return found;
}

// Who the developer can merge without a second reviewer: repos where they wrote nearly everything.
const soleCache = new Map();
function soleCommitter(repo, me) {
  if (!soleCache.has(repo)) {
    const since = new Date(Date.now() - 365 * DAY).toISOString();
    const authors = [];
    for (let page = 1; page <= 3; page++) {
      const logins = gh(["api", `repos/${repo}/commits?since=${since}&per_page=100&page=${page}`,
        "--jq", "[.[].author.login]"]);
      authors.push(...logins.filter((l) => !isBot(l)));
      if (logins.length < 100) break;
    }
    soleCache.set(repo, authors.length > 0 && authors.filter((l) => l === me).length / authors.length >= SOLE_COMMITTER_SHARE);
  }
  return soleCache.get(repo);
}

function classifyPr(item) {
  if (item.stale) return { cls: "stale", blockers: [] };
  const mine = item.group === "mine";
  const b = [];
  if (item.draft) b.push(item.approved ? "draft (approved: undraft it)" : "draft");
  if (item.conflict) b.push(mine ? "conflict: rebase" : "conflict: the author must rebase");
  if (item.ci === "FAILURE" || item.ci === "ERROR") b.push("CI red");
  if (item.ci === "PENDING" || item.ci === "EXPECTED") b.push("CI running");
  if (item.changesRequestedBy.length) b.push(`changes requested by ${item.changesRequestedBy.join(", ")}`);
  if (item.liveThreads.length) b.push(`${item.liveThreads.length} open review thread(s)`);
  if (item.waitingOnYou) b.push(`answer ${item.lastOther.by}`);
  if (item.waitingOn) b.push(`waiting on ${item.waitingOn.who.join(", ")} (asked ${item.waitingOn.at.slice(0, 10)})`);
  if (item.needsApproval && !item.approved) b.push(`needs an approval (${item.issueType})`);
  const hard = item.changesRequestedBy.length > 0 || item.liveThreads.length > 3 || (item.draft && !item.approved)
    || (item.conflict && /FAILURE|ERROR/.test(item.ci ?? "")) || Boolean(item.waitingOn);
  const cls = b.length === 0 ? "ready" : !hard && b.length <= 2 ? "close" : "not-close";
  return { cls, blockers: b };
}

// Words that make an @-mention a request rather than a thank-you.
const REQUEST = /\?|\b(review|look|approve|check|could you|can you|please|let me know)\b/i;

// Who the developer's own last message leaves the next step to: the author of a PR they reviewed with comments, and
// the participants they @-mention with a request. Only participants count, since an "@Something" in prose is as often
// a Java annotation or a javadoc tag as a login. A person stops being waited on once they comment or review after that
// message, or, for the author, push a commit after it.
function waitingOnOthers(me, author, participants, comments, reviews, lastCommitAt) {
  const last = [...comments.filter((c) => c.by === me).map((c) => ({ at: c.at, url: c.url, text: c.text })),
    ...reviews.filter((r) => r.author?.login === me && r.body?.trim())
      .map((r) => ({ at: r.submittedAt, url: r.url, text: r.body, review: r.state }))]
    .sort((x, y) => x.at.localeCompare(y.at)).at(-1);
  if (!last) return null;
  // Quoted lines are someone else's words, and code is not prose.
  const own = last.text.replace(/```[\s\S]*?(```|$)/g, "").replace(/`[^`\n]*`/g, "")
    .split("\n").filter((l) => !l.trimStart().startsWith(">")).join("\n");
  const known = new Map(participants.map((l) => [l.toLowerCase(), l]));
  const who = new Set(REQUEST.test(own)
    ? [...own.matchAll(/(?<![\w@])@([A-Za-z0-9-]+)/g)].map((m) => known.get(m[1].toLowerCase()))
      .filter((l) => l && l !== me && !isBot(l)) : []);
  if (author !== me && /COMMENTED|CHANGES_REQUESTED/.test(last.review ?? "")) who.add(author);
  const answered = (login) => [...comments.filter((c) => c.by === login).map((c) => c.at),
    ...reviews.filter((r) => r.author?.login === login).map((r) => r.submittedAt),
    login === author ? lastCommitAt : null].some((at) => at && at > last.at);
  const left = [...who].filter((l) => !answered(l));
  return left.length ? { who: left, at: last.at, url: last.url } : null;
}

function collectGithub(me) {
  const owners = orgs().flatMap((o) => ["--owner", o]);
  const byUrl = new Map();
  for (const [role, flag] of [["author", "--author"], ["review", "--review-requested"], ["assignee", "--assignee"],
    ["asked", "--mentions"], ["asked", "--commenter"]]) {
    const recent = role === "asked" ? ["--updated", `>=${askedSince()}`] : [];
    const found = gh(["search", "prs", flag, me, ...owners, "--state", "open", ...recent, "--limit", "300",
      "--json", "url"], { search: true });
    for (const { url } of found) {
      if (!byUrl.has(url)) byUrl.set(url, new Set());
      byUrl.get(url).add(role);
    }
  }
  const read = fetchPrs([...byUrl.keys()]);
  const prs = [...byUrl].map(([url, roles]) => ({ pr: read.get(url), roles }));
  // Issue types decide whether a PR needs an approval: one query for every key the titles carry.
  const keys = [...new Set(prs.flatMap(({ pr }) => pr.title.match(keyPattern) ?? []))];
  return { prs, keys, me };
}

async function buildGithubItems({ prs, keys, me }) {
  const types = new Map();
  for (let i = 0; i < keys.length; i += 50) {
    for (const issue of await jiraSearch(`key in (${keys.slice(i, i + 50).join(",")})`, "issuetype")) {
      types.set(issue.key, issue.fields.issuetype.name);
    }
  }
  return prs.flatMap(({ pr, roles }) => {
    const repo = pr.repository.nameWithOwner;
    const author = pr.author?.login ?? "ghost";
    // A GitHub App's login comes without its "[bot]" suffix here, so ask for the type instead.
    const app = pr.author?.__typename === "Bot";
    // Neither theirs, nor to review, nor assigned: only what somebody asked them there counts.
    const asked = roles.size === 1 && roles.has("asked");
    const group = roles.has("author") ? "mine" : asked ? "asked" : roles.has("review") ? "review"
      : app || isBot(author) ? "routine" : "assigned";
    const comments = pr.comments.nodes.map((c) => ({ by: c.author?.login, at: c.createdAt, url: c.url, text: c.body.slice(0, 1500) }))
      .filter((c) => !isBot(c.by));
    const reviews = pr.latestReviews.nodes;
    const question = asked ? unanswered([{ by: author, at: pr.createdAt, url: pr.url, text: pr.body?.slice(0, 1500) },
      ...comments, ...reviews.map((r) => ({ by: r.author?.login, at: r.submittedAt, url: r.url, text: r.body }))]
      // An approval without a text is an answer too. A review that is not sent yet has no date.
      .filter(({ by, at, text }) => at && !isBot(by) && (text || by === me)), me, { answers: true }) : undefined;
    if (asked && !question) return [];
    const myLast = latest(...comments.filter((c) => c.by === me).map((c) => c.at),
      ...reviews.filter((r) => r.author?.login === me).map((r) => r.submittedAt), author === me ? pr.createdAt : null);
    const lastOther = question ?? comments.filter((c) => c.by !== me).at(-1) ?? null;
    const lastCommit = pr.commits.nodes[0]?.commit;
    const issueKeys = pr.title.match(keyPattern) ?? [];
    const issueType = issueKeys.map((k) => types.get(k)).find(Boolean) ?? null;
    const item = {
      id: `gh:${repo}#${pr.number}`, kind: "pr", group, repo, number: pr.number, url: pr.url,
      title: pr.title, author, authorQuery: app ? `app/${author.replace(/\[bot\]$/, "")}` : author,
      created: pr.createdAt, draft: pr.isDraft,
      lastActivity: latest(pr.createdAt, lastCommit?.committedDate, comments.at(-1)?.at),
      conflict: pr.mergeable === "CONFLICTING", ci: lastCommit?.statusCheckRollup?.state ?? "NONE",
      approved: reviews.some((r) => r.state === "APPROVED") && !reviews.some((r) => r.state === "CHANGES_REQUESTED"),
      changesRequestedBy: reviews.filter((r) => r.state === "CHANGES_REQUESTED").map((r) => r.author?.login),
      liveThreads: pr.reviewThreads.nodes.filter((t) => !t.isResolved && !t.isOutdated)
        .map((t) => ({ by: t.comments.nodes[0]?.author?.login, url: t.comments.nodes[0]?.url, text: t.comments.nodes[0]?.body.slice(0, 800) })),
      outdatedThreads: pr.reviewThreads.nodes.filter((t) => !t.isResolved && t.isOutdated).length,
      lastOther, waitingOnYou: Boolean(lastOther && (!myLast || lastOther.at > myLast)),
      waitingOn: waitingOnOthers(me, author, pr.participants.nodes.map((p) => p.login), comments, reviews,
        lastCommit?.committedDate),
      issueKeys, issueType,
      dependsOn: [...(pr.body ?? "").matchAll(/depends on (?:#|https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/)(\d+)/gi)]
        .map((m) => `gh:${repo}#${m[1]}`),
    };
    item.stale = days(item.lastActivity) > STALE_DAYS;
    if (group === "mine" && !item.stale && /New Feature|Improvement/.test(issueType ?? "")) {
      item.needsApproval = !soleCommitter(repo, me);
      if (!item.needsApproval) item.note = "no reviewer available: merging unreviewed";
    }
    Object.assign(item, asked ? { asked, cls: "close", blockers: [`answer ${question.by}`] } : classifyPr(item));
    item.questions = [];
    if (item.waitingOnYou && !item.stale) {
      item.questions.push({ ask: `Does ${lastOther.by}'s last comment ask something of ${me}, ask for the PR to be closed`
        + " instead of merged, or only acknowledge? Answer with the action it calls for.", evidence: lastOther });
    }
    if (item.liveThreads.length && !item.stale && !asked) {
      item.questions.push({ ask: "For each open review thread: is it already addressed (a later commit or reply), or what"
        + " exactly is still to do?", evidence: item.liveThreads });
    }
    return item;
  });
}

// ---- JIRA and OpenProject --------------------------------------------------------------------

const branchCache = new Map();
function stableBranches(repo) {
  if (!branchCache.has(repo)) {
    // With --paginate, --jq runs once per page: ask for lines, not one JSON document per page.
    const names = gh(["api", `repos/${repo}/branches?per_page=100`, "--paginate", "--jq", ".[].name"], { json: false })
      .split("\n").filter((n) => /^stable-\d/.test(n));
    const version = (n) => n.match(/\d+/g).map(Number);
    names.sort((a, b) => {
      const [x, y] = [version(a), version(b)];
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      return 0;
    });
    // The maintained lines are the newest few; older ones receive no backports.
    branchCache.set(repo, names.slice(0, 3));
  }
  return branchCache.get(repo);
}

const subjectsCache = new Map();
function branchSubjects(repo, branch, since) {
  const key = `${repo}@${branch}@${since}`;
  if (!subjectsCache.has(key)) {
    subjectsCache.set(key, gh(["api", `repos/${repo}/commits?sha=${branch}&since=${since}&per_page=100`, "--paginate",
      "--jq", ".[].commit.message | split(\"\\n\")[0]"], { json: false }).split("\n"));
  }
  return subjectsCache.get(key);
}

const pomCache = new Map();
function pomVersion(repo, branch) {
  const key = `${repo}@${branch}`;
  if (!pomCache.has(key)) {
    let version = null;
    try {
      const pom = gh(["api", `repos/${repo}/contents/pom.xml?ref=${branch}`, "-H", "Accept: application/vnd.github.raw"],
        { json: false });
      version = pom.replace(/<parent>[\s\S]*?<\/parent>/, "").match(/<version>([^<]+)<\/version>/)?.[1] ?? null;
    } catch {
      // A repo without a root pom (infra, docker) simply has no version to propose.
    }
    pomCache.set(key, version);
  }
  return pomCache.get(key);
}

const touchedCache = new Map();
/**
 * The issue keys that a commit or a pull request of the organizations has named since the run `last`; undefined when
 * there is no such run, or too much to list. A commit or a pull request changes nothing in its issue, so the date of
 * the issue does not tell.
 */
function keysTouchedSince(last) {
  if (!last) return undefined;
  if (!touchedCache.has(last)) touchedCache.set(last, readTouched(last));
  return touchedCache.get(last);
}

function readTouched(last) {
  const owners = orgs().flatMap((o) => ["--owner", o]);
  const day = `>=${sinceDay(last)}`;
  const limit = ["--limit", String(MOST_FOUND)];
  const commits = gh(["search", "commits", ...owners, "--committer-date", day, ...limit, "--json", "commit"],
    { search: true });
  const prs = gh(["search", "prs", ...owners, "--updated", day, ...limit, "--json", "title"], { search: true });
  if (commits.length >= MOST_FOUND || prs.length >= MOST_FOUND) return undefined;
  return keysIn([...commits.map((c) => c.commit.message), ...prs.map((p) => p.title)]);
}

async function collectJira(me, last) {
  const jql = process.env.JIRA_API_TOKEN ? "assignee = currentUser() AND resolution = Unresolved"
    : `assignee = "${me}" AND resolution = Unresolved`;
  const issues = await jiraSearch(jql, "summary,status,issuetype,created,updated,project");
  return issueItems(issues.map(({ key, fields: f }) => ({ id: `jira:${key}`, group: "jira", key,
    url: `${JIRA}/browse/${key}`, title: `${key}: ${f.summary}`, type: f.issuetype.name, status: f.status.name,
    project: f.project.key, created: f.created, lastActivity: f.updated })), last, {
    // When it was last reopened, and what was said then.
    async readReopen({ key }) {
      const full = await jira(`/rest/api/2/issue/${key}?expand=changelog&fields=comment`);
      const at = full.changelog.histories
        .filter((h) => h.items.some((i) => i.field === "status" && i.toString === "Reopened")).map((h) => h.created)
        .sort().at(-1);
      return { at, reason: at && full.fields.comment.comments.filter((c) => c.created >= at.slice(0, 10))
        .map((c) => c.body.slice(0, 600))[0] };
    },
    readUnreleased: async ({ project }) => (await jira(`/rest/api/2/project/${project}/versions`))
      .filter((v) => !v.released && !v.archived).map((v) => v.name),
  });
}

/** The open issues of others where somebody asked something to the developer, who did not answer since. */
async function collectAskedInJira(me) {
  const issues = await jiraSearch(`comment ~ "${me}" AND updated >= ${askedSince()} AND resolution = Unresolved`
    + ` AND (assignee is EMPTY OR assignee != "${me}")`, "summary,created,updated,comment");
  return issues.flatMap(({ key, fields: f }) => {
    const question = unanswered(f.comment.comments.map((c) => ({ by: c.author?.name, at: c.created,
      text: c.body.slice(0, 1500) })), me);
    if (!question) return [];
    return [{ id: `jira:${key}`, kind: "issue", group: "jira-asked", asked: true, key, url: `${JIRA}/browse/${key}`,
      title: `${key}: ${f.summary}`, created: question.at, lastActivity: f.updated, waitingOnYou: true, cls: "close",
      blockers: [`answer ${question.by}`], questions: [{ ask: `Does this comment ask something of ${me}, or only`
        + " name them? Answer with what it asks.", evidence: question }] }];
  });
}

const idOf = ({ href }) => href.split("/").at(-1);

async function collectOpenProject(me, last) {
  const filters = JSON.stringify([{ assignee: { operator: "=", values: ["me"] } },
    { status: { operator: "o", values: [] } }]);
  const found = [];
  for (let offset = 1; ; offset++) {
    const page = await op(`/work_packages?pageSize=100&offset=${offset}&filters=${encodeURIComponent(filters)}`);
    found.push(...page._embedded.elements);
    if (!page._embedded.elements.length || found.length >= page.total) break;
  }
  const closed = (await op("/statuses"))._embedded.elements.filter((s) => s.isClosed).map((s) => s.name);
  return issueItems(found.map((w) => ({ id: `op:${w.displayId}`, group: "op", key: w.displayId,
    url: `${OPENPROJECT}/work_packages/${w.displayId}`, title: `${w.displayId}: ${w.subject}`,
    type: w._links.type.title, status: w._links.status.title, project: idOf(w._links.project), created: w.createdAt,
    lastActivity: w.updatedAt })), last, {
    async readReopen({ key }) {
      const changes = (await op(`/work_packages/${key}/activities`))._embedded.elements;
      const at = changes.filter(({ details = [] }) => details.some(({ raw }) => closed.some((name) =>
        raw.startsWith(`Status changed from ${name} to `)))).map((a) => a.createdAt).sort().at(-1);
      return { at, reason: at && changes.filter((a) => a.createdAt >= at && a.comment?.raw)
        .map((a) => a.comment.raw.slice(0, 600))[0] };
    },
    readUnreleased: async ({ project }) => (await op(`/projects/${project}/versions`))._embedded.elements
      .filter((v) => v.status === "open").map((v) => v.name),
  });
}

/**
 * The commits and the open pull requests of the organizations that name one of the issues `keys`. GitHub takes six words
 * with OR between them in one search: one for each issue would take minutes, and its limit refuses the last ones.
 */
function searchCode(keys) {
  const owners = orgs().flatMap((o) => ["--owner", o]);
  const code = { commits: [], prs: [] };
  for (let i = 0; i < keys.length; i += 6) {
    const words = keys.slice(i, i + 6).flatMap((key, at) => at ? ["OR", key] : [key]);
    const search = (what, options) => gh(["search", what, ...words, ...owners, "--limit", String(MOST_FOUND),
      ...options], { search: true });
    code.commits.push(...search("commits", ["--json", "sha,repository,commit,url"]));
    code.prs.push(...search("prs", ["--state", "open", "--json", "url,title,repository,number"]));
  }
  return code;
}

/** Whether each of the issues `found` can be closed, from its commits and its pull requests. */
async function issueItems(found, last, { readReopen, readUnreleased }) {
  const known = new Map((last?.items ?? []).map((item) => [item.id, item]));
  const touched = found.length ? keysTouchedSince(last) : undefined;
  const items = [];
  const toRead = [];
  for (const issue of found) {
    const stale = days(issue.lastActivity) > STALE_DAYS;
    const before = stale ? undefined : reusableIssue(known.get(issue.id), issue, touched);
    const item = before ?? { ...issue, kind: "issue", stale, commits: [], openPrs: [], questions: [] };
    items.push(item);
    if (before) continue;
    if (stale) item.cls = "stale";
    else toRead.push([issue, item]);
  }
  const code = searchCode(toRead.map(([{ key }]) => key));
  for (const [issue, item] of toRead) {
    const keyRe = new RegExp(`\\b${issue.key}\\b`);
    // Private security forks (`-ghsa-`) mirror the real commits; counting them would double them.
    item.commits = code.commits
      .filter((c) => keyRe.test(c.commit.message) && !c.repository.fullName.includes("-ghsa-"))
      .map((c) => ({ repo: c.repository.fullName, sha: c.sha, url: c.url, date: c.commit.committer.date }));
    item.openPrs = code.prs.filter((p) => keyRe.test(p.title))
      .map((p) => `gh:${p.repository.nameWithOwner}#${p.number}`);
    if (item.openPrs.length) {
      item.cls = "close";
      item.blockers = ["close once its pull request(s) are merged"];
      continue;
    }
    if (!item.commits.length) {
      item.cls = "not-close";
      item.blockers = ["no code yet"];
      continue;
    }
    // A reopen after the last commit means the developer decided the work is not finished.
    const lastCommit = latest(...item.commits.map((c) => c.date));
    const { at: reopened, reason } = await readReopen(issue);
    if (reopened && Date.parse(reopened) > Date.parse(lastCommit)) {
      item.cls = "not-close";
      item.blockers = [`reopened on ${reopened.slice(0, 10)}, after the last commit`];
      item.reopenReason = reason ?? null;
      continue;
    }
    item.cls = "ready";
    item.blockers = [];
    item.branches = [];
    for (const repo of [...new Set(item.commits.map((c) => c.repo))]) {
      const defaultBranch = gh(["api", `repos/${repo}`, "--jq", ".default_branch"], { json: false }).trim();
      item.branches.push({ repo, branch: defaultBranch, pomVersion: pomVersion(repo, defaultBranch) });
      const since = item.commits.map((c) => c.date).sort()[0];
      for (const branch of stableBranches(repo)) {
        if (branchSubjects(repo, branch, since).some((s) => keyRe.test(s))) {
          item.branches.push({ repo, branch, pomVersion: pomVersion(repo, branch) });
        }
      }
    }
    item.unreleasedVersions = (await readUnreleased(issue)).slice(-12);
    item.questions.push({ ask: "Fix Versions: map each branch's pom version to the matching unreleased version of the"
      + " issue tracker; if a supported branch the bug affects is missing, this is a backport to do (close, not ready).",
    evidence: { branches: item.branches, unreleasedVersions: item.unreleasedVersions } });
  }
  return items;
}

// ---- Forum -----------------------------------------------------------------------------------

const stripHtml = (html) => html.replace(/<aside[\s\S]*?<\/aside>/g, " [quote] ").replace(/<[^>]+>/g, " ")
  .replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ").trim();

/** What the posts of the topic `id` say, and the pull requests and issues they link to. */
async function readTopic(id) {
  const topic = await forum(`/t/${id}.json`);
  let posts = topic.post_stream.posts;
  const missing = topic.post_stream.stream.filter((one) => !posts.some((p) => p.id === one));
  for (let i = 0; i < missing.length; i += 20) {
    const query = missing.slice(i, i + 20).map((one) => `post_ids[]=${one}`).join("&");
    posts = posts.concat((await forum(`/t/${id}/posts.json?${query}`)).post_stream.posts);
  }
  posts.sort((a, b) => a.post_number - b.post_number);
  // Links are read from the HTML before it is stripped, or the PR and issue references are lost.
  const links = [...new Set(posts.flatMap((p) => [
    ...[...p.cooked.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)].map((m) => `gh:${m[1]}#${m[2]}`),
    ...(stripHtml(p.cooked).match(keyPattern) ?? []).map((k) => `jira:${k}`),
    ...[...p.cooked.matchAll(/(?:jira\.xwiki\.org\/browse|op\.xwiki\.org\/work_packages)\/([A-Z][A-Z0-9]+-\d+)/g)]
      .map((m) => `jira:${m[1]}`),
  ]))];
  return { links, posts: posts.map((p) => ({ n: p.post_number, by: p.username, at: p.created_at,
    replyTo: p.reply_to_user?.username, text: stripHtml(p.cooked).slice(0, p.post_number === 1 ? 5000 : 2000) })) };
}

async function collectForum(me, last) {
  const known = new Map((last?.items ?? []).map((item) => [item.id, item]));
  const site = await forum("/site.json");
  const news = new Set(site.categories.filter((c) => /news/i.test(c.name) || /news/i.test(c.slug)).map((c) => c.id));
  const topics = [];
  for (let page = 0; ; page++) {
    const list = (await forum(`/topics/created-by/${encodeURIComponent(me)}.json?page=${page}`)).topic_list;
    topics.push(...list.topics);
    if (!list.topics.length || !list.more_topics_url) break;
  }
  const items = [];
  // Each category's "About the … category" description topic is the category's, not a discussion.
  // Only each category's own page names it, at the end of its `topic_url`; ask each category once.
  const about = new Set();
  for (const id of new Set(topics.map((x) => x.category_id))) {
    const url = await forum(`/c/${id}/show.json`).then((c) => c.category.topic_url, () => null);
    about.add(Number(url?.match(/\/(\d+)$/)?.[1]));
  }
  for (const t of topics.filter((x) => !x.has_accepted_answer && !x.closed && !x.archived && !news.has(x.category_id)
    && !about.has(x.id))) {
    const item = {
      id: `forum:${t.id}`, kind: "topic", group: "forum", url: `${FORUM}/t/${t.id}`, title: t.title,
      category: site.categories.find((c) => c.id === t.category_id)?.name ?? String(t.category_id),
      created: t.created_at, lastActivity: t.last_posted_at, postsCount: t.posts_count,
      stale: days(t.last_posted_at) > STALE_DAYS, questions: [],
    };
    items.push(item);
    if (item.stale) {
      item.cls = "stale";
      continue;
    }
    Object.assign(item, reusableTopic(known.get(item.id), item) ?? await readTopic(t.id));
    const myLast = item.posts.filter((p) => p.by === me).at(-1)?.at;
    const addressed = item.posts.filter((p) => p.by !== me && p.at > (myLast ?? "")
      && (p.replyTo === me || new RegExp(`@${me}\\b`, "i").test(p.text)));
    item.waitingOnYou = addressed.length > 0;
    item.daysIdle = days(t.last_posted_at);
    // Vote hints only: a vote said in words ("yes", "lgtm") is the judge's to count.
    const votes = {};
    for (const p of item.posts.slice(1)) {
      const m = p.text.replace(/\[quote\]/g, "").match(/(?:^|[\s(])([+-][01])(?=$|[\s,.!):])/);
      if (m) votes[p.by] = m[1];
    }
    item.votes = votes;
    item.cls = null;
    item.questions.push({
      ask: `Classify this topic ${me} started (today is ${today}). READY: a post states the conclusion (vote result or`
        + " consensus summary) and any follow-up it promised is done; give that post number. CLOSE-a: the vote window"
        + " (~72h) has passed or the discussion is quiet with no open disagreement, but no conclusion post exists; draft one."
        + " CLOSE-b: a conclusion exists but promised follow-up is visibly not done; name it. CLOSE-c: a question or point"
        + ` addressed to ${me} is unanswered and blocks concluding; quote it. NOT-CLOSE: open disagreement, a vote still`
        + " running, or not a topic that concludes.",
      evidence: "posts (see `show`)",
    });
  }
  return items;
}

/** The proposals and votes of others that the developer did not answer, and the posts that wait for their answer. */
async function collectAskedOnForum(me, last) {
  const known = new Map((last?.items ?? []).map((item) => [item.id, item]));
  const found = new Map();
  for (const tag of ["proposal", "vote"]) {
    for (const topic of (await forum(`/tag/${tag}.json?order=created`)).topic_list.topics) {
      if (isOpenTopic(topic)) found.set(topic.id, tag);
    }
  }
  // Only the developer's own key reads their notifications: 1 is a mention, 2 a reply.
  if (forumHeaders()["Api-Key"]) {
    for (const { notification_type: type, topic_id: id, created_at: at } of
      (await forum("/notifications.json?limit=60")).notifications) {
      if ([1, 2].includes(type) && id && at >= askedSince() && !found.has(id)) found.set(id, null);
    }
  }
  const items = [];
  for (const [id, tag] of found) {
    const topic = await forum(`/t/${id}.json`);
    const item = { id: `forum:${id}`, kind: "topic", group: "forum-asked", asked: true, url: `${FORUM}/t/${id}`,
      title: topic.title, created: topic.created_at, lastActivity: topic.last_posted_at, postsCount: topic.posts_count,
      questions: [] };
    if (topic.accepted_answer || topic.closed || topic.archived) continue;
    Object.assign(item, reusableTopic(known.get(item.id), item) ?? await readTopic(id));
    if (item.posts[0].by === me) continue;
    const question = unanswered(item.posts.filter(({ by }) => !isBot(by)), me);
    if (question) {
      Object.assign(item, { waitingOnYou: true, cls: "close", blockers: [`answer ${question.by}`] });
      item.questions.push({ ask: `Does this post ask something of ${me}, or only acknowledge? Answer with what it`
        + " asks.", evidence: question });
    } else if (tag && !item.posts.some(({ by }) => by === me)) {
      Object.assign(item, { cls: "close", blockers: [tag === "vote" ? "vote" : "say what you think of it"] });
    } else {
      continue;
    }
    items.push(item);
  }
  return items;
}

// ---- collect ---------------------------------------------------------------------------------

async function collect(opts) {
  mkdirSync(runsDir, { recursive: true });
  const cfg = config();
  const only = opts.only ? new Set(String(opts.only).split(",")) : null;
  // The newest first: two runs of a day have the same date.
  const earlier = opts.full ? [] : readdirSync(runsDir).filter((name) => /^[\d-]+(\.[a-z-]+)?\.json$/.test(name)
    && !name.endsWith(".answers.json")).sort().slice(-10).map((name) => readJson(join(runsDir, name)))
    .sort((a, b) => (b.collectedAt ?? "").localeCompare(a.collectedAt ?? ""));
  const run = { date: today, collectedAt: new Date().toISOString(), partial: Boolean(only), identities: {},
    skipped: {}, errors: {}, items: [] };
  // Per category: who the developer is there (null skips it, with the reason), and how to collect.
  const categories = {
    gh: [() => cfg.github ?? gh(["api", "user", "--jq", ".login"], { json: false }).trim(), null,
      async (me) => buildGithubItems(collectGithub(me))],
    jira: [async () => (process.env.JIRA_API_TOKEN ? (await jira("/rest/api/2/myself")).name : cfg.jira),
      "no JIRA_API_TOKEN and no `jira` username in config",
      async (me, last) => [...await collectJira(me, last), ...await collectAskedInJira(me)]],
    op: [async () => (process.env.OPENPROJECT_API_TOKEN ? (await op("/users/me")).login : undefined),
      "no OPENPROJECT_API_TOKEN", collectOpenProject],
    forum: [() => cfg.forum ?? process.env.DISCOURSE_API_USERNAME,
      "no forum username: run `config forum=<username>`",
      async (me, last) => [...await collectForum(me, last), ...await collectAskedOnForum(me, last)]],
  };
  for (const [name, [identify, whySkipped, gather]] of Object.entries(categories)) {
    if (only && !only.has(name)) continue;
    try {
      const me = await identify();
      if (!me) {
        run.skipped[name] = whySkipped;
        continue;
      }
      run.identities[name] = me;
      run.items.push(...await gather(me, lastRunWith(earlier, name, me)));
    } catch (e) {
      run.errors[name] = e.message;
    }
  }
  run.forumWrite = Boolean(forumHeaders()["Api-Key"]);
  const file = runFile(opts);
  writeJson(file, run);
  const pending = run.items.filter(needsJudgement).length;
  console.log(`run: ${file}`);
  console.log(`items: ${run.items.length}, waiting for a judgement: ${pending}`);
  for (const [c, why] of Object.entries(run.skipped)) console.log(`skipped ${c}: ${why}`);
  for (const [c, why] of Object.entries(run.errors)) console.log(`ERROR ${c}: ${why}`);
  if (run.identities.forum && !run.forumWrite) console.log("forum: read-only (no DISCOURSE_API_KEY): drafts only");
}

// A narrowed run gets its own file, so it never replaces the day's full run.
const runFile = (opts) => opts.run ?? join(runsDir, opts.only ? `${today}.${String(opts.only).replace(/,/g, "-")}.json`
  : `${today}.json`);

const needsJudgement = (item) => item.cls !== "stale" && item.questions?.length > 0;

function loadRun(opts) {
  const file = runFile(opts);
  if (!existsSync(file)) throw new Error(`no run file ${file}: run \`collect\` first`);
  const answersFile = file.replace(/\.json$/, ".answers.json");
  const run = readJson(file);
  const answers = readJson(answersFile, {});
  // What an earlier day judged on the same facts is not asked again.
  const { carried, dropped } = carryOver(run.items.filter(needsJudgement), answers, readJson(memoryFile, {}),
    today);
  if (carried || dropped) writeJson(answersFile, answers);
  return { run, answers, answersFile, carried, dropped };
}

// ---- pending / show --------------------------------------------------------------------------

function pending(opts) {
  const { run, answers, answersFile, carried, dropped } = loadRun(opts);
  const left = run.items.filter((i) => needsJudgement(i) && !answers[i.id]);
  if (opts.json) {
    console.log(JSON.stringify({ answersFile, items: left }));
    return;
  }
  console.log(`answers file: ${answersFile}`);
  if (carried) console.log(`${carried} answer(s) carried from earlier runs, their items unchanged since`);
  if (dropped) console.log(`${dropped} answer(s) dropped, their items changed since they were judged`);
  console.log(`${left.length} item(s) waiting for a judgement:`);
  for (const i of left) console.log(`${i.id}\t${i.cls ?? "unjudged"}\t${i.title.slice(0, 80)}`);
}

function show(opts) {
  const { run } = loadRun(opts);
  const item = run.items.find((i) => i.id === opts._[1]);
  if (!item) throw new Error(`no item ${opts._[1]} in the run`);
  console.log(JSON.stringify(item, null, 1));
}

// ---- rank ------------------------------------------------------------------------------------

const SEVERITY = { ready: 0, close: 1, "not-close": 2, stale: 3 };

function units(items) {
  const parent = new Map(items.map((i) => [i.id, i.id]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const join2 = (a, b) => parent.has(a) && parent.has(b) && parent.set(find(a), find(b));
  // An answer to somebody is a unit of its own: joined to the developer's work, it would hold it back.
  const joins = (i) => i.cls !== "stale" && !i.asked;
  // A key does not say which of the two issue trackers has it.
  const live = (id) => items.find((i) => (i.id === id || i.id === id.replace(/^jira:/, "op:")) && joins(i));
  for (const i of items.filter(joins)) {
    for (const id of [...(i.issueKeys ?? []).map((k) => `jira:${k}`), ...i.dependsOn ?? [], ...i.openPrs ?? [],
      ...i.links ?? []]) {
      const linked = live(id);
      if (linked) join2(i.id, linked.id);
    }
  }
  const groups = new Map();
  for (const i of items) {
    const root = find(i.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  }
  return [...groups.values()].map((members) => {
    // Steps in the order they are done: conclude the thread, merge the PRs (dependencies first),
    // then close the issues the merges finish.
    const prs = members.filter((m) => m.kind === "pr");
    const ordered = [];
    const visit = (p) => {
      if (ordered.includes(p)) return;
      for (const d of p.dependsOn ?? []) {
        const dep = prs.find((x) => x.id === d);
        if (dep) visit(dep);
      }
      ordered.push(p);
    };
    prs.sort((a, b) => a.created.localeCompare(b.created)).forEach(visit);
    const steps = [...members.filter((m) => m.kind === "topic"), ...ordered,
      ...members.filter((m) => m.kind === "issue").sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))];
    // An issue held only by a PR of the same unit follows that PR rather than blocking the unit.
    const follows = (m) => m.kind === "issue" && m.openPrs?.length && m.openPrs.every((p) => members.some((x) => x.id === p));
    const acting = steps.filter((m) => !follows(m));
    const lead = acting[0] ?? steps[0];
    const worst = Math.max(...acting.map((m) => SEVERITY[m.cls] ?? 2));
    const cls = lead.cls === "ready" && worst > 0 ? "close" : lead.cls;
    return {
      steps, cls, title: lead.title, waitingOnYou: steps.some((m) => m.waitingOnYou && m.cls !== "stale"),
      age: Math.max(...steps.map((m) => days(m.created))), routine: steps.every((m) => m.group === "routine"),
      // Whose work it is follows the first step: another person's PR to review is theirs, even when
      // merging it closes one of your issues.
      theirs: Boolean(lead.asked) || (lead.kind === "pr" && lead.group !== "mine"),
    };
  });
}

function categoryOf(item) {
  return item.kind === "pr" ? `gh-${item.group}` : item.group;
}

function stats(items) {
  const out = {};
  for (const i of items) {
    const c = categoryOf(i);
    out[c] ??= { open: 0, ready: 0, close: 0, "not-close": 0, stale: 0, unjudged: 0, ages: [] };
    out[c].open++;
    out[c][i.cls ?? "unjudged"]++;
    out[c].ages.push(days(i.created));
  }
  for (const s of Object.values(out)) {
    s.oldest = Math.max(...s.ages);
    s.median = median(s.ages);
    delete s.ages;
  }
  return out;
}

const SPARK = "▁▂▃▄▅▆▇█";
function sparkline(values) {
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  return values.map((v) => SPARK[hi === lo ? 3 : Math.round(((v - lo) / (hi - lo)) * 7)]).join("");
}

/** What to do with an item, as `{ label, url, what, notes }`. */
function stepOf(m) {
  const what = m.action ?? (m.kind === "pr" ? (m.cls === "ready" ? (m.group === "mine" ? "merge" : "review and merge")
    : (m.blockers ?? []).join("; "))
    : m.kind === "issue" ? (m.cls === "ready" ? `close (on ${m.branches.map((b) => b.branch).join(", ")})`
      : (m.blockers ?? []).join("; "))
      : m.asked ? m.blockers.join("; ") : m.cls);
  const label = m.kind === "pr" ? `${m.repo.split("/")[1]}#${m.number}` : m.kind === "issue" ? m.key : `forum ${m.id.slice(6)}`;
  const notes = [m.note, m.judgedOn ? `judged ${m.judgedOn}` : null,
    m.outdatedThreads ? `${m.outdatedThreads} outdated thread(s) to resolve` : null].filter(Boolean);
  return { label, url: m.solutionUrl ?? m.url, what, notes };
}

function describeStep(m) {
  const { label, url, what, notes } = stepOf(m);
  return `[${label}](${url}): ${what}${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

function rank(opts) {
  const { run, answers } = loadRun(opts);
  const cfg = config();
  // Remembered on the facts as collected, before the answers below rewrite them.
  writeJson(memoryFile, remember(run.items, answers, readJson(memoryFile, {}), today,
    { prune: !run.partial && !Object.keys(run.errors).length }));
  // The developer's answers override the rules: a judge reading "this one can now be closed" turns
  // a merge into a close.
  for (const item of run.items) {
    const a = answers[item.id];
    if (!a) continue;
    if (a.cls) item.cls = a.cls;
    if (a.action) item.action = a.action;
    if (a.note) item.note = a.note;
    if (a.solutionPost) item.solutionUrl = `${item.url}/${a.solutionPost}`;
    // A comment that only acknowledges, or a PR its author parked, is nobody waiting on you.
    if (a.waiting === false) item.waitingOnYou = false;
    if (a.carried) item.judgedOn = a.carried;
  }
  const all = units(run.items);
  const tier = (u) => (u.waitingOnYou ? 0 : u.cls === "ready" ? 1 : 2);
  // Waiting decides the order, never eligibility: someone waiting on a thread the judge found
  // nothing to do in is not today's work.
  const offered = all.filter((u) => !u.routine && (u.cls === "ready" || u.cls === "close"))
    .sort((a, b) => tier(a) - tier(b) || b.age - a.age);
  // Two buckets, each with its own budget, so other people's old PRs never crowd out your own
  // finished work, nor the reverse.
  const cap = (n) => (run.partial ? Infinity : Number(n));
  const buckets = [
    { title: "Your work", units: offered.filter((u) => !u.theirs),
      budget: cap(opts.budget ?? cfg.budget ?? DEFAULT_BUDGET) },
    { title: "Others' work waiting on you", units: offered.filter((u) => u.theirs),
      budget: cap(opts["others-budget"] ?? cfg.othersBudget ?? DEFAULT_OTHERS_BUDGET) },
  ];
  const routine = run.items.filter((i) => i.group === "routine" && i.cls === "ready");

  const s = stats(run.items);
  const historyFile = join(dir, "history.jsonl");
  const history = existsSync(historyFile) ? readFileSync(historyFile, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
  const previous = history.filter((h) => h.date < today).at(-1);
  if (!run.partial && !Object.keys(run.errors).length) {
    const kept = history.filter((h) => h.date !== today);
    kept.push({ date: today, stats: s });
    writeFileSync(historyFile, `${kept.map((h) => JSON.stringify(h)).join("\n")}\n`);
    history.splice(0, history.length, ...kept);
  }
  const actions = existsSync(join(dir, "actions.jsonl"))
    ? readFileSync(join(dir, "actions.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];

  const unjudged = run.items.filter((i) => i.cls === null && !answers[i.id]);
  if (opts.json) {
    // Everything that is not stale, in the order of the report: whoever shows it chooses how much.
    const shown = [...offered, ...all.filter((u) => !u.routine && u.cls === "not-close")];
    console.log(JSON.stringify({ date: run.date, collectedAt: run.collectedAt, skipped: run.skipped,
      errors: run.errors, stats: s, unjudged: unjudged.length,
      units: shown.map(({ title, cls, waitingOnYou, theirs, age, steps }) => ({ title, cls, waitingOnYou, theirs, age,
        steps: steps.filter((m) => m.cls !== "stale").map((m) => ({ id: m.id, kind: m.kind, ...stepOf(m) })) })),
      routine: routine.map((m) => ({ id: m.id, title: m.title, ...stepOf(m) })) }));
    return;
  }
  const out = [];
  const me = Object.values(run.identities)[0] ?? "";
  out.push(`# Daily close: ${today} (${me})`, "");
  for (const [c, why] of Object.entries(run.skipped)) out.push(`- skipped **${c}**: ${why}`);
  for (const [c, why] of Object.entries(run.errors)) out.push(`- **ERROR ${c}**: ${why} (this category is missing, not empty)`);
  out.push("", "| Category | Open | Ready | Close | Not close | Stale | Unjudged | Oldest | Median | vs last run |",
    "|---|---|---|---|---|---|---|---|---|---|");
  for (const [c, v] of Object.entries(s).sort()) {
    const prev = previous?.stats?.[c]?.open;
    const delta = prev === undefined ? "—" : `${v.open - prev >= 0 ? "+" : ""}${v.open - prev}`;
    out.push(`| ${c} | ${v.open} | ${v.ready} | ${v.close} | ${v["not-close"]} | ${v.stale} | ${v.unjudged} | ${v.oldest}d | ${v.median}d | ${delta} |`);
  }
  const month = history.filter((h) => days(h.date) <= 30);
  if (month.length > 1) {
    out.push("", "30-day trend (open items): " + Object.keys(s).sort()
      .map((c) => `${c} ${sparkline(month.map((h) => h.stats[c]?.open ?? 0))}`).join(" · "));
  }
  const week = actions.filter((a) => days(a.date) <= 7).length;
  out.push("", `Closed through this skill in the last 7 days: ${week}`, "");
  for (const bucket of buckets) {
    const shown = bucket.units.slice(0, bucket.budget);
    out.push(`## ${bucket.title}: ${shown.length}${bucket.units.length > shown.length ? ` of ${bucket.units.length}` : ""}`, "");
    shown.forEach((u, n) => {
      const tag = u.waitingOnYou ? "**waiting on you** · " : u.cls === "ready" ? "ready · " : "close · ";
      out.push(`${n + 1}. ${tag}${u.title} (${u.age}d)`);
      for (const m of u.steps) out.push(`   - ${describeStep(m)}`);
    });
    out.push("");
  }
  if (routine.length) {
    const authors = [...new Set(routine.map((r) => `author:${r.authorQuery}`))];
    const q = `is:pr is:open assignee:${run.identities.gh} ${authors.join(" ")}`;
    out.push("", `## Routine PRs (outside the budget)`, "",
      `${routine.length} green, mergeable PR(s) by bots assigned to you: review and merge them in bulk.`
      + ` [Open the list](https://github.com/pulls?q=${encodeURIComponent(q)})`);
  }
  if (unjudged.length) out.push("", `${unjudged.length} item(s) still unjudged: run \`pending\`.`);
  const report = out.join("\n");
  writeFileSync(runFile(opts).replace(/\.json$/, ".md"), `${report}\n`);
  console.log(report);
}

// ---- accept ----------------------------------------------------------------------------------

// The one write the script does, because the forum MCP has no "accept solution" tool and a curl
// command line would put the API key in the process list. Run only after the developer said yes.
async function accept(opts) {
  const [, topic, number] = opts._;
  if (!topic || !number) throw new Error("usage: accept <topicId> <postNumber>");
  if (!forumHeaders()["Api-Key"]) throw new Error("no DISCOURSE_API_KEY/DISCOURSE_API_USERNAME: mark it by hand");
  const post = await forum(`/posts/by_number/${topic}/${number}.json`);
  const res = await fetch(`${FORUM}/solution/accept.json`, {
    method: "POST", headers: { ...forumHeaders(), "Content-Type": "application/x-www-form-urlencoded" },
    body: `id=${post.id}`,
  });
  if (!res.ok) throw new Error(`accepting ${FORUM}/t/${topic}/${number}: HTTP ${res.status}`);
  console.log(`accepted ${FORUM}/t/${topic}/${number} as the solution`);
}

// ---- done / config ---------------------------------------------------------------------------

function done(opts) {
  const [, id, ...action] = opts._;
  if (!id || !action.length) throw new Error("usage: done <itemId> <action>");
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "actions.jsonl"), `${JSON.stringify({ date: new Date().toISOString(), id, action: action.join(" ") })}\n`);
  // Acted on, the judgement is spent: if the item is still open tomorrow, it has moved on.
  const memory = readJson(memoryFile, {});
  if (memory[id]) {
    delete memory[id];
    writeJson(memoryFile, memory);
  }
}

function setConfig(opts) {
  mkdirSync(dir, { recursive: true });
  const cfg = config();
  for (const pair of opts._.slice(1)) {
    const [k, v] = pair.split("=");
    if (!["github", "jira", "forum", "budget", "othersBudget"].includes(k)) throw new Error(`unknown config key ${k}`);
    cfg[k] = /budget/i.test(k) ? Number(v) : v;
  }
  writeJson(join(dir, "config.json"), cfg);
  console.log(JSON.stringify(cfg));
}

const opts = args(process.argv.slice(2));
const commands = { collect, pending, show, rank, accept, done, config: setConfig };
const command = commands[opts._[0] ?? "collect"];
if (!command) {
  console.error(`unknown command ${opts._[0]}; one of ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
try {
  await command(opts);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
