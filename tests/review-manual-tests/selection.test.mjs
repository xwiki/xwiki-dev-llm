// Which manual tests a review takes, and in which order the backlog comes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesAfterMarker, collectPages, isDeprecated, lastMajors, lastMarker, markerLine, rankByRuns, runPageOwner, skipReason } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/selection.mjs';

const SHA = '7c8ae46f525c6f634f3303f4b1b8711e6751a552';

test('the marker is the documented line, with an 11-character SHA', () => {
  assert.equal(markerLine('2026-12-02', SHA), 'Coverage reviewed on 2026-12-02 against xwiki-platform master 7c8ae46f525.');
  assert.throws(() => markerLine('2/12/2026', SHA));
});

test('the latest marker wins when a test was reviewed twice', () => {
  const notes = `Coverage reviewed on 2026-12-02 against xwiki-platform master 7c8ae46f525.\nother\n${markerLine('2027-03-01', 'a'.repeat(40))}`;
  assert.deepEqual(lastMarker(notes), { date: '2027-03-01', sha: 'aaaaaaaaaaa' });
  assert.equal(lastMarker(''), null);
});

test('deprecated by the flag or by a title, its own or its space\'s', () => {
  assert.ok(isDeprecated({ deprecated: 'yes' }));
  assert.ok(isDeprecated({ deprecated: 'no', title: 'Old editor [Deprecated]' }));
  assert.ok(isDeprecated({ spaceTitle: 'Deprecated Tests' }));
  assert.ok(!isDeprecated({ deprecated: 'no', title: 'Login' }));
});

// History newest first; the marker is in every version from the review's own write on.
const history = ['6.1', '5.1', '4.1', '3.1'].map(version => ({ version }));
const markedFrom = oldest => async v => Number(v) >= Number(oldest);

test('the review\'s own write is not a change, whoever made it and whatever the day', async () => {
  assert.deepEqual(await changesAfterMarker(history, markedFrom('6.1')), []);
});

test('every version after the review\'s write is a change, a same-day edit included', async () => {
  assert.deepEqual((await changesAfterMarker(history, markedFrom('4.1'))).map(h => h.version), ['6.1', '5.1']);
});

test('a short page does not end the search; an empty one does', async () => {
  const pages = { 0: [1, 2], 3: [3], 6: [4, 5, 6], 9: [] };
  assert.deepEqual(await collectPages(async start => pages[start], 3), [1, 2, 3, 4, 5, 6]);
});

const reviewed = { status: { notes: markerLine('2026-12-02', SHA) } };

test('the backlog skips deprecated, reviewed, decided and already-filed tests', () => {
  assert.equal(skipReason({ deprecated: 'yes' }, 'backlog'), 'deprecated');
  assert.equal(skipReason(reviewed, 'backlog'), 'reviewed 2026-12-02');
  assert.equal(skipReason({ status: { status: 'Automated' } }, 'backlog'), 'status Automated');
  assert.equal(skipReason({ openIssues: ['XWIKI-1'] }, 'backlog'), 'open issue XWIKI-1');
  assert.equal(skipReason({}, 'backlog'), null);
});

test('a named test is reviewed whatever its records, unless gone or deprecated', () => {
  assert.equal(skipReason({ ...reviewed, openIssues: ['XWIKI-1'] }, 'list'), null);
  assert.equal(skipReason({ missing: 404 }, 'list'), 'page gone (404)');
});

test('incremental takes a reviewed test only when it changed since', () => {
  assert.equal(skipReason(reviewed, 'incremental'), 'reviewed 2026-12-02, unchanged');
  assert.equal(skipReason({ ...reviewed, changedSince: [{ version: '3.1' }] }, 'incremental'), null);
});

test('a run page is owned by the test its name starts with, 2016 being 7.4 and not 16', () => {
  const tests = new Map([['Web Tests.Login', 'Web Tests.Login'], ['S.Test 1', 'S.Test 1']]);
  assert.deepEqual(runPageOwner('Web Tests.Login18', tests), { ref: 'Web Tests.Login', major: 18 });
  assert.deepEqual(runPageOwner('Web Tests.Login8', tests), { ref: 'Web Tests.Login', major: 8 });
  assert.deepEqual(runPageOwner('Web Tests.Login2016', tests), { ref: 'Web Tests.Login', major: 2016 });
  assert.equal(runPageOwner('Other.Page18', tests), null);
});

test('the ranking counts only the last three majors', () => {
  assert.deepEqual(lastMajors(new Set([7, 16, 18, 2016, 17, 15])), [16, 17, 18]);
  const pages = [{ name: 'S.A18', runs: 3 }, { name: 'S.A15', runs: 50 }, { name: 'S.B17', runs: 4 }, { name: 'S.A2016', runs: 9 }];
  assert.deepEqual(rankByRuns(pages, ['S.A', 'S.B'], [16, 17, 18]).map(t => [t.ref, t.runs]), [['S.B', 4], ['S.A', 3]]);
});
