// Whether a script still runs as a CLI when reached through a path holding a space, or through a
// symlink. The hook scripts decide with invoked-directly.mjs (real paths compared); the skill tools
// compare `import.meta.url` with `file://${process.argv[1]}`, which neither a percent-encoded space nor
// a symlink survives: they then load, do nothing and exit 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

import { AUTOLINK_BOB, BASE, NOTHING, POM, REPO, SCOPED, baseEnv, makeRepo, refused, tempDir } from './harness.mjs';

const TOOLS = join(REPO, 'xwiki', 'skills', 'xwiki-ci-check', 'tools');
const SONAR_USAGE = { status: 2, stdout: '', stderr: 'Usage: node sonar-gate.mjs <repo> [branch]\n' };
const EVIDENCE_USAGE = { status: 2, stdout: '',
  stderr: 'Usage: node evidence.mjs --build <build URL> (--test <Class#method> | --grep <regex>) [--max <n>]\n' };

function node(script, args = [], input = '', state = tempDir('state')) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: BASE, env: baseEnv(state), input, encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('skill tools: run from their real path, sonar-gate and evidence print their usage', () => {
  assert.deepEqual(node(join(TOOLS, 'sonar-gate.mjs')), SONAR_USAGE);
  assert.deepEqual(node(join(TOOLS, 'evidence.mjs')), EVIDENCE_USAGE);
});

test('skill tools: through a path holding a space, or a symlink, they silently do nothing', () => {
  const spaced = join(tempDir('cli'), 'with space');
  mkdirSync(spaced);
  copyFileSync(join(TOOLS, 'sonar-gate.mjs'), join(spaced, 'sonar-gate.mjs'));
  // CURRENT BEHAVIOUR (known bug, fixed in the CLI-entry PR): `import.meta.url` percent-encodes the space,
  // argv[1] does not, so the main block never runs.
  assert.deepEqual(node(join(spaced, 'sonar-gate.mjs')), NOTHING);
  const linked = join(tempDir('cli'), 'tools');
  symlinkSync(TOOLS, linked, 'dir');
  // CURRENT BEHAVIOUR (known bug, fixed in the CLI-entry PR): `import.meta.url` is the resolved path,
  // argv[1] the link, so the main block never runs.
  assert.deepEqual(node(join(linked, 'sonar-gate.mjs')), NOTHING);
  assert.deepEqual(node(join(linked, 'evidence.mjs')), NOTHING);
});

test('hook scripts: they run through a symlink, a path holding a space, and a copy under one', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': POM } });
  const payload = JSON.stringify({ session_id: 's', cwd: repo, tool_input: { command: "git commit -m 'X-1: Fix\n\nThanks @bob'" } });
  const parent = join(tempDir('cli'), 'linked plugin');
  mkdirSync(parent);
  symlinkSync(join(REPO, 'xwiki'), join(parent, 'xwiki'), 'dir');
  assert.deepEqual(node(join(parent, 'xwiki', 'scripts', 'check-commit-text.mjs'), [], payload), refused(AUTOLINK_BOB));
  const copy = join(tempDir('cli'), 'copied plugin', 'scripts');
  cpSync(join(REPO, 'xwiki', 'scripts'), copy, { recursive: true });
  assert.deepEqual(node(join(copy, 'check-commit-text.mjs'), [], payload), refused(AUTOLINK_BOB));
  // state-dir.mjs prints the work root through either.
  const state = tempDir('state');
  const root = { status: 0, stdout: `${join(state, 'xwiki-llm', 'work')}\n`, stderr: '' };
  assert.deepEqual(node(join(parent, 'xwiki', 'scripts', 'state-dir.mjs'), [], '', state), root);
  assert.deepEqual(node(join(copy, 'state-dir.mjs'), [], '', state), root);
});
