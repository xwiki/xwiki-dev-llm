/*
 * HTTP access to test.xwiki.org and jira.xwiki.org. Secrets are read here and never printed: error
 * messages carry the status and the response body, never a request header.
 *
 * - Every *.xwiki.org host is behind Cloudflare, which lets only a curl User-Agent through
 *   (kb/servers/index.md).
 * - test.xwiki.org: reads are anonymous; writes use HTTP Basic from ~/.xwiki-credentials, parsed (never
 *   sourced, never printed), and the CSRF token every response carries in `XWiki-Form-Token`.
 * - JIRA: the `JIRA_API_TOKEN` bearer token; reads work without it.
 */

import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const UA = 'curl/8.7.1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let basic;
let formToken;

/** The Basic header from ~/.xwiki-credentials, or null when the file is missing. */
export function xwikiAuth() {
  if (basic !== undefined) return basic;
  const file = join(homedir(), '.xwiki-credentials');
  if (!existsSync(file)) return (basic = null);
  const kv = Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l.includes('='))
    .map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
  if (!kv.XWIKI_USER || !kv.XWIKI_PASSWORD) throw new Error('~/.xwiki-credentials lacks XWIKI_USER or XWIKI_PASSWORD');
  basic = { user: kv.XWIKI_USER, header: `Basic ${Buffer.from(`${kv.XWIKI_USER}:${kv.XWIKI_PASSWORD}`).toString('base64')}` };
  return basic;
}

/**
 * Runs a read: retried on a network error, a 429 or a 5xx. A write is never retried here: a lost
 * response may hide a done write, so the caller re-checks the live state before trying again.
 */
async function reading(fn) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fn();
    } catch (e) {
      if (attempt >= 3) throw e;
    }
    if (res && (attempt >= 3 || !(res.status === 429 || res.status >= 500))) return res;
    await sleep(1000 * (attempt + 1));
  }
}

/**
 * A request to test.xwiki.org: {status, json, text}. GET is anonymous unless `auth`; a write always
 * authenticates and sends the form token, fetching one first if needed and retrying once when rejected.
 */
export async function xwiki(url, { method = 'GET', body, contentType = 'application/json', auth = method !== 'GET' } = {}) {
  const send = async () => {
    const headers = { 'User-Agent': UA, Accept: 'application/json' };
    if (auth) {
      const a = xwikiAuth();
      if (!a) throw new Error('test.xwiki.org write needs ~/.xwiki-credentials (see docs/setup.md)');
      headers.Authorization = a.header;
    }
    if (method !== 'GET') {
      if (!formToken) await xwiki(url.replace(/\/rest\/.*/, '/rest/'), { auth: true });
      headers['XWiki-Form-Token'] = formToken;
      headers['Content-Type'] = contentType;
    }
    const r = await fetch(url, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const token = r.headers.get('xwiki-form-token');
    if (token) formToken = token;
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, json, text };
  };
  if (method === 'GET') return reading(send);
  // A rejected form token wrote nothing, so that one retry is safe.
  let res = await send();
  if (res.status === 403 && /form token/i.test(res.text)) {
    formToken = undefined;
    res = await send();
  }
  return res;
}

const JIRA = 'https://jira.xwiki.org';

function jiraHeaders(accept = 'application/json') {
  const h = { 'User-Agent': UA, Accept: accept, 'Content-Type': 'application/json' };
  if (process.env.JIRA_API_TOKEN) h.Authorization = `Bearer ${process.env.JIRA_API_TOKEN}`;
  return h;
}

/** A JIRA REST call under /rest/api/2: {status, json}. Writes need JIRA_API_TOKEN. */
export async function jira(method, path, body) {
  if (method !== 'GET' && !process.env.JIRA_API_TOKEN) throw new Error('JIRA writes need JIRA_API_TOKEN (see docs/setup.md)');
  const call = async () => {
    const r = await fetch(`${JIRA}/rest/api/2${path}`, { method, headers: jiraHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* empty or not JSON */ }
    return { status: r.status, json, text };
  };
  return method === 'GET' ? reading(call) : call();
}

/** Every issue of a JQL search, paged (a single request silently truncates). */
export async function jiraSearch(jql, fields) {
  const issues = [];
  for (let startAt = 0; ; startAt += 100) {
    const r = await jira('GET', `/search?jql=${encodeURIComponent(jql)}&startAt=${startAt}&maxResults=100&fields=${fields}`);
    if (r.status !== 200) throw new Error(`JIRA search ${r.status}: ${r.text.slice(0, 300)}`);
    issues.push(...r.json.issues);
    if (startAt + 100 >= r.json.total) return issues;
  }
}

/** JIRA's HTML rendering of wiki markup; writes nothing, so it is retried like a read. */
export async function render(markup) {
  const r = await reading(async () => {
    const res = await fetch(`${JIRA}/rest/api/1.0/render`, { method: 'POST', headers: jiraHeaders('text/html, */*'),
      body: JSON.stringify({ rendererType: 'atlassian-wiki-renderer', unrenderedMarkup: markup }) });
    return { status: res.status, text: await res.text() };
  });
  if (r.status !== 200) throw new Error(`JIRA render ${r.status}`);
  return r.text;
}

/** Runs fn over items with `width` requests in flight. */
export async function pool(items, width, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }));
}
