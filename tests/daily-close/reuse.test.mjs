// What a daily-close run takes from the last one, and what it reads again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keysIn, lastRunWith, reusableIssue, reusableTopic, sinceDay } from '../../xwiki/scripts/daily-close-reuse.mjs';

const issue = { id: 'jira:XWIKI-1', key: 'XWIKI-1', title: 'XWIKI-1: A bug', lastActivity: '2026-12-20T10:00:00Z' };
const before = { ...issue, cls: 'not-close', blockers: ['no code yet'] };

test('an issue that nothing touched is taken from the last run', () => {
  assert.deepEqual(reusableIssue(before, issue, new Set(['XWIKI-2'])), before);
});

test('an issue is read again when it changed, or when a commit or a pull request named it', () => {
  assert.equal(reusableIssue(before, { ...issue, lastActivity: '2026-12-21T10:00:00Z' }, new Set()), undefined);
  assert.equal(reusableIssue(before, issue, keysIn(['XWIKI-1: A bug\n\n* Fix it'])), undefined);
  assert.equal(reusableIssue(undefined, issue, new Set()), undefined);
  // Too much happened to be listed.
  assert.equal(reusableIssue(before, issue, undefined), undefined);
});

test('an issue that is ready is read again, as a release changes its versions', () => {
  assert.equal(reusableIssue({ ...before, cls: 'ready' }, issue, new Set()), undefined);
});

test('a topic is read again once it has another post, or one less', () => {
  const topic = { id: 'forum:1', lastActivity: '2026-12-20T10:00:00Z', postsCount: 3 };
  const known = { ...topic, posts: [{ n: 1 }], links: ['jira:XWIKI-1'], cls: null };
  assert.deepEqual(reusableTopic(known, topic), { posts: [{ n: 1 }], links: ['jira:XWIKI-1'] });
  assert.equal(reusableTopic(known, { ...topic, lastActivity: '2026-12-21T10:00:00Z' }), undefined);
  assert.equal(reusableTopic(known, { ...topic, postsCount: 2 }), undefined);
  // It was stale then: its posts were not read.
  assert.equal(reusableTopic({ ...known, posts: undefined }, topic), undefined);
});

test('the last run counts for a category only when it read it, for the same developer', () => {
  const run = (more) => ({ collectedAt: '2026-12-20T00:30:00Z', identities: { jira: 'me' }, errors: {}, ...more });
  const old = run({ collectedAt: '2026-12-19T10:00:00Z' });
  for (const more of [{ errors: { jira: 'HTTP 502' } }, { identities: { forum: 'me' } },
    { identities: { jira: 'other' } }, { collectedAt: undefined }]) {
    assert.equal(lastRunWith([run(more), old], 'jira', 'me'), old);
  }
  assert.equal(sinceDay(run()), '2026-12-19');
});
