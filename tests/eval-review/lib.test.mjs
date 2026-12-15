// The review benchmark's pure logic (eval/review/tools/lib).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limitReset } from '../../eval/review/tools/lib/claude.mjs';
import { stageOf, tally } from '../../eval/review/tools/lib/funnel.mjs';
import { agreement, applyMatch, armsToMatch, citationProblem, emptyPool, hashText } from '../../eval/review/tools/lib/pool.mjs';
import { armTotals, caseScore } from '../../eval/review/tools/lib/score.mjs';
import { extractReview, leaks } from '../../eval/review/tools/lib/transcript.mjs';

const c = { id: 'x1', gt: [{ id: 'G1', kind: 'design' }, { id: 'G2', kind: 'tests' }] };

test('applyMatch dedupes across arms and reuses existing keys', () => {
  let p = emptyPool('x1');
  const reviews = { a: 'ra', b: 'rb' };
  let r = applyMatch(p, { X: 'a', Y: 'b' }, {
    reviews: [{ letter: 'X', gt: [{ id: 'G1', verdict: 'hit', quote: 'q' }] }, { letter: 'Y', gt: [] }],
    findings: [{ claim: 'c1', location: 'A.java:1', existing: '', raisedBy: [{ letter: 'X', quote: 'x' }, { letter: 'Y', quote: 'y' }] }],
  }, reviews, ['G1', 'G2']);
  p = r.pool;
  assert.deepEqual(r.added, ['F1']);
  assert.deepEqual(p.arms.a.findings, ['F1']);
  assert.equal(p.arms.b.gt.G1.verdict, 'miss');
  r = applyMatch(p, { X: 'c' }, { reviews: [{ letter: 'X', gt: [] }], findings: [{ claim: 'same', location: '', existing: 'F1', raisedBy: [{ letter: 'X', quote: 'z' }] }] }, { c: 'rc' }, ['G1', 'G2']);
  assert.deepEqual(r.added, []);
  assert.deepEqual(Object.keys(r.pool.findings.F1.quotes), ['a', 'b', 'c']);
  assert.deepEqual(armsToMatch(r.pool, { a: 'ra', c: 'changed', d: 'new' }), ['c', 'd']);
  assert.equal(r.pool.arms.a.hash, hashText('ra'));
});

test('citationProblem requires quoted lines that are in the file', () => {
  const read = (p) => (p === 'A.java' ? 'class A {\n  int x = 1;\n  void f() {}\n}\n' : null);
  assert.equal(citationProblem({ verdict: 'nit' }, read), null);
  assert.match(citationProblem({ verdict: 'real', citation: { path: '', quote: '' } }, read), /no citation/);
  assert.match(citationProblem({ verdict: 'real', citation: { path: 'B.java', quote: 'x' } }, read), /not in the checkout/);
  assert.equal(citationProblem({ verdict: 'real', citation: { path: 'A.java', quote: '12: int x = 1;\n...\nvoid f() {}' } }, read), null);
  assert.match(citationProblem({ verdict: 'real', citation: { path: 'A.java', quote: 'int y = 2;' } }, read), /not found/);
});

test('score: GT partial is half, pooled real counts, nits and false apart', () => {
  const pool = { arms: { a: { gt: { G1: { verdict: 'partial' }, G2: { verdict: 'hit' } }, findings: ['F1', 'F2', 'F3'] }, b: { gt: {}, findings: [] } },
    findings: { F1: { verdict: 'real', category: 'bug' }, F2: { verdict: 'nit' }, F3: { verdict: 'false' }, F4: { verdict: 'real', category: 'bug' } } };
  const s = caseScore(c, pool, 'a');
  assert.equal(s.keySize, 4);
  assert.equal(s.credit, 2.5);
  assert.equal(s.nit, 1);
  assert.equal(s.false, 1);
  const t = armTotals([c], { x1: pool }, 'b');
  assert.equal(t.recall, 0);
  assert.equal(caseScore(c, pool, 'zz'), null);
});

test('funnel stages', () => {
  assert.equal(stageOf({ posted: true }), 'posted');
  assert.equal(stageOf({ generatedBy: ['R1'], verifiedBy: ['V1'] }, { V1: 'keep' }), 'kept');
  assert.equal(stageOf({ generatedBy: ['R1'], verifiedBy: ['V1'] }, { V1: 'drop' }), 'dropped');
  assert.equal(stageOf({ generatedBy: ['R1'], verifiedBy: [] }), 'generated');
  assert.equal(stageOf({ generatedBy: [], verifiedBy: [] }), 'never');
  assert.deepEqual(tally([{ stage: 'never' }]), { never: 1, generated: 0, dropped: 0, kept: 0, posted: 0 });
});

test('extractReview takes the last main-session message with the comment', () => {
  const ev = [
    { type: 'assistant', message: { content: [{ type: 'text', text: 'intro\n### Automated review\nbody' }] } },
    { type: 'assistant', parent_tool_use_id: 't', message: { content: [{ type: 'text', text: '### Automated review sub' }] } },
    { type: 'result', result: 'late check-in' },
  ];
  assert.equal(extractReview(ev, 'skill'), '### Automated review\nbody');
  assert.equal(extractReview(ev, 'plain'), 'late check-in');
});

test('leaks and limits', () => {
  const git = (command) => leaks([{ name: 'Bash', input: { command } }]).length;
  assert.equal(git('git -C /r fetch origin'), 1);
  assert.equal(git('git -c http.proxy= fetch'), 1);
  assert.equal(git('git --no-pager pull'), 1);
  assert.equal(git('git -C /r log --oneline'), 0);
  assert.equal(leaks([{ name: 'Bash', input: { command: 'gh pr view 1' } }, { name: 'Bash', input: { command: 'git log' } }]).length, 1);
  assert.equal(leaks([{ name: 'Bash', input: { command: 'curl https://github.com/xwiki/xwiki-dev-llm/raw' } }]).length, 0);
  const now = new Date(2026, 11, 11, 14, 0);
  assert.equal(limitReset('all good', now), null);
  assert.equal(limitReset("You've hit your session limit · resets 3pm", now).getHours(), 15);
  assert.equal(agreement([['a', 'a'], ['b', 'a']]).agree, 1);
});
