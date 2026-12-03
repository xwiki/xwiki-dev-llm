// What a review plan must hold before it can be previewed and applied, and the status object it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemDigest, JIRA_TEXT_LIMIT, jiraUrls, planHash, restValue, statusProps, unpinnedLinks, validatePlan } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/plan.mjs';

const SHA = '7c8ae46f525c6f634f3303f4b1b8711e6751a552';
const LINK = `https://github.com/xwiki/xwiki-platform/blob/${SHA}/a/LikeIT.java#L42`;
const review = { date: '2026-12-02', platformSha: SHA, shas: { 'xwiki-platform': SHA } };
const proof = [{ regression: 'liking does nothing', method: 'LikeIT#like', assertion: 'assertEquals(1, likeButton.getLikeNumber())', url: LINK }];
const agreed = { verdict: 'agree', reason: 'LikeIT#like fails on it' };

test('a complete plan is valid', () => {
  const plan = { review,
    jira: [{ id: 'n1', action: 'create', project: 'XWIKI', summary: 'Add automated test for "Login"', description: 'd', affects: '11.10.13', refs: ['Web Tests.Login'] }],
    status: [{ ref: 'Web Tests.Login', status: 'Needs Automated Test', jira: ['@n1'] },
      { ref: 'Web Tests.Like', status: 'Automated', tests: [LINK], proof, verifier: agreed }] };
  assert.deepEqual(validatePlan(plan), []);
});

test('the rules the apply step relies on are enforced', () => {
  const errors = validatePlan({ review: { date: '2026-12-02', platformSha: '7c8ae46' },
    jira: [{ id: 'r', action: 'rewrite', key: 'XWIKI-1', summary: 's', description: 'd' }, { id: 'c', action: 'close', key: 'XWIKI-2', resolution: 'Invalid' }],
    status: [{ ref: 'S.A', status: 'Automated', tests: ['https://github.com/xwiki/xwiki-platform/blob/master/a/LikeIT.java'] },
      { ref: 'S.B', status: 'Needs Automated Test', jira: ['@missing'] },
      { ref: 'S.C', status: 'Not Automatable' },
      { ref: 'S.D', status: 'Needs Automated Test', jira: ['XWIKI-3'], deprecate: true, notes: ['not worth automating'] }] });
  for (const expected of ['platformSha', 'rewrite needs', 'close needs', 'not pinned', '@missing', 'Not Automatable needs', 'removed feature']) {
    assert.ok(errors.some(e => e.includes(expected)), `${expected} in ${errors.join(' | ')}`);
  }
});

test('notes keep their old lines, gain the new ones once, and end with the marker', () => {
  const marker = 'Coverage reviewed on 2026-12-02 against xwiki-platform master 7c8ae46f525.';
  const cur = { status: 'Needs Automated Test', jira: 'https://jira.xwiki.org/browse/XWIKI-1', tests: '', notes: 'QA note\nStale expected result: x' };
  const props = statusProps(cur, { status: 'Automated', tests: [LINK], notes: ['Stale expected result: x'] }, [], marker);
  assert.deepEqual(props, { status: 'Automated', jira: 'https://jira.xwiki.org/browse/XWIKI-1', tests: LINK,
    notes: `QA note\nStale expected result: x\n${marker}` });
});

test('new issues are linked by their created key, as full URLs', () => {
  assert.deepEqual(jiraUrls({ ref: 'S.A', jira: ['@n1', 'XWIKI-9'] }, { n1: 'XWIKI-5' }),
    ['https://jira.xwiki.org/browse/XWIKI-5', 'https://jira.xwiki.org/browse/XWIKI-9']);
  assert.throws(() => jiraUrls({ ref: 'S.A', jira: ['@n2'] }, {}));
});

test('the status list value escapes its spaces; the hash tracks every byte', () => {
  assert.equal(restValue('status', 'Needs Automated Test'), 'Needs\\ Automated\\ Test');
  assert.equal(restValue('notes', 'a b'), 'a b');
  assert.notEqual(planHash('{"a":1}\n'), planHash('{"a":2}\n'));
});

test('one issue per manual test, and an obsolete proposal keeps the current status', () => {
  const create = id => ({ id, action: 'create', project: 'XWIKI', summary: 's', description: 'd', affects: 'v', refs: ['S.A'] });
  assert.ok(validatePlan({ review, jira: [create('a'), create('b')] }).some(e => e.includes('already filed')));
  const obsolete = { ref: 'S.A', notes: ['Proposed as obsolete: the Old Editor was removed in 9.0.'], verifier: agreed };
  assert.deepEqual(validatePlan({ review, status: [obsolete] }), []);
  assert.equal(statusProps({ status: 'Needs Automated Test' }, obsolete, [], 'm').status, 'Needs Automated Test');
});

test('stopping or retiring a manual test needs the proof and the verifier\'s agreement', () => {
  const errors = validatePlan({ review,
    jira: [{ id: 'x', action: 'close', key: 'XWIKI-1', resolution: 'Invalid', body: 'b' },
      { id: 'w', action: 'close', key: 'XWIKI-2', resolution: "Won't Fix", body: 'b', verifier: agreed }],
    status: [{ ref: 'S.A', status: 'Automated', tests: [LINK], verifier: { verdict: 'disagree', reason: 'r' } },
      { ref: 'S.B', status: 'Not Automatable', notes: ['needs a human eye'] },
      { ref: 'S.C', notes: ['Proposed as obsolete: X was removed in 9.0.'], verifier: agreed, deprecate: true }] });
  for (const [at, expected] of [['jira[0]', 'proof'], ['jira[0]', 'verifier'], ['jira[1]', 'QA team'], ['status[0]', 'proof'],
    ['status[0]', 'verifier'], ['status[1]', 'verifier'], ['status[2]', 'qaConfirmed']]) {
    assert.ok(errors.some(e => e.startsWith(at) && e.includes(expected)), `${at} ${expected} in ${errors.join(' | ')}`);
  }
});

test('every GitHub link is pinned to the recorded commit of its repository', () => {
  const shas = { 'xwiki-platform': SHA, 'application-blog': 'b'.repeat(40) };
  const text = `[A|${LINK}] [B|https://github.com/xwiki/xwiki-platform/blob/master/x.java#L1] ` +
    `[C|https://github.com/xwiki-contrib/application-blog/blob/${'b'.repeat(40)}/y.java#L2] [D|https://github.com/xwiki/xwiki-commons/blob/${SHA}/z.java#L3]`;
  assert.deepEqual(unpinnedLinks(text, shas), ['https://github.com/xwiki/xwiki-platform/blob/master/',
    `https://github.com/xwiki/xwiki-commons/blob/${SHA}/`]);
  assert.ok(validatePlan({ review: { ...review, shas: {} } }).some(e => e.startsWith('review.shas')));
});

test('a JIRA text over the limit JIRA accepts is an error', () => {
  const plan = { review, status: [] };
  plan.jira = [{ id: 'c1', action: 'comment', key: 'XWIKI-1', body: 'x'.repeat(JIRA_TEXT_LIMIT + 1) }];
  assert.ok(validatePlan(plan).some(e => e.includes('over JIRA\'s limit')));
  plan.jira[0].body = 'x'.repeat(JIRA_TEXT_LIMIT);
  assert.deepEqual(validatePlan(plan), []);
});

test('a redrafted item reusing an id is not taken for the one already applied', () => {
  assert.notEqual(itemDigest({ id: 'n1', summary: 'a' }), itemDigest({ id: 'n1', summary: 'b' }));
});
