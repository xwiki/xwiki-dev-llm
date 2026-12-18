// The metadata step's driver, end to end on a temporary KB, with a stub `claude` on PATH: which topics
// call the model, which parts of a sidecar a run keeps, and what a failed call leaves behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), '../../scripts/kb-pipeline/gen-metadata.mjs');

// Answers with one question per section and file, tagged FAKE_TAG; logs each call; FAKE_FAIL fails it.
const STUB = `#!/usr/bin/env node
const fs = require('fs');
const input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.FAKE_LOG, 'CALL\\n');
if (process.env.FAKE_FAIL) process.exit(1);
const tag = process.env.FAKE_TAG;
const heads = [...input.split('Sections, in order:')[1].split('Other files of the knowledge base:')[0].matchAll(/^- (.+)$/gm)].map((m) => m[1]);
console.log(JSON.stringify({ total_cost_usd: 0, structured_output: {
  file: { questions: [process.env.FAKE_NOHEAD ? 'summary' : tag + ' file'], aliases: [] },
  sections: heads.map((h) => ({ heading: h, questions: [process.env.FAKE_NOHEAD ? tag : tag + ' ' + h], aliases: [] })),
  related: [], applies_to: [] } }));
`;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'gen-meta-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'claude'), STUB);
  chmodSync(join(dir, 'bin', 'claude'), 0o755);
  mkdirSync(join(dir, 'kb', 'conventions'), { recursive: true });
  writeFileSync(join(dir, 'log'), '');
  const topic = join(dir, 'kb', 'conventions', 'logging.md');
  const sidecar = join(dir, 'kb', '_meta', 'conventions', 'logging.json');
  let stderr = '';
  const git = (...a) => spawnSync('git', a, { cwd: join(dir, 'kb'), stdio: 'ignore' });
  return {
    get stderr() { return stderr; },
    // Commits the KB, so a later run finds the old text of a changed section in git.
    commit: () => {
      git('init', '-q');
      git('add', '.');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'kb');
    },
    write: (summary, body) => writeFileSync(topic, `---\ntitle: Logging\nsummary: ${summary}\n---\n\n# Logging\n\n${body}\n`),
    run: (tag, env = {}) => {
      writeFileSync(join(dir, 'log'), '');
      const r = spawnSync('node', [script, '--root', join(dir, 'kb')], { encoding: 'utf8',
        env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_LOG: join(dir, 'log'), FAKE_TAG: tag, ...env } });
      const calls = readFileSync(join(dir, 'log'), 'utf8').split('\n').filter(Boolean).length;
      stderr = r.stderr;
      return { status: r.status, calls };
    },
    raw: () => readFileSync(sidecar, 'utf8'),
    json: () => JSON.parse(readFileSync(sidecar, 'utf8')),
    setRaw: (o) => writeFileSync(sidecar, JSON.stringify(o)),
  };
}

const LEVELS = '## Levels\n\nUse info.';
const FORMAT = '## Format\n\nOne line.';
const questions = (j) => [j.file.questions[0], ...Object.entries(j.sections).map(([h, s]) => `${h}=${s.questions[0]}`)];

test('generate: no model call when nothing changed; reordering, deleting or reflowing sections keeps them', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n${FORMAT}`);
  assert.deepEqual(k.run('g1'), { status: 0, calls: 1 });
  assert.deepEqual(questions(k.json()), ['g1 file', 'Levels=g1 Levels', 'Format=g1 Format']);
  assert.deepEqual(k.run('g2'), { status: 0, calls: 0 });
  k.write('About logs.', `${FORMAT}\n\n${LEVELS}`);
  assert.deepEqual(k.run('g3'), { status: 0, calls: 0 });
  k.write('About logs.', `${FORMAT}\n\n\n\n`);
  assert.deepEqual(k.run('g4'), { status: 0, calls: 0 });
  assert.deepEqual(questions(k.json()), ['g1 file', 'Format=g1 Format']);
});

test('generate: a summary edit adds to the file part only, a section edit to that section only, keeping theirs', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n${FORMAT}`);
  k.run('g1');
  k.write('About logging.', `${LEVELS}\n\n${FORMAT}`);
  assert.deepEqual(k.run('g2'), { status: 0, calls: 1 });
  assert.deepEqual(k.json().file.questions, ['g1 file', 'g2 file']);
  assert.deepEqual(k.json().sections.Levels.questions, ['g1 Levels']);
  k.write('About logging.', `${LEVELS}\n\n## Format\n\nTwo lines.`);
  assert.deepEqual(k.run('g3'), { status: 0, calls: 1 });
  assert.deepEqual(k.json().file.questions, ['g1 file', 'g2 file']);
  assert.deepEqual(k.json().sections.Format.questions, ['g1 Format', 'g3 Format']);
});

test('generate: a section that only lost sentences keeps its metadata with no model call, and says so', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n## Format\n\nOne line. No colors.`);
  k.run('g1');
  k.commit();
  const before = k.json().sections.Format;
  k.write('About logs.', `${LEVELS}\n\n## Format\n\nOne\nline.`);
  assert.deepEqual(k.run('g2'), { status: 0, calls: 0 });
  assert.deepEqual(k.json().sections.Format, before);
  assert.match(k.stderr, /note conventions\/logging\.md#Format: questions kept, 1 sentence\(s\) removed/);
  // The hash is renewed: the sidecar is current, a rerun has nothing to do.
  assert.deepEqual(k.run('g3'), { status: 0, calls: 0 });
  assert.equal(k.stderr, '');
});

test('generate: a section that gained and lost sentences adds to its metadata and notes the removed ones', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n## Format\n\nOne line. No colors.`);
  k.run('g1');
  k.commit();
  k.write('About logs.', `${LEVELS}\n\n## Format\n\nOne line. Plain text.`);
  assert.deepEqual(k.run('g2'), { status: 0, calls: 1 });
  assert.deepEqual(k.json().sections.Format.questions, ['g1 Format', 'g2 Format']);
  assert.match(k.stderr, /note conventions\/logging\.md#Format: questions kept, 1 sentence\(s\) removed/);
});

test('generate: an addition past a section\'s maximum is not added, exits 2 with a CAP line, sidecar written', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n${FORMAT}`);
  k.run('g1');
  const full = ['one line', 'log format', 'line layout', 'message shape'];
  const j = k.json();
  k.setRaw({ ...j, sections: { ...j.sections, Format: { questions: full, aliases: [] } } });
  k.write('About logs.', `${LEVELS}\n\n## Format\n\nTwo lines.`);
  assert.deepEqual(k.run('g2'), { status: 2, calls: 1 });
  assert.deepEqual(k.json().sections.Format.questions, full);
  assert.match(k.stderr,
    /CAP conventions\/logging\.md#Format: "g2 Format" not added \(question\(s\) at its maximum of 4\)/);
  assert.deepEqual(k.run('g3'), { status: 0, calls: 0 });
});

test('generate: a failed model call leaves the sidecar byte-identical and exits 1', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n${FORMAT}`);
  k.run('g1');
  const before = k.raw();
  k.write('About logs.', `${LEVELS}\n\n## Format\n\nTwo lines.`);
  assert.deepEqual(k.run('g2', { FAKE_FAIL: '1' }), { status: 1, calls: 2 });
  assert.equal(k.raw(), before);
});

test('generate: a current sidecar without hashes gets them, its generated text untouched, no model call', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n${FORMAT}`);
  k.run('g1');
  const { section_hashes: sections, file_hash: file, ...unhashed } = k.json();
  k.setRaw(unhashed);
  assert.deepEqual(k.run('g2'), { status: 0, calls: 0 });
  assert.deepEqual(k.json(), { ...unhashed, file_hash: file, section_hashes: sections });
});

test('generate: a previous question no section finds anymore exits 2 with a RANK line, sidecar written', () => {
  const k = setup();
  k.write('About logs.', `${LEVELS}\n\n${FORMAT}`);
  k.run('g1');
  const j = k.json();
  k.setRaw({ ...j, sections: { ...j.sections, Format: { questions: ['zebra'], aliases: [] } } });
  // A renamed heading: its questions go to the model to place, and this one is placed nowhere.
  k.write('About logs.', `${LEVELS}\n\n## Layout\n\nOne line.`);
  assert.deepEqual(k.run('g2'), { status: 2, calls: 1 });
  assert.match(k.stderr, /RANK conventions\/logging\.md#Format: "zebra" heading gone → gone \(dropped\)/);
  assert.deepEqual(k.json().sections.Layout.questions, ['g2 Layout']);
  // The sidecar is current now: a rerun calls nothing and shows nothing, which is why RANK has its own code.
  assert.deepEqual(k.run('g3'), { status: 0, calls: 0 });
});
