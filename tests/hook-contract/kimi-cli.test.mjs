// What Kimi Code sees of the hooks root kimi.plugin.json wires: run from the repo root with
// KIMI_PLUGIN_ROOT set and CLAUDE_PLUGIN_ROOT unset. Kimi has no `if` filter, appends a prompt hook's
// plain stdout to the context (no JSON envelope), and its tool hooks cannot add context — so the scripts
// that branch on Kimi write plain text, drop advice, and skip the skill gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import {
  ATTRIBUTION, AUTOLINK_BOTH, COMMIT_TEXT, DIFF, DIFF_FOO, FEATURE_DEPLOY, FOO, FOO_PATH, FOO_TEST, GATE_PROMPT, GATE_SKILL,
  KB_BASH, KB_EDIT, KB_PROMPT, KB_SKILL, LICENSE, LINE_ENDINGS, MAVEN, NOTHING, ORG_PROMPT, ORG_SESSION, ORG_TEXT, PERSONAL, POM,
  PLUGIN, PR_WATCH, SCOPED, TEST_PATH, UNATTRIBUTED, WORK_DIR, bash, collapsePointers, context, git, jsonOut, makeRepo,
  manifestCommand, prompt, refused, runHook, tempDir,
} from './harness.mjs';

const kimi = (selector, input, opts) => runHook('kimi', selector, input, opts);

test('wiring: Kimi runs the org conventions and KB prompt hooks and the four Bash guards, nothing else', () => {
  for (const s of [ORG_PROMPT, KB_PROMPT, COMMIT_TEXT, ATTRIBUTION, DIFF, MAVEN]) assert.ok(manifestCommand('kimi', s), s.script);
  // Kimi discards SessionStart output and PostToolUse results, records no Skill loads, and names a
  // written file `path`: these stay Claude Code's (and opencode's).
  for (const s of [ORG_SESSION, KB_EDIT, KB_BASH, KB_SKILL, LINE_ENDINGS, GATE_PROMPT, GATE_SKILL, PR_WATCH]) {
    assert.equal(manifestCommand('kimi', s), undefined, `${s.script} ${s.args ?? ''}`);
  }
});

test('inject-org-instructions prompt: plain text on a session\'s first prompt only', () => {
  const repo = makeRepo(SCOPED);
  const state = tempDir('state');
  const text = ORG_TEXT + WORK_DIR(join(state, 'xwiki-llm', 'work', repo.split('/').pop()));
  const first = prompt(repo, 'hi', 'kimi-1');
  assert.deepEqual(kimi(ORG_PROMPT, first, { state }), { status: 0, stdout: text, stderr: '' });
  assert.deepEqual(kimi(ORG_PROMPT, first, { state }), NOTHING);
  assert.deepEqual(kimi(ORG_PROMPT, prompt(repo, 'hi', 'kimi-2'), { state }), { status: 0, stdout: text, stderr: '' });
  // No session id, an out-of-scope repo, or an unreadable payload: nothing.
  assert.deepEqual(kimi(ORG_PROMPT, { cwd: repo, prompt: 'hi' }, { state }), NOTHING);
  assert.deepEqual(kimi(ORG_PROMPT, prompt(makeRepo(PERSONAL), 'hi', 'kimi-3'), { state }), NOTHING);
  assert.deepEqual(kimi(ORG_PROMPT, 'not json', { state }), NOTHING);
});

test('inject-org-instructions prompt: with CLAUDE_PLUGIN_ROOT also set, the claim goes out as JSON', () => {
  // No manifest does this; the script's JSON branch of `prompt` mode is pinned all the same.
  const repo = makeRepo(SCOPED);
  const state = tempDir('state');
  const r = kimi(ORG_PROMPT, prompt(repo, 'hi', 'both-1'), { state, env: { CLAUDE_PLUGIN_ROOT: PLUGIN } });
  assert.equal(r.status, 0);
  assert.deepEqual(jsonOut(r.stdout),
    context('UserPromptSubmit', ORG_TEXT + WORK_DIR(join(state, 'xwiki-llm', 'work', repo.split('/').pop()))));
  assert.deepEqual(kimi(ORG_PROMPT, prompt(repo, 'hi', 'both-1'), { state, env: { CLAUDE_PLUGIN_ROOT: PLUGIN } }), NOTHING);
});

test('kb-hooks prompt: the pointers as plain stdout', () => {
  const repo = makeRepo(SCOPED);
  const r = kimi(KB_PROMPT, prompt(repo, 'where do I put a new data migration in xwiki-platform', 'kimi-kb'));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(collapsePointers(r.stdout), 'XWiki KB pointers — candidates, not answers. If one looks relevant, Read only '
    + 'its named `## Section` of the file under <REPO>/xwiki/kb/; `[proposed: under discussion]` entries are not rules.\n<pointers>');
  assert.deepEqual(kimi(KB_PROMPT, prompt(makeRepo(PERSONAL), 'where do I put a new data migration', 'kimi-kb2')), NOTHING);
});

test('check-commit-text: refuses as under Claude Code; every other Bash command reaches it and passes', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': POM } });
  assert.deepEqual(kimi(COMMIT_TEXT, bash(repo, "git commit -m 'XWIKI-1: Fix\n\nThanks @bob, see #12'")), refused(AUTOLINK_BOTH));
  assert.deepEqual(kimi(COMMIT_TEXT, bash(repo, 'ls -la')), NOTHING);
});

test('check-comment-attribution: refuses as under Claude Code', () => {
  const repo = makeRepo(SCOPED);
  assert.deepEqual(kimi(ATTRIBUTION, bash(repo, "gh issue comment 3 --body 'Done'")), refused(UNATTRIBUTED));
  assert.deepEqual(kimi(ATTRIBUTION, bash(repo, 'mvn -v')), NOTHING);
});

test('check-diff: findings refuse; advice is dropped and the skill gate skipped', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [FOO_PATH]: FOO } });
  assert.deepEqual(kimi(DIFF, bash(repo, "git commit -m 'XWIKI-1: Add Foo'")), refused(DIFF_FOO(FOO_PATH)));
  const bar = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { 'core/src/main/java/org/xwiki/foo/internal/Bar.java':
    '/*\n * GNU Lesser General Public License\n */\npackage org.xwiki.foo.internal;\n\npublic class Bar\n{\n}\n' } });
  assert.deepEqual(kimi(DIFF, bash(bar, "git commit -m '[Misc] Add Bar'")), NOTHING);
  const tests = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [TEST_PATH]: FOO_TEST } });
  assert.deepEqual(kimi(DIFF, bash(tests, "git commit -m 'XWIKI-1: Test Foo'", 'kimi-gate')), NOTHING);
});

test('check-maven-install: refuses as under Claude Code', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': `${LICENSE}<project>\n  <version>1.0-SNAPSHOT</version>\n</project>\n` } });
  git(repo, 'checkout', '-q', '-b', 'feature-deploy-bar');
  assert.deepEqual(kimi(MAVEN, bash(repo, './mvnw install')), refused(FEATURE_DEPLOY('feature-deploy-bar', repo, '1.0-SNAPSHOT')));
  assert.deepEqual(kimi(MAVEN, bash(repo, 'git status')), NOTHING);
});
