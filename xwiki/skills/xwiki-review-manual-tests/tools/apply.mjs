#!/usr/bin/env node
/*
 * Applies an approved review plan: the JIRA writes first (new issues give the keys the status objects
 * link), then the test.xwiki.org status objects.
 *
 *   node apply.mjs <plan.json> --approved <hash printed by preview.mjs>            dry run: says what it would do
 *   node apply.mjs <plan.json> --approved <hash printed by preview.mjs> --write    writes
 *
 * Refuses a plan whose bytes are not the ones previewed with no problem left (PREVIEW.json, written by
 * preview.mjs). Resumable and idempotent: apply.log.json, next to the plan, records each item done
 * with its digest, and every write first checks the live state (an open testneeded issue already
 * linking the test, the same comment already posted, the issue already resolved, the rewrite's
 * original no longer live, the status object already as planned), so running it again after a failure
 * redoes nothing. A write is never retried blindly: a lost response is settled by that live check on
 * the next run. Each JIRA text is read back rendered and checked.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { itemDigest, jiraUrls, planHash, planMarker, restValue, statusProps, validatePlan } from './lib/plan.mjs';
import { renderProblems } from './lib/jira-markup.mjs';
import { jira, jiraSearch, xwiki } from './lib/http.mjs';
import { linksTest, restPage } from './lib/refs.mjs';

const [file] = process.argv.slice(2);
const at = process.argv.indexOf('--approved');
const approved = at > 0 ? process.argv[at + 1] : null;
const write = process.argv.includes('--write');
if (!file || !approved) {
  console.error('usage: apply.mjs <plan.json> --approved <hash> [--write]');
  process.exit(2);
}
const dir = dirname(file);
const bytes = readFileSync(file, 'utf8');
const previewFile = join(dir, 'PREVIEW.json');
const preview = existsSync(previewFile) ? JSON.parse(readFileSync(previewFile, 'utf8')) : null;
if (planHash(bytes) !== approved || preview?.hash !== approved || preview.problems !== 0) {
  console.error(`plan hash ${planHash(bytes)}, approved ${approved}, last preview ${preview?.hash ?? 'none'} with ${preview?.problems ?? '?'} problems: ` +
    'apply only the plan previewed with no problem and approved; preview it again');
  process.exit(1);
}
const plan = JSON.parse(bytes);
const errors = validatePlan(plan);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
const marker = planMarker(plan);
const logFile = join(dir, 'apply.log.json');
const log = existsSync(logFile) ? JSON.parse(readFileSync(logFile, 'utf8')) : { jira: {}, status: {} };
const record = (kind, id, item, entry) => {
  log[kind][id] = { ...entry, digest: itemDigest(item) };
  if (write) writeFileSync(logFile, JSON.stringify(log, null, 1));
  console.log(`${entry.ok ? 'ok  ' : 'FAIL'} ${kind} ${id}: ${entry.did ?? entry.err}`);
};
const done = (kind, id, item) => log[kind][id]?.ok && log[kind][id].digest === itemDigest(item);
const fail = (r, what) => ({ ok: false, err: `${what}: HTTP ${r.status} ${String(r.text).slice(0, 300)}` });

const openByProject = new Map();
async function openIssueLinking(project, refs) {
  if (!openByProject.has(project)) {
    openByProject.set(project, await jiraSearch(`project = "${project}" AND labels = testneeded AND resolution = EMPTY`, 'summary,description,comment'));
  }
  return openByProject.get(project).find(i => refs.some(r =>
    linksTest(`${i.fields.description ?? ''}\n${(i.fields.comment?.comments ?? []).map(c => c.body).join('\n')}`, r)));
}

/** The problems of a written text, read back rendered. */
async function renderedProblems(key, text, commentId) {
  const r = commentId
    ? await jira('GET', `/issue/${key}/comment/${commentId}?expand=renderedBody`)
    : await jira('GET', `/issue/${key}?fields=description&expand=renderedFields`);
  const html = commentId ? r.json?.renderedBody : r.json?.renderedFields?.description;
  return html === undefined ? [`could not read ${key} back rendered`] : renderProblems(text, html);
}
const checked = async (entry, key, text, commentId) => {
  const problems = await renderedProblems(key, text, commentId);
  return problems.length ? { ...entry, ok: false, err: `${entry.did}, but it renders badly: ${problems.join('; ')} (fix it by hand)` } : entry;
};

let me;
async function applyJira(x) {
  if (x.action === 'create') {
    const dup = await openIssueLinking(x.project, x.refs);
    // The same summary is this plan's own issue, created by a run whose response or log write was lost.
    if (dup?.fields.summary === x.summary) return { ok: true, key: dup.key, did: `already created as ${dup.key}` };
    if (dup) return { ok: false, err: `${dup.key} is an open testneeded issue already linking this test: extend it instead` };
    if (!write) return { ok: true, did: `would create ${x.project} "${x.summary}"` };
    const fields = { project: { key: x.project }, issuetype: { name: 'Task' }, summary: x.summary, description: x.description,
      labels: ['testneeded'], versions: [{ name: x.affects }] };
    if (x.components?.length) fields.components = x.components.map(name => ({ name }));
    const r = await jira('POST', '/issue', { fields });
    if (r.status !== 201) return fail(r, 'create');
    return checked({ ok: true, key: r.json.key, did: `created ${r.json.key}` }, r.json.key, x.description);
  }
  const live = await jira('GET', `/issue/${x.key}?fields=summary,description,resolution,comment`);
  if (live.status !== 200) return fail(live, `read ${x.key}`);
  const f = live.json.fields;
  if (x.action === 'rewrite') {
    if (f.summary === x.summary && (f.description ?? '') === x.description) return { ok: true, did: 'already rewritten' };
    if (f.summary !== x.original.summary || (f.description ?? '') !== x.original.description) {
      return { ok: false, err: `${x.key} changed since the preview: redraft and preview again` };
    }
    if (!write) return { ok: true, did: `would rewrite ${x.key}` };
    const r = await jira('PUT', `/issue/${x.key}`, { fields: { summary: x.summary, description: x.description } });
    return r.status === 204 ? checked({ ok: true, did: `rewrote ${x.key}` }, x.key, x.description) : fail(r, 'rewrite');
  }
  if (x.action === 'comment') {
    if ((f.comment?.comments ?? []).some(c => c.body === x.body)) return { ok: true, did: 'comment already posted' };
    if (!write) return { ok: true, did: `would comment on ${x.key}` };
    const r = await jira('POST', `/issue/${x.key}/comment`, { body: x.body });
    return r.status === 201 ? checked({ ok: true, did: `commented on ${x.key}` }, x.key, x.body, r.json.id) : fail(r, 'comment');
  }
  if (f.resolution) return { ok: true, did: `already resolved (${f.resolution.name})` };
  const t = await jira('GET', `/issue/${x.key}/transitions`);
  const close = t.json?.transitions?.find(tr => /^close/i.test(tr.name));
  if (!close) return { ok: false, err: `no close transition on ${x.key}` };
  if (!write) return { ok: true, did: `would close ${x.key} as ${x.resolution}` };
  // kb/servers/jira.md, closing an issue: assign it to yourself, and fill the documentation fields the project has (N/A here).
  me ??= (await jira('GET', '/myself')).json?.name;
  const meta = (await jira('GET', `/issue/${x.key}/editmeta`)).json?.fields ?? {};
  const fields = { assignee: { name: me } };
  for (const doc of ['customfield_10270', 'customfield_10273']) if (meta[doc]) fields[doc] = 'N/A';
  const pre = await jira('PUT', `/issue/${x.key}`, { fields });
  if (pre.status !== 204) return fail(pre, 'assign and fill the documentation fields');
  const r = await jira('POST', `/issue/${x.key}/transitions`, { transition: { id: close.id },
    fields: { resolution: { name: x.resolution } }, update: { comment: [{ add: { body: x.body } }] } });
  if (r.status !== 204) return fail(r, 'close');
  const comments = (await jira('GET', `/issue/${x.key}/comment`)).json?.comments ?? [];
  const posted = comments.find(c => c.body === x.body);
  const entry = { ok: true, did: `closed ${x.key} as ${x.resolution}` };
  return posted ? checked(entry, x.key, x.body, posted.id) : { ...entry, ok: false, err: `${entry.did}, but its comment is not there` };
}

const CLS = 'QA.AutomatedTestStatusClass';
const SAME = ['status', 'jira', 'tests', 'notes'];
async function readStatus(page) {
  const list = await xwiki(`${page}/objects/${CLS}`, { auth: write });
  if (list.status !== 200) return { error: fail(list, 'read status objects') };
  const first = list.json.objectSummaries?.[0];
  const cur = first ? Object.fromEntries(((await xwiki(`${page}/objects/${CLS}/${first.number}`, { auth: write })).json?.properties ?? [])
    .map(p => [p.name, p.value ?? ''])) : {};
  return { first, cur };
}

async function applyStatus(s, keys) {
  const page = restPage(s.ref);
  const { error, first, cur } = await readStatus(page);
  if (error) return error;
  const props = statusProps(cur, s, jiraUrls(s, keys), marker);
  if (SAME.every(p => (cur[p] ?? '') === props[p]) && !s.deprecate) return { ok: true, did: 'status object already as planned' };
  if (!write) return { ok: true, did: `would set ${props.status || 'notes'}${s.deprecate ? ' and deprecated=yes' : ''}` };
  if (s.deprecate) {
    const tc = (await xwiki(`${page}/objects/QA.TestClass`)).json?.objectSummaries?.[0];
    if (!tc) return { ok: false, err: 'no QA.TestClass object to deprecate' };
    const d = await xwiki(`${page}/objects/QA.TestClass/${tc.number}/properties/deprecated`, { method: 'PUT', body: 'yes', contentType: 'text/plain' });
    if (d.status >= 300) return fail(d, 'set deprecated');
  }
  const body = { className: CLS, properties: Object.entries(props).map(([name, value]) => ({ name, value: restValue(name, value) })) };
  const w = first
    ? await xwiki(`${page}/objects/${CLS}/${first.number}`, { method: 'PUT', body })
    : await xwiki(`${page}/objects`, { method: 'POST', body });
  if (w.status >= 300) return fail(w, first ? 'update status object' : 'create status object');
  const back = await readStatus(page);
  const wrong = SAME.filter(p => (back.cur?.[p] ?? '') !== props[p]);
  return wrong.length ? { ok: false, err: `read back differs on ${wrong.join(', ')}` } : { ok: true, did: `${first ? 'updated' : 'created'} status ${props.status}` };
}

for (const x of plan.jira ?? []) {
  if (done('jira', x.id, x)) continue;
  record('jira', x.id, x, await applyJira(x));
}
const keys = Object.fromEntries((plan.jira ?? []).filter(x => done('jira', x.id, x) && log.jira[x.id].key).map(x => [x.id, log.jira[x.id].key]));
for (const s of plan.status ?? []) {
  if (done('status', s.ref, s)) continue;
  const pending = (s.jira ?? []).filter(j => j.startsWith('@') && !keys[j.slice(1)]);
  if (pending.length) {
    if (write) record('status', s.ref, s, { ok: false, err: `waits for ${pending.join(', ')}` });
    else console.log(`ok   status ${s.ref}: would link the new ${pending.join(', ')}`);
    continue;
  }
  record('status', s.ref, s, await applyStatus(s, keys));
}
const current = [...(plan.jira ?? []).map(x => log.jira[x.id]), ...(plan.status ?? []).map(s => log.status[s.ref])].filter(Boolean);
const failed = current.filter(e => !e.ok).length;
console.log(write ? `${failed} failed; log ${logFile}` : 'dry run: nothing written');
process.exit(failed ? 1 : 0);
