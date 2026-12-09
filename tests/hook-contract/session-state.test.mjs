// The per-session state the hooks keep under state-dir.mjs's root (XDG_STATE_HOME here, a temp dir):
// what a second call of the same session sees, and how old files are pruned — kb-hooks after a week,
// the Kimi org-conventions markers after a month, the skill gate never.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DIFF, FOO_TEST, GATE_PROMPT, GATE_SKILL, GATE_TEST, KB_EDIT, KB_PROMPT, KB_SKILL, NOTHING, ORG_PROMPT, ORG_SESSION, POM,
  SCOPED, TEST_PATH, bash, gateState, makeRepo, prompt, refused, runHook, tempDir,
} from './harness.mjs';

const DAY = 24 * 3600 * 1000;

/** A file `days` old in `dir`. */
function aged(dir, name, days, text = '[]') {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
  const t = (Date.now() - days * DAY) / 1000;
  utimesSync(join(dir, name), t, t);
}

// ---- skill gate --------------------------------------------------------------------------------

test('skill gate: a skill the session loaded is never asked for; each missing one refuses one commit', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [TEST_PATH]: FOO_TEST } });
  const state = tempDir('state');
  const claude = (selector, input) => runHook('claude', selector, input, { state });
  const commit = (session) => claude(DIFF, bash(repo, "git commit -m 'XWIKI-1: Test Foo'", session));
  // Loaded through a prompt and through the Skill tool: the commit goes through, the state untouched by it.
  assert.deepEqual(claude(GATE_PROMPT, prompt(repo, '/xwiki-test-guidelines', 'loaded')), NOTHING);
  assert.deepEqual(claude(GATE_SKILL, { session_id: 'loaded', cwd: repo, hook_event_name: 'PostToolUse', tool_name: 'Skill',
    tool_input: { skill: 'xwiki-increase-test-coverage' } }), NOTHING);
  assert.deepEqual(commit('loaded'), NOTHING);
  assert.deepEqual(gateState(state, 'loaded'), { loaded: ['xwiki-test-guidelines', 'xwiki-increase-test-coverage'], denied: [] });
  // Another session: refused once, then remembered as refused.
  assert.deepEqual(commit('other'), refused(GATE_TEST(TEST_PATH)));
  assert.deepEqual(gateState(state, 'other'), { loaded: [], denied: ['xwiki-test-guidelines', 'xwiki-increase-test-coverage'] });
  assert.deepEqual(commit('other'), NOTHING);
  // Session ids are sanitized into file names.
  assert.deepEqual(claude(GATE_PROMPT, prompt(repo, '/xwiki-build', '../a b')), NOTHING);
  assert.ok(existsSync(join(state, 'xwiki-llm', 'skill-gate', '___a_b.json')));
});

test('skill gate: old session files are never pruned', () => {
  const state = tempDir('state');
  const dir = join(state, 'xwiki-llm', 'skill-gate');
  aged(dir, 'ancient.json', 400, '{"loaded":[],"denied":[]}');
  assert.deepEqual(runHook('claude', GATE_PROMPT, prompt(makeRepo(SCOPED), '/xwiki-build', 'fresh'), { state }), NOTHING);
  // CURRENT BEHAVIOUR (known bug, fixed in the session-state PR): skill-gate.mjs never prunes, so its
  // directory grows by one file per session forever, unlike kb-hooks (7 days) and inject-org (30 days).
  assert.deepEqual(readdirSync(dir).sort(), ['ancient.json', 'fresh.json']);
});

// ---- kb-hooks ----------------------------------------------------------------------------------

test('kb-hooks: a session gets a pointer once, another session gets it again', () => {
  const repo = makeRepo(SCOPED);
  const state = tempDir('state');
  const ask = (session) => runHook('claude', KB_PROMPT, prompt(repo, 'where do I put a new data migration in xwiki-platform',
    session), { state });
  const pointers = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext.split('\n').slice(1) : []);
  const first = ask('k1');
  const seen = JSON.parse(readFileSync(join(state, 'xwiki-llm', 'kb-hooks', 'k1.json'), 'utf8'));
  assert.equal(seen.length, pointers(first).length);
  assert.ok(seen.length > 0);
  // The same prompt again: none of the pointers already given (the next best ones may come instead).
  const again = pointers(ask('k1'));
  assert.ok(again.every((line) => !pointers(first).includes(line)), again.join('\n'));
  assert.deepEqual(ask('k2'), first);
});

test('kb-hooks: a skill recorded as loaded is not pointed at by the edit hook', () => {
  const repo = makeRepo(SCOPED);
  const state = tempDir('state');
  const edit = (session) => runHook('claude', KB_EDIT, { session_id: session, cwd: repo, hook_event_name: 'PreToolUse',
    tool_name: 'Write', tool_input: { file_path: join(repo, 'core/src/main/java/org/xwiki/A.java'),
      content: 'class A\n{\n    @Deprecated\n    void old() {}\n}\n' } }, { state }).stdout;
  assert.match(edit('fresh'), /\[skill\] xwiki-legacy/);
  assert.deepEqual(runHook('claude', KB_SKILL, { session_id: 'loaded', cwd: repo, hook_event_name: 'PreToolUse', tool_name: 'Skill',
    tool_input: { skill: 'xwiki:xwiki-legacy' } }, { state }), NOTHING);
  assert.deepEqual(JSON.parse(readFileSync(join(state, 'xwiki-llm', 'kb-hooks', 'loaded.json'), 'utf8')), ['skill:xwiki-legacy']);
  assert.doesNotMatch(edit('loaded'), /xwiki-legacy/);
});

test('kb-hooks: creating a session file prunes the files untouched for over a week', () => {
  const repo = makeRepo(SCOPED);
  const state = tempDir('state');
  const dir = join(state, 'xwiki-llm', 'kb-hooks');
  aged(dir, 'eight-days.json', 8);
  aged(dir, 'eight-days.shell.json', 8, '{}');
  aged(dir, 'six-days.json', 6);
  const ask = (session) => runHook('claude', KB_PROMPT, prompt(repo, 'where do I put a new data migration in xwiki-platform', session),
    { state });
  aged(dir, 'stale.json', 9);
  aged(dir, 'old-session.json', 0);
  const files = () => readdirSync(dir).filter((f) => !f.startsWith('.')).sort();
  // An existing session's file being rewritten prunes nothing.
  ask('old-session');
  assert.deepEqual(files(), ['eight-days.json', 'eight-days.shell.json', 'old-session.json', 'six-days.json', 'stale.json']);
  ask('new-session');
  assert.deepEqual(files(), ['new-session.json', 'old-session.json', 'six-days.json']);
});

// ---- inject-org-instructions -------------------------------------------------------------------

test('inject-org: Kimi prompt mode marks each session once and prunes markers older than 30 days; SessionStart keeps none', () => {
  const repo = makeRepo(SCOPED);
  const state = tempDir('state');
  const dir = join(state, 'xwiki-llm', 'org-instructions');
  assert.deepEqual(runHook('claude', ORG_SESSION, { session_id: 'c1', cwd: repo, hook_event_name: 'SessionStart' }, { state }).status, 0);
  assert.equal(existsSync(dir), false);
  aged(dir, 'thirty-one-days', 31, '');
  aged(dir, 'twenty-nine-days', 29, '');
  const kimi = (session) => runHook('kimi', ORG_PROMPT, prompt(repo, 'hi', session), { state });
  // A session already marked is not re-injected, and its claim prunes nothing.
  assert.deepEqual(kimi('twenty-nine-days'), NOTHING);
  assert.deepEqual(readdirSync(dir).sort(), ['thirty-one-days', 'twenty-nine-days']);
  assert.notEqual(kimi('new/session').stdout, '');
  assert.deepEqual(readdirSync(dir).sort(), ['new_session', 'twenty-nine-days']);
  assert.equal(readFileSync(join(dir, 'new_session'), 'utf8'), '');
  assert.deepEqual(kimi('new/session'), NOTHING);
});
