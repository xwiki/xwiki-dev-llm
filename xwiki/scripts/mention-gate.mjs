#!/usr/bin/env node
/*
 * The gate between a pull request's conversation and the routine that answers a mention of the bot.
 * Run by the routine-mention workflow (.github/workflows/routine-mention.yml) on every comment and
 * review of a repository that calls it, with that repository's Actions token.
 *
 * It starts the routine only when all of these hold: the pull request is the bot's, the comment or
 * review mentions the bot by its handle, its author is a person (not an app) other than the bot, and
 * that person holds write access to the repository. Anything else starts nothing: in a public
 * repository anyone may comment, and the routine can push.
 *
 * The routine is not given the comment's text. It is given where the conversation is, and the ids of
 * the comments and reviews written by people with write access, which this script can tell and the
 * routine cannot (the bot's own role may be too low to read permissions), plus the bot's own plain
 * comments. Never the bot's reviews: the PR review routine posts those as the bot after reading every
 * comment, anyone's. The routine reads these items, and only them, with `bot-github.mjs thread`.
 *
 * A mention counts outside quoted lines and code only, so that a committer quoting someone else's
 * words does not start it by accident. One review starts one run: a review is submitted once, with
 * its inline comments, so the review event is the trigger, whether the mention is in its body or in
 * one of its inline comments, and a lone inline comment's own event is ignored.
 *
 * Environment: GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_TOKEN (set by Actions),
 * ROUTINE_ID (trig_…), ROUTINE_TOKEN (the routine's API token, a secret) and, optionally, BOT.
 * Exit codes: 0 started or not wanted (the log says which), 1 the routine could not be started.
 */

import { readFileSync } from 'node:fs';
import { invokedDirectly } from './invoked-directly.mjs';

export const DEFAULT_BOT = 'xwikiorg-llm-bot';
const WRITE = new Set(['admin', 'maintain', 'write']);

/**
 * Whether a text mentions the handle as a whole word, as GitHub links it (case does not matter),
 * outside quoted lines, fenced code and inline code.
 */
export function mentions(text, bot) {
  const own = (text ?? '').replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1.*$/gm, '')
    .split('\n').filter(line => !/^\s*>/.test(line)).join('\n')
    .replace(/`[^`\n]*`/g, '');
  const escaped = bot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w-])@${escaped}(?![\\w-])`, 'i').test(own);
}

/**
 * What the event is, and whether it may start the routine before any permission is checked.
 *
 * @returns {{skip: string} | {repo: string, number: number, trigger: object}}
 */
export function triage(eventName, event, repo, bot) {
  let pull;
  let trigger;
  if (eventName === 'issue_comment') {
    if (!event.issue?.pull_request) return { skip: 'a comment on an issue, not on a pull request' };
    pull = event.issue;
    trigger = { kind: 'issue_comment', item: event.comment };
  } else if (eventName === 'pull_request_review') {
    pull = event.pull_request;
    trigger = { kind: 'review', item: event.review };
  } else {
    return { skip: `a ${eventName} event` };
  }
  const { item } = trigger;
  const by = item?.user?.login;
  if (!['created', 'submitted'].includes(event.action)) return { skip: `an ${event.action} event, not a new one` };
  if (pull?.user?.login?.toLowerCase() !== bot.toLowerCase()) {
    return { skip: `#${pull?.number} was opened by ${pull?.user?.login}, not by ${bot}` };
  }
  if (item?.user?.type !== 'User') return { skip: `${by} is a ${item?.user?.type}, not a person` };
  if (by?.toLowerCase() === bot.toLowerCase()) return { skip: `${bot}'s own words` };
  return { repo, number: pull.number, body: item.body,
    trigger: { kind: trigger.kind, id: item.id, by, url: item.html_url } };
}

/** A GitHub REST client on the Actions token. */
function client(token, fetchImpl = fetch) {
  const get = async path => {
    const res = await fetchImpl(`https://api.github.com${path}`, { headers: {
      Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'xwiki-mention-gate' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
  const all = async path => {
    const items = [];
    for (let page = 1; ; page++) {
      const batch = await get(`${path}?per_page=100&page=${page}`) ?? [];
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  };
  return { get, all };
}

/**
 * Checks the commenter, then lists the conversation's trusted items, or says why not to start.
 *
 * @returns {Promise<{skip: string} | {payload: object}>}
 */
export async function gate({ eventName, event, repo, token, bot = DEFAULT_BOT, fetchImpl }) {
  const triaged = triage(eventName, event, repo, bot);
  if (triaged.skip) return triaged;
  const { get, all } = client(token, fetchImpl);
  const permissions = new Map();
  const permission = async login => {
    if (!permissions.has(login)) {
      permissions.set(login, (await get(`/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`))
        ?.permission ?? 'none');
    }
    return permissions.get(login);
  };
  const { trigger, number } = triaged;
  // A review's mention may be in one of its inline comments, written by the same person.
  const mentioned = mentions(triaged.body, bot) || (trigger.kind === 'review'
    && (await all(`/repos/${repo}/pulls/${number}/reviews/${trigger.id}/comments`)).some(c => mentions(c.body, bot)));
  if (!mentioned) return { skip: `${trigger.by} did not mention @${bot}` };
  const held = await permission(trigger.by);
  if (!WRITE.has(held)) return { skip: `${trigger.by} holds ${held} on ${repo}, not write` };

  const trustedBy = async (user, kind) => (user?.login?.toLowerCase() === bot.toLowerCase()
    ? kind === 'issue_comment'
    : user?.type === 'User' && WRITE.has(await permission(user.login)));
  const trusted = { issue_comment: [], review: [], review_comment: [] };
  const lists = { issue_comment: `/repos/${repo}/issues/${number}/comments`,
    review: `/repos/${repo}/pulls/${number}/reviews`, review_comment: `/repos/${repo}/pulls/${number}/comments` };
  for (const [kind, path] of Object.entries(lists)) {
    for (const item of await all(path)) {
      if (await trustedBy(item.user, kind)) trusted[kind].push(item.id);
    }
  }
  // The event may come before the item is listed: the trigger is trusted by the check above.
  if (!trusted[trigger.kind].includes(trigger.id)) trusted[trigger.kind].push(trigger.id);
  return { payload: { repository: repo, pull_request: number, trigger: { ...trigger, permission: held }, trusted } };
}

/** Starts the routine with the payload as its text; returns the session URL. */
export async function fire({ routineId, routineToken, payload, fetchImpl = fetch }) {
  if (!/^trig_\w+$/.test(routineId ?? '')) throw new Error('ROUTINE_ID is not a routine id (trig_…)');
  if (!routineToken) throw new Error('ROUTINE_TOKEN is not set');
  const res = await fetchImpl(`https://api.anthropic.com/v1/claude_code/routines/${routineId}/fire`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${routineToken}`, 'anthropic-version': '2023-06-01',
      'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: JSON.stringify(payload, null, 2) })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`routine fire: HTTP ${res.status} ${body?.error?.message ?? ''}`.trim());
  return body.claude_code_session_url;
}

if (invokedDirectly(import.meta.url)) {
  const env = process.env;
  try {
    const result = await gate({ eventName: env.GITHUB_EVENT_NAME, event: JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')),
      repo: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, bot: env.BOT || DEFAULT_BOT });
    if (result.skip) {
      console.log(`Not started: ${result.skip}.`);
    } else {
      const { trigger, pull_request: number, trusted } = result.payload;
      const url = await fire({ routineId: env.ROUTINE_ID, routineToken: env.ROUTINE_TOKEN, payload: result.payload });
      const count = Object.values(trusted).reduce((sum, ids) => sum + ids.length, 0);
      console.log(`Started for ${trigger.by} (${trigger.permission}) on #${number}, ${count} trusted item(s): ${url}`);
    }
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
