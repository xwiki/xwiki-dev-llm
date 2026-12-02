/*
 * Which manual tests a review takes, and the run ranking of the backlog.
 *
 * Facts used here are in kb/testing/manual-tests.md: the runs of a test for one major live on
 * `TestReportingExecutions.<test full name><major>` (a `<test>2016` page holds 7.4 runs, ignored), a test
 * is deprecated by its flag or by "Deprecated" in its or its space's title, and a review appends the
 * marker line to the status object's notes.
 */

import { joinRef, plainRef, splitRef } from './refs.mjs';

export const MARKER_RE = /Coverage reviewed on (\d{4}-\d{2}-\d{2}) against xwiki-platform master ([0-9a-f]{7,40})\./g;

/** The marker line a review writes, with the SHA shortened to 11 characters. */
export function markerLine(date, sha) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[0-9a-f]{11,40}$/.test(sha)) {
    throw new Error(`markerLine: bad date '${date}' or sha '${sha}'`);
  }
  return `Coverage reviewed on ${date} against xwiki-platform master ${sha.slice(0, 11)}.`;
}

/** The latest marker in a status object's notes, or null. */
export function lastMarker(notes) {
  let last = null;
  for (const m of String(notes ?? '').matchAll(MARKER_RE)) {
    if (!last || m[1] >= last.date) last = { date: m[1], sha: m[2] };
  }
  return last;
}

const DEPRECATED = /\bdeprecated\b/i;

/** The `deprecated` StaticList holds "yes"/"no"; older pages may hold "1". */
export const isDeprecated = ({ deprecated, title, spaceTitle } = {}) =>
  ['yes', '1', 'true'].includes(String(deprecated ?? '').toLowerCase()) || DEPRECATED.test(title ?? '') ||
  DEPRECATED.test(spaceTitle ?? '');

/**
 * The page versions saved after the review's own write. history: newest first; hasMarker(version):
 * whether that version's status object holds the marker. The oldest version holding it is the
 * review's write; every newer one is a change by someone (a status edit included), whatever the
 * account and the day.
 */
export async function changesAfterMarker(history, hasMarker) {
  let firstWithMarker = -1;
  for (let i = 0; i < history.length; i++) {
    if (!(await hasMarker(history[i].version))) break;
    firstWithMarker = i;
  }
  return firstWithMarker === -1 ? [] : history.slice(0, firstWithMarker);
}

/**
 * Every result of a paged search. A page can come back short (the wiki drops results the caller may
 * not see), so only an empty page ends it.
 */
export async function collectPages(fetchPage, size) {
  const all = [];
  for (let start = 0; ; start += size) {
    const page = await fetchPage(start, size);
    if (!page.length) return all;
    all.push(...page);
  }
}

/**
 * Why a test is left out of a review, or null to review it.
 * mode: 'list' (the user named it: only a missing or deprecated page is skipped, the rest is shown as its
 * prior state), 'backlog', 'incremental'.
 */
export function skipReason(t, mode) {
  if (t.missing) return `page gone (${t.missing})`;
  if (isDeprecated(t)) return 'deprecated';
  if (mode === 'list') return null;
  const marker = lastMarker(t.status?.notes);
  if (mode === 'incremental') {
    if (marker) return t.changedSince?.length ? null : `reviewed ${marker.date}, unchanged`;
  } else if (marker) {
    return `reviewed ${marker.date}`;
  }
  // A recorded decision with no marker predates these reviews: it is trusted unless the user names the test.
  if (['Automated', 'Not Automatable'].includes(t.status?.status)) return `status ${t.status.status}`;
  if (t.openIssues?.length) return `open issue ${t.openIssues.join(',')}`;
  return null;
}

/**
 * The test and major of each TestReportingExecutions page, from its page name (unescaped) and the set of
 * test refs. The suffix is tried as two digits, then one, then four (`2016`, kept so it is not read as
 * `16`), and the base must be a test.
 */
export function runPageOwner(pageName, testsByPlainRef) {
  for (const k of [2, 1, 4]) {
    const suffix = pageName.slice(-k);
    if (!/^\d+$/.test(suffix)) continue;
    const owner = testsByPlainRef.get(pageName.slice(0, -k));
    if (owner) return { ref: owner, major: Number(suffix) };
  }
  return null;
}

/** The last `count` majors seen in run pages (2016 excluded). */
export function lastMajors(majors, count = 3) {
  const recent = [...majors].filter(m => m < 100);
  if (!recent.length) throw new Error('no run page with a major version suffix: is the TestReportingExecutions search empty?');
  const max = Math.max(...recent);
  return Array.from({ length: count }, (_, i) => max - count + 1 + i);
}

/**
 * The tests ranked by their runs on the given majors: [{ref, runs, perMajor}], most runs first, ties by ref.
 * runPages: [{name (unescaped page name), runs}]; testRefs: the refs of all test pages.
 */
export function rankByRuns(runPages, testRefs, majors) {
  const byPlain = new Map(testRefs.map(r => [plainRef(r), joinRef(splitRef(r))]));
  const keep = new Set(majors);
  const totals = new Map();
  for (const p of runPages) {
    const owner = runPageOwner(p.name, byPlain);
    if (!owner || !keep.has(owner.major)) continue;
    const t = totals.get(owner.ref) ?? { ref: owner.ref, runs: 0, perMajor: {} };
    t.runs += p.runs;
    t.perMajor[owner.major] = (t.perMajor[owner.major] ?? 0) + p.runs;
    totals.set(owner.ref, t);
  }
  return [...totals.values()].filter(t => t.runs > 0)
    .sort((a, b) => b.runs - a.runs || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}
