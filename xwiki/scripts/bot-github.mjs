#!/usr/bin/env node
/*
 * The way a routine writes to GitHub: as the XWiki LLM bot, and never as anyone else.
 *
 * In a routine sandbox, `gh`, `curl` and the GitHub MCP server go through a proxy that re-signs every
 * api.github.com request with the routine owner's credentials, whatever token it carries: a PR opened
 * with `gh` carries the owner's name. Node's fetch does not use that proxy, so the token this script
 * sends is the identity GitHub sees. It checks that identity before writing and reads it back after.
 *
 * Usage:
 *   node bot-github.mjs whoami
 *   node bot-github.mjs pr --repo <owner>/<name> --routine <name> --head <branch> --base <branch> \
 *     --title <title> --file body.md [--assignee <login>]... [--draft] [--no-lock] [--write]
 *   node bot-github.mjs comment --repo <owner>/<name> --number <n> --file body.md [--write]
 *   node bot-github.mjs thread --payload <file>
 *
 * `pr` opens the pull request, or reuses the open one with the same head, labels it `llm-agent`,
 * assigns it and locks its conversation to collaborators, every step idempotent, so that a re-run
 * completes a half-done PR rather than opening a second one. In xwiki-dev-llm it refuses a branch that
 * changes a file its routine may not (ROUTINE_FILES). Its body ends with a marker naming the
 * routine that opened it (`--routine`), which is how the routine answering a mention of the bot knows
 * whose work the PR is. The head branch is pushed beforehand (by the Claude GitHub App in a routine).
 * `comment` answers on a PR the bot opened, and only there. Nothing is written without `--write`: the
 * default prints what would be.
 *
 * `thread` prints a PR's conversation as the routine answering a mention may read it: the PR body and
 * only the comments and reviews the payload of that run lists as trusted. The payload is written by
 * the gate workflow (mention-gate.mjs), which alone can tell who holds write access; the rest of the
 * thread, anyone's to write in a public repository, never reaches the model.
 *
 * Exit codes: 0 done (or rehearsed), 1 error, 2 bad arguments or no bot token, 3 the PR is open but
 * not locked, 4 refused (wrong identity, not the bot's PR, a file the routine may not change).
 *
 * Environment: GH_TOKEN_BOT, and deliberately nothing else: no fallback to GH_TOKEN or GITHUB_TOKEN,
 * which hold a person's own credentials.
 */

import { readFileSync } from 'node:fs';
import { exitAfterOutput, invokedDirectly } from './cli-entry.mjs';

export const BOT = 'xwikiorg-llm-bot';

// The label every machine-generated PR carries, so that reviewers, filters and the other routines
// (xwiki-fix-sonarqube-issue checks it for work in flight) can tell it from a person's.
export const LABEL = 'llm-agent';

/** The marker ending the body of every PR the bot opens, naming the routine that opened it. */
export const routineMarker = routine => `<!-- xwiki-routine: ${routine} -->`;

/** The routine a PR body's marker names, or null: on its last non-empty line only, where `pr` puts it. */
export function routineOf(body) {
  const last = (body ?? '').trimEnd().split('\n').pop();
  return /^<!-- xwiki-routine: ([a-z0-9-]+) -->$/.exec(last?.trim() ?? '')?.[1] ?? null;
}

// Knowledge and the data describing it: never what runs on a developer's machine or decides what does.
const KNOWLEDGE = [/^xwiki\/(kb|skills)\/.+\.md$/, /^xwiki\/kb\/_meta\/.+\/[^/]+\.json$/,
  /^eval\/backlog\.json$/, /^scripts\/size-budgets\.json$/, /^scripts\/kb-source-(pins|seen)\.json$/];

/** The files each unattended routine working on this plugin's own repository may change, by routine. */
const ROUTINE_FILES = {
  // The weekly consolidation and the KB source sync, which the same routine runs.
  consolidation: [...KNOWLEDGE, /^xwiki\/instructions\/.+\.md$/, /^docs\/.+\.md$/, /^(README|CLAUDE)\.md$/],
  'kb-batch': [...KNOWLEDGE, /^eval\/questions\/[^/]+\.json$/]
};

/**
 * Why a routine may not open a PR for a branch, or null: the files it changes that are not the routine's to
 * change. Asked of GitHub, which compares what was really pushed.
 */
async function forbiddenFiles({ repo, routine, head, base }) {
  const allowed = repo === 'xwiki/xwiki-dev-llm' && ROUTINE_FILES[routine];
  if (!allowed) return null;
  const { files } = await github(`/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
  // GitHub lists at most 300 files: past that, some would go unchecked.
  if (files.length >= 300) return `${head} changes 300 files or more, too many to check`;
  const forbidden = [...new Set(files.flatMap(file => [file.filename, file.previous_filename ?? file.filename]))]
    .filter(path => !allowed.some(pattern => pattern.test(path)));
  return forbidden.length ? `the ${routine} routine may not change ${forbidden.join(', ')}` : null;
}

/** A refusal to write: the caller reports it rather than retrying another way. */
export class Refused extends Error {}

/**
 * One GitHub REST call with the bot token.
 *
 * @param {string} path the path under https://api.github.com
 * @param {RequestInit} [init] the method and body
 * @returns {Promise<any>} the parsed body, or null for 204 No Content
 */
export async function github(path, init = {}) {
  const token = process.env.GH_TOKEN_BOT;
  // A read may go out anonymously, so that a rehearsal works on a developer's machine; a write never.
  if (!token && (init.method || 'GET') !== 'GET') {
    throw new Refused('GH_TOKEN_BOT is not set: this writes as the bot or not at all');
  }
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'xwiki-bot-github',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  if (!res.ok) {
    throw new Error(`GitHub ${init.method || 'GET'} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  return res.status === 204 ? null : res.json();
}

/** The login GH_TOKEN_BOT authenticates as; refuses when it is not the bot. */
export async function checkBot() {
  if (!process.env.GH_TOKEN_BOT) throw new Refused('GH_TOKEN_BOT is not set: this writes as the bot or not at all');
  const login = (await github('/user')).login;
  if (login !== BOT) throw new Refused(`GH_TOKEN_BOT authenticates as ${login}, not ${BOT}`);
  return login;
}

const post = (path, body, method = 'POST') => github(path, { method, body: JSON.stringify(body) });

/**
 * Opens a pull request as the bot, or completes the open one with the same head.
 *
 * @param {object} options
 * @param {string} options.repo `<owner>/<name>`
 * @param {(() => Promise<string|null>)} [options.beforeOpen] asked only when a new PR would be
 *   opened: a reason not to open it, or null; it is how a routine caps the PRs of one run
 * @returns {Promise<{url: string|null, number?: number, steps: string[], locked?: boolean,
 *   refused?: string}>} `steps` says what was done or, in a rehearsal, what would be
 */
export async function openPullRequest({ repo, routine, head, base, title, body, assignees = [], draft = false,
  lock = true, write = false, beforeOpen = null }) {
  if (!/^[a-z0-9-]+$/.test(routine ?? '')) throw new Refused('the routine opening the PR is named, in lowercase and dashes');
  // Always appended, so that a marker quoted inside the body (from a log, say) never decides it.
  body = `${body.trimEnd()}\n\n${routineMarker(routine)}\n`;
  const todo = [LABEL && `label ${LABEL}`, assignees.length ? `assign ${assignees.join(', ')}` : 'leave unassigned',
    lock ? 'lock to collaborators' : 'leave unlocked'];
  if (!write) {
    console.log(`--- would open on ${repo}: ${head} → ${base}${draft ? ' (draft)' : ''} ---\n${title}\n\n${body}`);
    return { url: null, steps: todo.map(step => `would ${step}`) };
  }
  await checkBot();
  const owner = repo.split('/')[0];
  const steps = [];
  const forbidden = await forbiddenFiles({ repo, routine, head, base });
  if (forbidden) return { url: null, steps, refused: forbidden };
  let pr = (await github(`/repos/${repo}/pulls?state=open&head=${owner}:${encodeURIComponent(head)}`))[0];
  if (pr) {
    steps.push(`reused open PR #${pr.number}`);
  } else {
    const refused = beforeOpen && await beforeOpen();
    if (refused) return { url: null, steps, refused };
    pr = await post(`/repos/${repo}/pulls`, { title, head, base, body, draft, maintainer_can_modify: true });
    steps.push(`opened #${pr.number}`);
  }
  // Read back, not assumed: the identity this exists to protect is the one thing worth checking.
  if (pr.user?.login !== BOT) {
    return { url: pr.html_url, number: pr.number, steps,
      refused: `#${pr.number} is ${pr.user?.login}'s, not ${BOT}'s: nothing more done on it` };
  }
  // Each step after the PR is reported rather than thrown: the PR is open either way, labelling and
  // assigning need the bot's Triage role and locking its Write role on the repository, and the
  // caller decides from `locked` whether it may watch the PR.
  const attempt = async (done, failed, call) => {
    try {
      await call();
      steps.push(done);
      return true;
    } catch (error) {
      steps.push(`${failed} — ${error.message}`);
      return false;
    }
  };
  await attempt(`labelled ${LABEL}`, `NOT labelled ${LABEL}`,
    () => post(`/repos/${repo}/issues/${pr.number}/labels`, { labels: [LABEL] }));
  if (assignees.length) {
    await attempt(`assigned ${assignees.join(', ')}`, 'NOT assigned',
      () => post(`/repos/${repo}/issues/${pr.number}/assignees`, { assignees }));
  }
  const locked = lock && await attempt('locked to collaborators', 'NOT locked',
    () => post(`/repos/${repo}/issues/${pr.number}/lock`, {}, 'PUT'));
  return { url: pr.html_url, number: pr.number, steps, locked };
}

/**
 * Comments on a PR the bot opened, as the bot.
 *
 * @returns {Promise<{url: string|null, refused?: string}>}
 */
export async function commentOnPullRequest({ repo, number, body, write = false }) {
  const pull = await github(`/repos/${repo}/pulls/${number}`);
  if (pull.user?.login !== BOT) {
    return { url: null, refused: `#${number} was opened by ${pull.user?.login}, not ${BOT}: the bot comments only on its own PRs` };
  }
  if (!write) {
    console.log(`--- would comment on ${pull.html_url} ---\n${body}`);
    return { url: null };
  }
  await checkBot();
  const created = await post(`/repos/${repo}/issues/${number}/comments`, { body });
  if (created.user?.login !== BOT) {
    return { url: created.html_url, refused: `posted as ${created.user?.login}, not ${BOT} — delete it by hand` };
  }
  return { url: created.html_url };
}

/** Every page of a GitHub list. */
async function all(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await github(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

/**
 * A comment without the lines it quotes: a committer quoting someone else's words makes them no more
 * trusted than they were.
 */
export function ownWords(body) {
  const lines = [];
  for (const line of (body ?? '').split('\n')) {
    if (!/^\s*>/.test(line)) lines.push(line);
    else if (lines.at(-1) !== '[quoted text not shown]') lines.push('[quoted text not shown]');
  }
  return lines.join('\n');
}

/**
 * A PR's conversation, keeping only what the payload lists as trusted.
 *
 * @param {object} payload the gate's payload: `repository`, `pull_request`, and `trusted`, the ids of
 *   the issue comments, reviews and review comments written by people with write access or the bot
 * @returns {Promise<{pull: object, routine: string|null, items: object[], omitted: number}>} the items
 *   in the order they were written; `omitted` counts the others
 */
export async function readThread(payload) {
  const { repository: repo, pull_request: number, trusted = {} } = payload ?? {};
  if (!/^\w[\w.-]*\/\w[\w.-]*$/.test(repo ?? '') || !Number.isInteger(number)) {
    throw new Refused('the payload names no repository and pull request');
  }
  const pull = await github(`/repos/${repo}/pulls/${number}`);
  const kinds = {
    issue_comment: [`/repos/${repo}/issues/${number}/comments`, c => c.created_at],
    review: [`/repos/${repo}/pulls/${number}/reviews`, r => r.submitted_at],
    review_comment: [`/repos/${repo}/pulls/${number}/comments`, c => c.created_at]
  };
  const items = [];
  let omitted = 0;
  for (const [kind, [path, at]] of Object.entries(kinds)) {
    const ids = new Set((trusted[kind] ?? []).map(Number));
    for (const item of await all(path)) {
      if (kind === 'review' && !item.body) continue;
      if (!ids.has(item.id)) {
        omitted++;
        continue;
      }
      items.push({ kind, id: item.id, by: item.user?.login, at: at(item), url: item.html_url, body: ownWords(item.body),
        ...(item.path ? { path: item.path, line: item.line ?? item.original_line, hunk: item.diff_hunk } : {}),
        ...(item.in_reply_to_id ? { reply_to: item.in_reply_to_id } : {}) });
    }
  }
  items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return { pull, routine: routineOf(pull.body), items, omitted };
}

function printThread({ pull, routine, items, omitted }) {
  const lines = [`# ${pull.html_url}: ${pull.title}`, `state: ${pull.state}, by ${pull.user?.login}, head ${pull.head?.ref}`
    + ` → ${pull.base?.ref}, opened by routine: ${routine ?? 'unknown (no marker)'}`, '', '## Body', '', pull.body ?? '', ''];
  for (const item of items) {
    const where = item.path ? ` on ${item.path}:${item.line}` : '';
    lines.push(`## ${item.kind} ${item.id} by ${item.by} at ${item.at}${where}${item.reply_to ? ` (reply to ${item.reply_to})` : ''}`,
      item.url ?? '', '', ...(item.hunk ? ['```diff', item.hunk, '```', ''] : []), item.body ?? '', '');
  }
  lines.push(`(${omitted} comment(s) or review(s) by people without write access not shown.)`);
  console.log(lines.join('\n'));
}

function parse(argv) {
  const [command, ...rest] = argv;
  const options = { command, assignees: [], write: false, draft: false, lock: true };
  const values = { '--repo': 'repo', '--head': 'head', '--base': 'base', '--title': 'title', '--file': 'file',
    '--number': 'number', '--routine': 'routine', '--payload': 'payload' };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (values[arg]) options[values[arg]] = rest[++i];
    else if (arg === '--assignee') options.assignees.push(rest[++i]);
    else if (arg === '--draft') options.draft = true;
    else if (arg === '--no-lock') options.lock = false;
    else if (arg === '--write') options.write = true;
    else throw new Refused(`unknown argument [${arg}]`);
  }
  const required = { whoami: [], pr: ['repo', 'routine', 'head', 'base', 'title', 'file'],
    comment: ['repo', 'number', 'file'], thread: ['payload'] };
  if (!required[command]) throw new Refused('the command is one of whoami, pr, comment, thread');
  const missing = required[command].filter(name => !options[name]);
  if (missing.length) throw new Refused(`${command} needs ${missing.map(name => `--${name}`).join(', ')}`);
  if (options.repo && !/^[\w.-]+\/[\w.-]+$/.test(options.repo)) throw new Refused('--repo is <owner>/<name>');
  return options;
}

async function main(argv) {
  let options;
  try {
    options = parse(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (options.command === 'whoami') {
    console.log((await github('/user')).login);
    return 0;
  }
  if (options.command === 'thread') {
    printThread(await readThread(JSON.parse(readFileSync(options.payload, 'utf8'))));
    return 0;
  }
  const body = readFileSync(options.file, 'utf8');
  if (options.command === 'comment') {
    const result = await commentOnPullRequest({ ...options, body });
    if (result.refused) {
      console.error(`not commented: ${result.refused}${result.url ? ` — ${result.url}` : ''}`);
      return 4;
    }
    console.log(result.url ?? 'not commented (rehearsal — pass --write to post)');
    return 0;
  }
  const result = await openPullRequest({ ...options, body });
  if (result.refused) {
    console.error(`not done: ${result.refused}${result.url ? ` — ${result.url}` : ''}`);
    return 4;
  }
  console.log(`${result.url ?? 'not opened (rehearsal — pass --write to open)'}\n${result.steps.map(s => `  - ${s}`).join('\n')}`);
  if (result.url && options.lock && !result.locked) {
    console.error(`PR #${result.number} is open but NOT locked (${result.url}): never lock, comment on or retry it`
      + ' with the session\'s own GitHub access (gh, curl, the GitHub MCP server); report it instead.');
    return 3;
  }
  return 0;
}

if (invokedDirectly(import.meta.url)) {
  let code;
  try {
    code = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    code = error instanceof Refused ? 4 : 1;
  }
  await exitAfterOutput(code);
}
