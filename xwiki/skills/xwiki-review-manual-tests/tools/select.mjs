#!/usr/bin/env node
/*
 * Selects the manual tests of one review batch and saves what the checkers need. Read-only everywhere.
 *
 *   node select.mjs --out <batch dir> --tests <ref or URL>...      the tests the user named
 *   node select.mjs --out <batch dir> --tests-file <file>          one ref or URL per line
 *   node select.mjs --out <batch dir> --backlog [N]                the next N unreviewed with runs on the last 3 majors,
 *                                                                  most runs first (N=50)
 *   node select.mjs --out <batch dir> --incremental [--since YYYY-MM-DD] [--limit N]
 *                                                                  tests changed since their review marker, then never-reviewed
 *                                                                  tests created since --since (default: the oldest marker)
 *
 * Writes <batch dir>/candidates.json (the tests to review, with steps, expected result, user/wiki type,
 * status object, runs, open and closed testneeded issues linking their exact URL), skipped.json (with
 * the reason), and testneeded.json (every testneeded issue, for the checkers). The run counts are cached
 * in the parent directory's runs-<majors>.json, so a later backlog batch does not count them again.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { REST, joinRef, linksTest, refOf, restPage, splitRef, viewUrl } from './lib/refs.mjs';
import { changesAfterMarker, collectPages, lastMajors, lastMarker, rankByRuns, runPageOwner, skipReason } from './lib/selection.mjs';
import { jiraSearch, pool, xwiki } from './lib/http.mjs';

const args = process.argv.slice(2);
const OPTIONS = ['--out', '--tests', '--tests-file', '--backlog', '--incremental', '--since', '--limit'];
const opt = name => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
};
const number = (name, fallback) => {
  const v = opt(name);
  if (v === undefined || v === true) return fallback;
  if (!/^\d+$/.test(v)) {
    console.error(`${name} takes a number, not '${v}'`);
    process.exit(2);
  }
  return Number(v);
};
const out = opt('--out');
if (!out || out === true) {
  console.error('usage: select.mjs --out <dir> (--tests <ref|url>... | --tests-file <f> | --backlog [N] | --incremental [--since D] [--limit N])');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const save = (name, data) => writeFileSync(join(out, name), JSON.stringify(data, null, 1));
const canonical = fullName => joinRef(splitRef(fullName));

async function solr(query) {
  const results = await collectPages(async (start, size) => {
    const r = await xwiki(`${REST}/query?type=solr&media=json&number=${size}&start=${start}&q=${encodeURIComponent(`wiki:test AND ${query}`)}`);
    if (r.status !== 200) throw new Error(`Solr ${r.status} for ${query}`);
    return r.json.searchResults;
  }, 500);
  // A translated page is one result per language: keep one.
  return [...new Map(results.map(x => [x.pageFullName, x])).values()];
}

async function objectProps(page, cls, version) {
  const base = version ? `${page}/history/${version}` : page;
  const list = await xwiki(`${base}/objects/${cls}`);
  const first = list.json?.objectSummaries?.[0];
  if (!first) return null;
  const o = await xwiki(`${base}/objects/${cls}/${first.number}`);
  return Object.fromEntries((o.json?.properties ?? []).map(p => [p.name, p.value ?? '']));
}

// Every testneeded issue, in every project (contrib trackers included), with its comments: an issue
// extended by a comment links the manual test there.
const issues = (await jiraSearch('labels = testneeded ORDER BY key', 'summary,status,resolution,description,comment,project'))
  .map(i => ({ key: i.key, project: i.fields.project.key, summary: i.fields.summary, status: i.fields.status.name,
    resolution: i.fields.resolution?.name ?? null, description: i.fields.description ?? '',
    comments: (i.fields.comment?.comments ?? []).map(c => c.body) }));
save('testneeded.json', issues);

const spaceTitles = new Map();
async function spaceTitle(ref) {
  const segments = splitRef(ref).slice(0, -1);
  const key = joinRef(segments);
  if (!spaceTitles.has(key)) {
    const r = await xwiki(`${restPage(joinRef([...segments, 'WebHome']))}?media=json`);
    spaceTitles.set(key, r.json?.title ?? '');
  }
  return spaceTitles.get(key);
}

/** The versions saved after the review's own write of the marker (lib/selection.mjs). */
async function changesSince(ref, marker) {
  const page = restPage(ref);
  const line = `Coverage reviewed on ${marker.date} against xwiki-platform master ${marker.sha}.`;
  const h = await xwiki(`${page}/history?media=json`);
  const history = [...(h.json?.historySummaries ?? [])].sort((a, b) => b.modified - a.modified);
  return (await changesAfterMarker(history, async v => String((await objectProps(page, 'QA.AutomatedTestStatusClass', v))?.notes ?? '').includes(line)))
    .map(v => ({ version: v.version, modified: new Date(v.modified).toISOString(), modifier: v.modifier }));
}

/** Everything the checkers and the skip rules need about one test. */
async function describe(ref, extra = {}) {
  const page = restPage(ref);
  const p = await xwiki(`${page}?media=json`);
  const t = { ref, url: viewUrl(ref), ...extra };
  if (p.status !== 200) return { ...t, missing: p.status };
  const test = (await objectProps(page, 'QA.TestClass')) ?? {};
  const status = await objectProps(page, 'QA.AutomatedTestStatusClass');
  Object.assign(t, { title: p.json.title, steps: p.json.content, expectedResult: test.expectedResult ?? '',
    userType: test.userType ?? '', wikiType: test.wikiType ?? '', deprecated: test.deprecated ?? '',
    spaceTitle: await spaceTitle(ref), status });
  const hits = issues.filter(i => linksTest(`${i.description}\n${i.comments.join('\n')}`, ref));
  t.openIssues = hits.filter(i => !i.resolution).map(i => i.key);
  t.closedIssues = hits.filter(i => i.resolution).map(i => `${i.key} (${i.resolution})`);
  return t;
}

let mode;
const picked = [];
const skipped = [];
const take = (t, extra = {}) => {
  const why = skipReason(t, mode);
  if (why) skipped.push({ ref: t.ref, ...extra, skip: why });
  else picked.push(t);
};

if (opt('--tests') || opt('--tests-file')) {
  mode = 'list';
  let inputs;
  if (opt('--tests-file')) {
    inputs = readFileSync(opt('--tests-file'), 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  } else {
    const from = args.indexOf('--tests') + 1;
    const end = args.findIndex((a, i) => i >= from && OPTIONS.includes(a));
    inputs = args.slice(from, end === -1 ? undefined : end);
  }
  for (const input of inputs) {
    const ref = refOf(input);
    if (!ref) skipped.push({ input, skip: 'not a test.xwiki.org test page' });
    else take(await describe(canonical(ref)));
  }
} else if (opt('--backlog')) {
  mode = 'backlog';
  const n = number('--backlog', 50);
  const tests = (await solr('object:QA.TestClass')).map(r => r.pageFullName);
  const runPages = (await solr('space:TestReportingExecutions AND object:QA.ExecutionClass')).map(r => r.pageName);
  const byPlain = new Map(tests.map(r => [splitRef(r).join('.'), canonical(r)]));
  const owners = runPages.map(name => ({ name, owner: runPageOwner(name, byPlain) })).filter(x => x.owner);
  const majors = lastMajors(new Set(owners.map(x => x.owner.major)));
  const cacheFile = join(dirname(resolve(out)), `runs-${majors.join('-')}.json`);
  const counts = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
  const todo = owners.filter(x => majors.includes(x.owner.major) && !(x.name in counts));
  const unread = [];
  let done = 0;
  await pool(todo, 8, async x => {
    const r = await xwiki(`${REST}/spaces/TestReportingExecutions/pages/${encodeURIComponent(x.name)}/objects/QA.ExecutionClass`);
    if (r.status === 200) counts[x.name] = r.json.objectSummaries?.length ?? 0;
    else unread.push(`${x.name} (${r.status})`);
    if (++done % 200 === 0) writeFileSync(cacheFile, JSON.stringify(counts));
  });
  writeFileSync(cacheFile, JSON.stringify(counts));
  if (unread.length) console.log(`run pages not read (their runs are missing from the ranking; run again to retry): ${unread.join(', ')}`);
  const ranking = rankByRuns(Object.entries(counts).map(([name, runs]) => ({ name, runs })), tests, majors);
  const reviewed = new Set((await solr('property.QA.AutomatedTestStatusClass.notes:"Coverage reviewed on"')).map(r => canonical(r.pageFullName)));
  // A test with no run on the last majors is one the QA team no longer executes: automating it would add build time
  // for a check nobody misses, so the backlog leaves it out (name it with --tests to review it anyway).
  console.log(`${tests.length} tests; majors ${majors.join(', ')}: ${ranking.length} with runs, ${tests.length - ranking.length} without (left out); ${reviewed.size} already reviewed`);
  for (const [i, x] of ranking.entries()) {
    if (picked.length >= n) break;
    const extra = { rank: i + 1, runs: x.runs, perMajor: x.perMajor };
    if (reviewed.has(x.ref)) skipped.push({ ref: x.ref, rank: i + 1, skip: 'reviewed' });
    else take(await describe(x.ref, extra), { rank: i + 1 });
  }
} else if (opt('--incremental')) {
  mode = 'incremental';
  const limit = number('--limit', 50);
  const marked = await solr('property.QA.AutomatedTestStatusClass.notes:"Coverage reviewed on"');
  const changed = new Map();
  let oldest = null;
  let unchanged = 0;
  await pool(marked, 8, async r => {
    const ref = canonical(r.pageFullName);
    const marker = lastMarker((await objectProps(restPage(ref), 'QA.AutomatedTestStatusClass'))?.notes);
    if (!marker) return;
    if (!oldest || marker.date < oldest) oldest = marker.date;
    // Modified on or after the marker's day: the history decides whether anything followed the review's write.
    const changes = r.modified >= Date.parse(`${marker.date}T00:00:00Z`) ? await changesSince(ref, marker) : [];
    if (changes.length) changed.set(ref, changes);
    else unchanged++;
  });
  const since = opt('--since') && opt('--since') !== true ? opt('--since') : oldest;
  const fresh = since ? (await solr(`object:QA.TestClass AND creationdate:[${since}T00:00:00Z TO *]`)).map(r => canonical(r.pageFullName)) : [];
  console.log(`${marked.length} reviewed tests, ${changed.size} changed since their review (${unchanged} unchanged); ${fresh.length} tests created since ${since ?? '(no marker yet: pass --since)'}`);
  for (const ref of [...changed.keys(), ...fresh.filter(r => !changed.has(r))]) {
    if (picked.length >= limit) break;
    take(await describe(ref, changed.has(ref) ? { changedSince: changed.get(ref) } : {}));
  }
} else {
  console.error('one of --tests, --tests-file, --backlog, --incremental is required');
  process.exit(2);
}

save('candidates.json', picked);
save('skipped.json', skipped);
const reasons = {};
for (const s of skipped) reasons[s.skip.replace(/ .*/, '')] = (reasons[s.skip.replace(/ .*/, '')] ?? 0) + 1;
console.log(`${mode}: ${picked.length} to review, skipped ${JSON.stringify(reasons)}; prior records among them: ` +
  `${picked.filter(t => t.status).length} with a status object, ${picked.filter(t => t.openIssues?.length).length} with an open issue`);
