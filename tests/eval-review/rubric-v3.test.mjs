import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveV3 } from '../../eval/review/tools/lib/rubric-v3.mjs';

const ok = { correct: 'yes', scope: 'yes', handled: 'no', ask: 'change', failure: 'n/a', ruleStatus: 'none', weight: 'none' };
test('gates in order lead to false', () => {
  assert.equal(deriveV3({ ...ok, correct: 'no', ruleStatus: 'applies' }).verdict, 'false');
  assert.equal(deriveV3({ ...ok, scope: 'no' }).decidedBy, 'Q2');
  assert.equal(deriveV3({ ...ok, handled: 'yes' }).verdict, 'false');
  assert.equal(deriveV3({ ...ok, ask: 'none' }).verdict, 'false');
  assert.equal(deriveV3({ ...ok, failure: 'none' }).verdict, 'false');
});
test('a written rule decides before weight', () => {
  assert.equal(deriveV3({ ...ok, ruleStatus: 'applies' }).verdict, 'real');
  assert.equal(deriveV3({ ...ok, ruleStatus: 'minor', weight: 'test' }).verdict, 'nit');
  assert.equal(deriveV3({ ...ok, ruleStatus: 'applies', failure: 'latent' }).verdict, 'real');
});
test('failure then weight', () => {
  assert.equal(deriveV3({ ...ok, failure: 'latent', weight: 'behaviour' }).verdict, 'nit');
  assert.equal(deriveV3({ ...ok, failure: 'reachable' }).verdict, 'real');
  assert.equal(deriveV3({ ...ok, weight: 'test' }).verdict, 'real');
  assert.equal(deriveV3(ok).verdict, 'nit');
});
