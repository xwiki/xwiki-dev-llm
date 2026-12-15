import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, majority, stratifiedSample } from '../../eval/review/tools/lib/agree.mjs';
import { deriveV4, v4Schema } from '../../eval/review/tools/lib/rubric-v4.mjs';

test('deriveV4: Q1 no is false whatever Q2 says; then Q2 decides real vs nit', () => {
  assert.equal(deriveV4({ true: 'no', required: 'yes' }).verdict, 'false');
  assert.equal(deriveV4({ true: 'no', required: 'yes' }).decidedBy, 'Q1');
  assert.equal(deriveV4({ true: 'yes', required: 'yes' }).verdict, 'real');
  assert.equal(deriveV4({ true: 'yes', required: 'no' }).verdict, 'nit');
  assert.equal(deriveV4({}).verdict, 'false');
  assert.deepEqual(v4Schema(['bug']).properties.verdicts.items.properties.true.enum, ['yes', 'no']);
});

test('majority: strict majority, three-way split is nit, two-vote tie is null', () => {
  assert.equal(majority(['real', 'nit', 'real']), 'real');
  assert.equal(majority(['real', 'nit', 'false']), 'nit');
  assert.equal(majority(['real', 'nit']), null);
  assert.equal(majority(['false', null, 'false']), 'false');
  assert.equal(majority([]), null);
});

test('stratifiedSample keeps required rows and fills each verdict, reproducibly', () => {
  const rows = [];
  for (const v of ['real', 'nit', 'false']) for (let i = 1; i <= 8; i++) rows.push({ id: `c${v}`, key: `F${i}`, verdict: v });
  const must = [{ id: 'cnit', key: 'F7' }, { id: 'cnit', key: 'F8' }];
  const s = stratifiedSample(rows, { perVerdict: 4, must, seed: 3 });
  assert.equal(s.length, 12);
  for (const v of ['real', 'nit', 'false']) assert.equal(s.filter((r) => r.verdict === v).length, 4);
  assert.ok(must.every((m) => s.some((r) => r.id === m.id && r.key === m.key)));
  assert.deepEqual(stratifiedSample(rows, { perVerdict: 4, must, seed: 3 }), s);
});

test('compare reports exact and both binary agreements, skipping missing and uncited', () => {
  const fs = [
    { verdict: 'real', a: { verdict: 'real' } },
    { verdict: 'nit', a: { verdict: 'false' } },
    { verdict: 'nit', a: { verdict: 'nit' } },
    { verdict: 'false', a: { verdict: 'false' } },
    { verdict: 'uncited', a: { verdict: 'real' } },
    { verdict: 'real' },
  ];
  const c = compare(fs, 'verdict', 'a');
  assert.equal(c.exact.n, 4);
  assert.equal(c.exact.agree, 3);
  assert.equal(c.real.agree, 4);
  assert.equal(c.false.agree, 3);
  assert.deepEqual(c.confusion, { 'real->real': 1, 'nit->false': 1, 'nit->nit': 1, 'false->false': 1 });
  const maj = compare(fs, (f) => f.verdict, (f) => f.a?.verdict);
  assert.equal(maj.exact.agree, 3);
});
