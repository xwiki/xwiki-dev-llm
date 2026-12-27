// What others wait for the developer to answer, outside their own work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOpenTopic, unanswered } from '../../xwiki/scripts/daily-close-asked.mjs';
import { reusableIssue } from '../../xwiki/scripts/daily-close-reuse.mjs';

const since = '2026-12-01';
const post = (by, day, text, more) => ({ by, at: `2026-12-${day}T10:00:00Z`, text, ...more });
const last = (messages, options) => unanswered(messages, 'me', { since, ...options })?.text;

test('a mention or a reply waits until the developer writes after it', () => {
  assert.equal(last([post('a', 10, '@me what do you think?')]), '@me what do you think?');
  assert.equal(last([post('a', 10, 'See [~me].')]), 'See [~me].');
  assert.equal(last([post('a', 10, 'I disagree', { replyTo: 'me' })]), 'I disagree');
  assert.equal(last([post('a', 10, '@me?'), post('me', 11, 'Yes')]), undefined);
  // A later message that asks nothing of them does not hide it.
  assert.equal(last([post('a', 10, '@me?'), post('b', 11, '+1')]), '@me?');
});

test('another name, an e-mail address or an old mention asks nothing', () => {
  for (const text of ['@meg?', '@me-too?', 'write to a@me', 'https://example.org/@me', 'about me']) {
    assert.equal(last([post('a', 10, text)]), undefined, text);
  }
  assert.equal(unanswered([post('a', 10, '@me?')], 'me', { since: '2026-12-11' }), undefined);
});

test('on a pull request any answer after one of theirs counts, but not on one they never wrote in', () => {
  const answers = true;
  assert.equal(last([post('me', 10, 'Why?'), post('a', 11, 'Because')], { answers }), 'Because');
  assert.equal(last([post('a', 11, 'Because')], { answers }), undefined);
});

test('dates count, whatever their time zone', () => {
  assert.equal(last([{ by: 'a', at: '2026-12-10T10:00:00.000+0100', text: '@me?' },
    { by: 'me', at: '2026-12-10T09:30:00.000+0000', text: 'Yes' }]), undefined);
});

test('only a recent topic that is not concluded is still open', () => {
  const topic = { created_at: '2026-12-10T10:00:00Z' };
  assert.ok(isOpenTopic(topic, since));
  for (const more of [{ created_at: '2026-11-10T10:00:00Z' }, { has_accepted_answer: true }, { closed: true },
    { archived: true }]) assert.ok(!isOpenTopic({ ...topic, ...more }, since));
});

test('an issue where somebody asked something is read in full once it is assigned to the developer', () => {
  const issue = { key: 'XWIKI-1', lastActivity: '2026-12-10' };
  assert.equal(reusableIssue({ ...issue, cls: 'close', asked: true }, issue, new Set()), undefined);
});
