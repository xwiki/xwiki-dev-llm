// The cases of the XWiki 18.10.1 readiness check made by hand on 2026-12-10, which this tool replaces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ciState, classify, expectedCompatibilityVersion, matrixUserOf, refOf, releaseRange, shippedKeys, shortVersion
} from '../../xwiki/skills/xwiki-xs-release/tools/lib/readiness.mjs';

test('the shipped range and next version of each kind of release', () => {
  assert.deepEqual(releaseRange('18.10.1'),
    { base: '18.10.0', head: 'stable-18.10.x', previous: '18.10.0', next: '18.10.2' });
  assert.deepEqual(releaseRange('18.10.0'),
    { base: '18.10.0-rc-1', head: 'stable-18.10.x', previous: '18.10.0-rc-1', next: '18.10.1' });
  // An RC ships the whole cycle, from the previous stable branch.
  assert.equal(releaseRange('18.10.0-rc-1').base, 'stable-18.9.x');
  assert.equal(releaseRange('18.10.0-rc-1').next, '18.10.0');
  // The first RC of a major has no derivable base: the caller must pass one.
  assert.equal(releaseRange('19.0.0-rc-1').base, null);
  assert.equal(refOf('xwiki-platform', '18.10.0'), 'xwiki-platform-18.10.0');
  assert.equal(refOf('xwiki-platform', 'stable-18.9.x'), 'stable-18.9.x');
  assert.equal(shortVersion('18.10.0-rc-1'), '18.10.0RC1');
  assert.throws(() => releaseRange('18.10'));
});

test('the compatibility baseline is the newest final below the release, older lines included', () => {
  const released = ['18.4.9', '18.9.0', '18.10.0-rc-1', '18.10.0', '18.4.10', '19.0.0-rc-1'];
  assert.equal(expectedCompatibilityVersion(released, '18.10.1'), '18.10.0');
  assert.equal(expectedCompatibilityVersion(released, '18.10.0'), '18.9.0');
});

test('an issue named in a commit body only is not shipped', () => {
  const { shipped, mentioned } = shippedKeys([
    'XWIKI-26170: XWikiDocument methods take the missing space\n\n* See XWIKI-26323 for the follow-up.',
    'XWIKI-25845: The suggested page links are too small (#7906) (#7907)',
    'XWIKI-24244: The edited content is not re-rendered\n\nUses XWIKI-25886 and XWIKI-24244.'
  ]);
  assert.deepEqual([...shipped].sort(), ['XWIKI-24244', 'XWIKI-25845', 'XWIKI-26170']);
  assert.deepEqual([...mentioned].sort(), ['XWIKI-25886', 'XWIKI-26323']);
});

test('the join between the branch and JIRA', () => {
  const issue = (key, status, fixVersions, extra = {}) =>
    ({ key, status, fixVersions, priority: 'Major', labels: [], security: false, ...extra });
  const forVersion = [
    issue('XWIKI-26162', 'Open', ['18.10.1'], { priority: 'Blocker' }),
    issue('XWIKI-25463', 'Open', ['18.10.1']),
    issue('XWIKI-25840', 'Open', ['18.10.1']),
    issue('XWIKI-24439', 'Open', ['18.10.1'], { security: true }),
    issue('XWIKI-25384', 'Closed', ['18.10.1'], { labels: ['security'] })
  ];
  const rangeIssues = [
    issue('XWIKI-25463', 'Open', ['18.10.1']),
    issue('XWIKI-25845', 'Closed', ['19.0.0-rc-1']),
    issue('XWIKI-25384', 'Closed', ['18.10.1'], { labels: ['security'] })
  ];
  const inRange = new Set(rangeIssues.map(i => i.key));
  const result = classify({ version: '18.10.1', forVersion, rangeIssues, inRange });
  assert.deepEqual(result.committedNotClosed.map(i => i.key), ['XWIKI-25463']);
  assert.deepEqual(result.committedWrongVersion.map(i => i.key), ['XWIKI-25845']);
  assert.deepEqual(result.toMove.map(i => i.key), ['XWIKI-26162', 'XWIKI-25840', 'XWIKI-24439']);
  assert.deepEqual(result.blockers.map(i => i.key), ['XWIKI-26162']);
  assert.equal(result.security.closed, 1);
  assert.deepEqual(result.security.open.map(i => i.key), ['XWIKI-24439']);
});

test('JIRA users are matched to the room members they are, and to none on any doubt', () => {
  const members = [
    { userId: '@mhamann:matrix.xwiki.com', displayName: 'Michael Hamann' },
    { userId: '@lcharpentier:matrix.xwiki.com', displayName: 'Lucas Charpentier' },
    { userId: '@pjeanjean:matrix.xwiki.com', displayName: 'Pierre' },
    { userId: '@surli:matrix.xwiki.com', displayName: 'Simon Urli' },
    { userId: '@simon.hauser:helsinki-systems.de', displayName: 'Simon Hauser' }
  ];
  const id = user => matrixUserOf(user, members)?.userId || null;
  assert.equal(id({ name: 'MichaelHamann', displayName: 'Michael Hamann' }), '@mhamann:matrix.xwiki.com');
  assert.equal(id({ name: 'Lucas C', displayName: 'Charpentier Lucas' }), '@lcharpentier:matrix.xwiki.com');
  assert.equal(id({ name: 'pjeanjean', displayName: 'Pierre Jeanjean' }), '@pjeanjean:matrix.xwiki.com');
  assert.equal(id({ name: 'surli', displayName: 'Simon Urli' }), '@surli:matrix.xwiki.com');
  // Two Simons and no last name to tell them apart: no mention rather than the wrong one.
  assert.equal(id({ name: 'simon', displayName: 'Simon' }), null);
});

test('CI is ready only when every last finished build is green at the tip', () => {
  const build = (number, result, building = false) => ({ number, result, building, failCount: 0, totalCount: 9 });
  const { ready, jobs } = ciState([
    { label: 'xwiki-commons', builds: [build(21, 'SUCCESS')], behind: 0 },
    // A running build carries a partial result: the finished one below it is what counts.
    { label: 'xwiki-platform', builds: [build(47, 'SUCCESS', true), build(46, 'SUCCESS')], behind: 17 },
    { label: 'env-tests', builds: [build(22, 'UNSTABLE')], behind: 0 },
    { label: 'xwiki-rendering', builds: [build(3, null, true)], behind: null }
  ]);
  assert.equal(ready, false);
  assert.deepEqual(jobs.map(job => job.state), ['green', 'behind', 'red', 'none']);
  assert.equal(jobs[1].finished.number, 46);
  assert.equal(jobs[1].running.number, 47);
  assert.equal(ciState([{ label: 'xwiki-commons', builds: [build(21, 'SUCCESS')], behind: 0 }]).ready, true);
});

test('Environment Tests waits for its nightly timer, and a night it skipped is no verdict', () => {
  const build = (number, result, timestamp, building = false) =>
    ({ number, result, building, timestamp, failCount: 0, totalCount: 9 });
  const night = (platformStarted) => ciState([
    {
      label: 'xwiki-platform', behind: 17,
      builds: [build(47, null, platformStarted, true), build(46, 'SUCCESS', 100)]
    },
    { label: 'env-tests', builds: [build(24, 'ABORTED', 300), build(23, 'SUCCESS', 200)], behind: 17 }
  ]).jobs[1];
  const waiting = night(400);
  assert.equal(waiting.finished.number, 23);
  assert.equal(waiting.state, 'behind');
  assert.equal(waiting.nextNight, true);
  // The platform job has not built since the last night: the timer will abort again.
  assert.equal(night(250).nextNight, false);
});
