// What the PR review routine posts, decided without the network: which lines take an inline
// comment, where a refused one goes, and how a second run for the same head is recognized.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT, buildReview, commentableLines, hasMarker, marker, splitComments }
  from '../../scripts/post-pr-review.mjs';

const SHA = 'a'.repeat(40);
// Real shape of a GitHub `patch`: two hunks, a removal, an addition, context, a no-newline marker.
const PATCH = [
  '@@ -10,4 +10,5 @@ title',
  ' context ten',
  '-removed eleven',
  '+added eleven',
  '+added twelve',
  ' context thirteen',
  ' context fourteen',
  '@@ -40,2 +41,2 @@',
  '-old',
  '+new forty-one',
  '\\ No newline at end of file',
].join('\n');

test('only added and context lines of the new side take a comment', () => {
  assert.deepEqual([...commentableLines(PATCH)], [10, 11, 12, 13, 14, 41]);
  assert.equal(commentableLines(undefined).size, 0, 'a binary file has no patch');
});

test('a comment on a line the diff does not show is kept apart, not sent inline', () => {
  const files = [{ filename: 'a.md', patch: PATCH }, { filename: 'image.png' }];
  const { inline, outside } = splitComments([
    { path: 'a.md', line: 12, body: 'in' },
    { path: 'a.md', line: 20, body: 'between hunks' },
    { path: 'image.png', line: 1, body: 'binary' },
    { path: 'missing.md', line: 1, body: 'not in the PR' },
    { path: 'a.md', line: 11, body: '  ' },
  ], files);
  assert.deepEqual(inline.map(c => c.body), ['in']);
  assert.deepEqual(outside.map(c => c.body), ['between hunks', 'binary', 'not in the PR']);
});

test('the review is a COMMENT on the head, the refused comments in its body, the marker last', () => {
  const review = buildReview({ body: 'Report\n', comments: [
    { path: 'a.md', line: 41, body: 'inline one' },
    { path: 'a.md', line: 99, body: 'moved one\nsecond line' },
  ] }, [{ filename: 'a.md', patch: PATCH }], SHA);
  assert.equal(review.event, 'COMMENT');
  assert.equal(review.commit_id, SHA);
  assert.deepEqual(review.comments, [{ path: 'a.md', line: 41, side: 'RIGHT', body: 'inline one' }]);
  assert.match(review.body, /^Report\n\n\*\*Comments on lines outside the diff\*\*\n\n- `a\.md:99`: moved one\n  second line\n\n/);
  assert.ok(review.body.endsWith(marker(SHA)));
});

test('a head counts as reviewed only by a bot review carrying its marker', () => {
  const body = `x\n\n${marker(SHA)}`;
  assert.ok(hasMarker([{ user: { login: BOT }, body }], SHA));
  assert.ok(!hasMarker([{ user: { login: 'someone' }, body }], SHA), 'a quote by a person is not the bot');
  assert.ok(!hasMarker([{ user: { login: BOT }, body: `x\n\n${marker('b'.repeat(40))}` }], SHA), 'another head');
  assert.ok(!hasMarker([{ user: { login: BOT }, body: null }], SHA));
});
