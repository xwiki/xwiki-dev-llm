// session-state.mjs: the hooks' per-session files — get/put/claim by session id, and the one pruning
// policy (creating a session's file removes those untouched for longer than the store's retention).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RETENTION_DAYS, sessionStore } from '../../xwiki/scripts/session-state.mjs';

const DAY = 24 * 3600 * 1000;
const dir = () => join(mkdtempSync(join(tmpdir(), 'session-state-')), 'store');
function aged(d, name, days) {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, name), '{}');
  const t = (Date.now() - days * DAY) / 1000;
  utimesSync(join(d, name), t, t);
}

test('get/put: a JSON value per session, ids sanitized into file names; nothing without an id', () => {
  const d = dir();
  const store = sessionStore(d);
  assert.equal(store.get('s1'), null);
  store.put('s1', { a: [1] });
  assert.deepEqual(store.get('s1'), { a: [1] });
  store.put('../evil one', [1]);
  assert.ok(existsSync(join(d, '___evil_one.json')));
  assert.equal(store.get('../../etc/passwd'), null);
  store.put(undefined, [1]);
  assert.equal(store.get(''), null);
  assert.deepEqual(readdirSync(d).sort(), ['___evil_one.json', 's1.json']);
});

test('claim: true once per session, as an empty marker with the store\'s extension', () => {
  const d = dir();
  const store = sessionStore(d, { ext: '' });
  assert.equal(store.claim('k/1'), true);
  assert.equal(store.claim('k/1'), false);
  assert.equal(readFileSync(join(d, 'k_1'), 'utf8'), '');
  assert.equal(store.claim(null), false);
});

test('pruning: only a new session\'s file prunes, and only files past the retention', () => {
  const d = dir();
  const store = sessionStore(d, { retentionDays: 7 });
  aged(d, 'eight.json', 8);
  aged(d, 'six.json', 6);
  aged(d, 'old-session.json', 9);
  utimesSync(join(d, 'old-session.json'), new Date(), new Date());
  store.put('old-session', []);
  assert.equal(readdirSync(d).length, 3, 'rewriting a session file prunes nothing');
  store.put('new-session', []);
  assert.deepEqual(readdirSync(d).sort(), ['new-session.json', 'old-session.json', 'six.json']);
  // claim prunes the same way, by default after RETENTION_DAYS.
  aged(d, 'past.json', RETENTION_DAYS + 1);
  aged(d, 'within.json', RETENTION_DAYS - 1);
  sessionStore(d).claim('c');
  assert.deepEqual(readdirSync(d).sort(), ['c.json', 'new-session.json', 'old-session.json', 'six.json', 'within.json']);
});
