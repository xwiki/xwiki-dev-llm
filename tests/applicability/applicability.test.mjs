// applicability.mjs: the one reader of `applies-to` / `applies-when` and of the skill map, shared by the
// commit skill gate (refuses) and the KB pointer hooks (advise). The decisions table pins, per probe,
// which skills each consumer picks on the shipped map: it was recorded from the two maps the skill map
// replaced (scripts/skill-gates.json for the gate), so it is the proof that merging them changed nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { applies, gateRules, globSpecificity, globToRegExp, readSkillMap, SKILL_MAP }
  from '../../xwiki/scripts/applicability.mjs';
import { defaultRoot, defaultSkillsRoot, loadIndex } from '../../xwiki/scripts/kb-search.mjs';
import { editPointers } from '../../xwiki/scripts/kb-hooks.mjs';
import { gateSkills, skillsFor } from '../../xwiki/scripts/skill-gate.mjs';

test('globs: `**/` spans any depth, `*` stays within a segment', () => {
  assert.ok(globToRegExp('**/src/main/java/**/*.java').test('a/b/src/main/java/org/X.java'));
  assert.ok(globToRegExp('**/pom.xml').test('pom.xml'));
  assert.ok(!globToRegExp('**/*.java').test('X.javax'));
  assert.ok(!globToRegExp('src/*.java').test('src/a/X.java'));
  assert.ok(globSpecificity('**/*ScriptService.java') > globSpecificity('**/src/main/java/**/*.java'));
  assert.ok(globSpecificity('**/src/main/java/**/*.java') > globSpecificity('**/*.java'));
});

test('applies: globs, then added text, then the file\'s content, each only when the rule has it', () => {
  const rule = { appliesTo: ['**/*.java', '**/src/main/java/**/*.java'], appliesWhen: ['@Deprecated\\b', '^\\s*/\\*\\*'] };
  const path = 'core/src/main/java/A.java';
  assert.equal(applies(rule, 'README.md', { added: '@Deprecated' }), null);
  assert.equal(applies(rule, path), null, 'added text unknown');
  assert.equal(applies(rule, path, { added: 'void a();' }), null);
  assert.deepEqual(applies(rule, path, { added: 'x\n  @Deprecated\ny' }),
    { specificity: globSpecificity('**/src/main/java/**/*.java'), content: true, matched: '  @Deprecated' });
  assert.deepEqual(applies({ appliesTo: ['**/*.java'] }, path), { specificity: globSpecificity('**/*.java'), content: false, matched: '' });
  assert.deepEqual(applies({ appliesWhen: ['@Unstable'] }, 'any/where', { added: '@Unstable' }).specificity, 0);
  assert.equal(applies({}, path), null);
  // An uncompilable regex never matches; an uncompilable file-contains is not checked.
  assert.equal(applies({ appliesTo: ['**'], appliesWhen: ['('] }, path, { added: '(' }), null);
  const xml = { appliesTo: ['**/*.xml'], fileContains: '<xwikidoc\\b' };
  assert.equal(applies(xml, 'a.xml', { read: () => '<configuration/>' }), null);
  assert.ok(applies(xml, 'a.xml', { read: () => '<xwikidoc version="1.5">' }));
  assert.ok(applies({ ...xml, fileContains: '(' }, 'a.xml'));
  let read = 0;
  applies({ appliesTo: ['**/*.md'], fileContains: 'x' }, 'a.java', { read: () => read++ });
  assert.equal(read, 0, 'the file is read only once the path matches');
});

test('the skill map: normalized entries, gated ones as rules; missing map is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skill-map-'));
  const file = join(dir, 'skills.json');
  writeFileSync(file, JSON.stringify({
    a: { 'applies-to': '**/*.java', gate: true },
    b: { 'applies-when': ['x'], gate: { 'file-contains': '<y' } },
    c: { 'applies-to': ['**'] },
  }));
  const map = readSkillMap(file);
  assert.deepEqual(map.a, { appliesTo: ['**/*.java'], appliesWhen: [], gate: { fileContains: null } });
  assert.deepEqual(map.c.gate, null);
  assert.deepEqual(gateRules(map), [
    { skill: 'a', appliesTo: ['**/*.java'], appliesWhen: [], fileContains: null },
    { skill: 'b', appliesTo: [], appliesWhen: ['x'], fileContains: '<y' },
  ]);
  assert.deepEqual(readSkillMap(join(dir, 'none.json')), {});
  assert.equal(SKILL_MAP, '_meta/skills.json');
});

// ---- Decisions on the shipped skill map ---------------------------------------------------------

const XAR = '<?xml version="1.1"?>\n<xwikidoc version="1.5">\n<content>Hi</content>\n</xwikidoc>\n';
const TEST = 'core/src/test/java/org/xwiki/FooTest.java';
const MAIN = 'core/src/main/java/org/xwiki/Foo.java';
const TESTS = ['xwiki-increase-test-coverage', 'xwiki-test-guidelines'];
// [path, added lines, file content, skills the commit gate asks for, skills the edit hook points at]
const DECISIONS = [
  [TEST, '@Test\nvoid a() {}', '', TESTS, TESTS],
  [TEST, 'import org.junit.Test;', '', TESTS, ['xwiki-convert-tests', ...TESTS]],
  [TEST, 'MockitoComponentMockingRule mocker;', '', TESTS, ['xwiki-convert-tests', ...TESTS]],
  [TEST, '', '', TESTS, TESTS],
  ['core/src/test/resources/data.txt', 'x', '', ['xwiki-test-guidelines'], ['xwiki-test-guidelines']],
  [MAIN, '    @Deprecated\n    void old();', '', ['xwiki-legacy'], ['xwiki-legacy']],
  // xwiki-javadoc advises, never gates.
  [MAIN, '    /**\n     * Doc.\n     */', '', [], ['xwiki-javadoc']],
  [MAIN, '     * @since 1.0', '', [], ['xwiki-javadoc']],
  [MAIN, 'void neu();', '', [], []],
  ['foo-legacy/src/main/java/org/xwiki/Old.java', 'void old();', '', [], []],
  ['foo-legacy/src/main/aspect/Old.aj', 'privileged aspect X {}', '', [], []],
  ['core/src/main/aspect/Compat.aj', '@Deprecated void a();', '', ['xwiki-legacy'], ['xwiki-legacy']],
  ['core/src/main/resources/ApplicationResources.properties', 'core.a.label=A', '', ['xwiki-translations'], ['xwiki-translations']],
  ['core/src/main/resources/ApplicationResources.properties', '# comment', '', [], []],
  ['core/src/main/resources/templates/foo.vm', "$services.localization.render('a')", '', ['xwiki-translations'],
    ['xwiki-translations']],
  ['core/src/main/resources/templates/foo.vm', '#set ($a = 1)', '', [], []],
  ['foo-ui/src/main/resources/Foo/WebHome.xml', '<content>Hi</content>', XAR, ['xwiki-xar-pages'], ['xwiki-xar-pages']],
  ['foo-ui/src/main/resources/Foo/WebHome.xml', "{{translation key='a'/}}", XAR, ['xwiki-translations', 'xwiki-xar-pages'],
    ['xwiki-translations', 'xwiki-xar-pages']],
  // The gate's `file-contains` is the gate's alone: the edit hook sees an edit, not the file, and
  // points at xwiki-xar-pages for any resource XML.
  ['foo-api/src/main/resources/logback.xml', '<configuration/>', '<configuration/>\n', [], ['xwiki-xar-pages']],
  ['foo-api/src/main/resources/logback.xml', 'a=b', '<configuration/>\n', ['xwiki-translations'],
    ['xwiki-translations', 'xwiki-xar-pages']],
  ['README.md', 'Hello', '', [], []],
  ['pom.xml', '<version>1.0</version>', '', [], []],
];

const index = loadIndex(defaultRoot(), { skillsRoot: defaultSkillsRoot(), cacheDir: null });
const skills = Object.keys(index.files).filter((f) => f.startsWith('skill:'));
// The edit hook caps its skill pointers; an index where only one skill applies asks it about each.
const only = (skill) => ({ ...index, files: Object.fromEntries(Object.entries(index.files)
  .map(([f, m]) => [f, f === skill ? m : { ...m, appliesTo: [], appliesWhen: [] }])) });
const single = Object.fromEntries(skills.map((s) => [s, only(s)]));

for (const [path, added, content, gated, pointed] of DECISIONS) {
  test(`decisions: ${path} adding ${JSON.stringify(added)}`, () => {
    const files = [{ path, added: added ? added.split('\n').map((text) => ({ text })) : [] }];
    assert.deepEqual([...skillsFor(files, () => content, gateSkills()).keys()].sort(), gated, 'commit gate');
    assert.deepEqual(skills.filter((s) => editPointers(single[s], path, { added: added || null, k: 0 }).length)
      .map((s) => s.slice('skill:'.length)).sort(), pointed, 'edit hook');
  });
}

test('decisions: every skill of the map is probed, and every gated one both gates and is advised', () => {
  const map = readSkillMap(join(defaultRoot(), SKILL_MAP));
  const pointedAt = new Set(DECISIONS.flatMap((d) => d[4]));
  for (const name of Object.keys(map)) assert.ok(pointedAt.has(name), name);
  const gatedBy = new Set(DECISIONS.flatMap((d) => d[3]));
  assert.deepEqual([...gatedBy].sort(), gateRules(map).map((r) => r.skill).sort());
});
