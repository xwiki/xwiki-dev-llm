// Re-pinning a rewritten issue's inherited GitHub links to the batch's recorded commits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repinLinks } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/repin.mjs';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const shas = { 'xwiki-platform': NEW };
const url = (sha, frag = '') => `https://github.com/xwiki/xwiki-platform/blob/${sha}/m/FooIT.java${frag}`;
const files = {
  [OLD]: ['class FooIT', '@Test', 'void save()', 'assertTrue(saved);', '}', 'x();', 'x();', 'gone();'],
  [NEW]: ['class FooIT', '@Test', 'void load()', 'assertTrue(loaded);', '@Test', 'void save()', 'assertTrue(saved);', '}', 'x();', 'x();', 'x();'],
};
const readLines = (repo, sha, path) => {
  if (!files[sha]) throw new Error(`commit ${sha.slice(0, 11)} is not in the checkout`);
  return path === 'm/FooIT.java' ? files[sha] : null;
};

test('a line still identical at the recorded commit keeps its number, a moved one follows it', () => {
  const r = repinLinks(`[FooIT|${url(OLD, '#L1')}] and [FooIT#save|${url(OLD, '#L3')}], ranges [x|${url(OLD, '#L3-L4')}]`, shas, readLines);
  assert.equal(r.text, `[FooIT|${url(NEW, '#L1')}] and [FooIT#save|${url(NEW, '#L6')}], ranges [x|${url(NEW, '#L6-L7')}]`);
  assert.deepEqual([r.kept, r.moved, r.problems], [1, 2, []]);
});

test('a link already pinned to the recorded commit is left alone, a file link only changes commit', () => {
  const r = repinLinks(`${url(NEW, '#L2')} ${url(OLD)}, see (${url(OLD)}).`, shas, readLines);
  assert.equal(r.text, `${url(NEW, '#L2')} ${url(NEW)}, see (${url(NEW)}).`);
  assert.deepEqual(r.problems, []);
});

test('a changed, ambiguous, deleted or unreadable target is reported and left as is', () => {
  const links = [url(OLD, '#L8'), url(OLD, '#L6'), `https://github.com/xwiki/xwiki-platform/blob/${OLD}/m/Gone.java#L1`,
    url('c'.repeat(40), '#L1'), url('master', '#L1'), `https://github.com/xwiki/xwiki-commons/blob/${OLD}/a.java#L1`];
  const r = repinLinks(links.join('\n'), shas, readLines);
  assert.equal(r.text, links.join('\n'));
  for (const expected of ['changed', '3 times', 'moved or deleted', 'not in the checkout', 'not a commit', 'no recorded commit']) {
    assert.ok(r.problems.some(p => p.includes(expected)), `${expected} in ${r.problems.join(' | ')}`);
  }
  assert.equal(r.problems.length, links.length);
});
