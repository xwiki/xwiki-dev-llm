// docpages.py lint: the rules tied to the Technical ID, and the summary's leading pronoun. A topic
// page's first sentence no longer has to link its extension (the DocGuide dropped that rule), while an Administrator page of a non-bundled
// extension must carry a Technical ID, which displays the bar naming that extension (DocApp 1.22+).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = join(dirname(fileURLToPath(import.meta.url)),
  '../../xwiki/skills/xwiki-doc-writing/tools/docpages.py');

function lint(pages) {
  const dir = mkdtempSync(join(tmpdir(), 'docpages-'));
  writeFileSync(join(dir, 'pages.py'), `ALL = ${JSON.stringify(pages)}\n`);
  const run = spawnSync('python3', [TOOL, 'lint'], { cwd: dir, encoding: 'utf8' });
  return run.stdout.split('\n').filter((l) => l.startsWith(' - ')).map((l) => l.slice(3));
}

function page(space, fields = {}) {
  return {
    space, page: 'WebHome', title: 'S3 Blob Store', type: 'explanation', target: 'administrator',
    summary: 'Store attachments and deleted pages in an S3-compatible object store.',
    content: 'The S3 blob store keeps attachments in an object store.', ...fields,
  };
}

const technicalId = (problems) => problems.filter((p) => p.includes('Technical ID'));

test('a topic page whose first sentence does not link its extension is accepted', () => {
  const problems = lint([page(['documentation', 'extensions', 'admin', 's3-blob-store'],
    { ext: 'xwiki:org.xwiki.contrib:s3-blob-store' })]);
  assert.deepEqual(problems.filter((p) => p.includes('first sentence')), []);
  assert.deepEqual(technicalId(problems), []);
});

test('an Administrator page of a non-bundled extension without a Technical ID is reported', () => {
  const problems = lint([page(['documentation', 'extensions', 'admin', 's3-blob-store'])]);
  assert.equal(technicalId(problems).length, 1);
  assert.match(technicalId(problems)[0], /^documentation\.extensions\.admin\.s3-blob-store\.WebHome: /);
});

test('a page without a Technical ID elsewhere than the Administrator pages of non-bundled extensions is accepted',
  () => {
    const problems = lint([
      page(['documentation', 'xs', 'admin', 'group']),
      page(['documentation', 'extensions', 'user', 's3-blob-store'], { target: 'user' }),
    ]);
    assert.deepEqual(technicalId(problems), []);
  });

test('a summary starting with a pronoun pointing back at the title is reported', () => {
  const summaries = (s) => lint([page(['documentation', 'xs', 'admin', 'group'], { summary: s })])
    .filter((p) => p.includes('pronoun'));
  assert.equal(summaries('Its highlighting style and the largest attachment it accepts as source.').length, 1);
  assert.equal(summaries('Their order decides which one wins.').length, 1);
  assert.deepEqual(summaries('Items of the list keep their order.'), []);
});

// A troubleshooting page (DocApp 1.23.0+) keeps its body in a TroubleshootingClass object, the sheet adding the
// Cause and Solution headings and hiding the page content.
const troubleshooting = (fields = {}, t = {}) => page(['documentation', 'xs', 'admin', 'tomcat-cache'], {
  title: 'Maximum Cache Size Exceeded', content: '', ...fields,
  troubleshooting: {
    symptom: 'Tomcat logs a warning about its static resource cache.',
    cause: 'The cache is too small for the static resources of XWiki.',
    solution: 'Raise ##cacheMaxSize## in ##context.xml##.', ...t,
  },
});
const ts = (problems) => problems.filter((p) => p.includes('troubleshooting') || p.includes('Explanation'));

test('a troubleshooting page with its fields filled and no content is accepted', () => {
  assert.deepEqual(ts(lint([troubleshooting()])), []);
});

test('a troubleshooting page with content, another type or an empty cause is reported', () => {
  assert.match(ts(lint([troubleshooting({ content: 'Left over.' })]))[0], /content: it is not displayed/);
  assert.match(ts(lint([troubleshooting({ type: 'howto' })]))[0], /is an Explanation, not 'howto'/);
  assert.match(ts(lint([troubleshooting({}, { cause: ' ' })]))[0], /cause is empty/);
  assert.match(ts(lint([troubleshooting({}, { symptom: '' })]))[0], /symptom is empty/);
});

test('a level 1-3 heading in a troubleshooting field is reported, a level 4 one is accepted', () => {
  assert.match(ts(lint([troubleshooting({}, { solution: '=== Solution ===\n\nRaise it.' })]))[0],
    /solution has a level 1-3 heading/);
  assert.deepEqual(ts(lint([troubleshooting({}, { solution: '==== On Linux ====\n\nRaise it.' })])), []);
});

test('a heading-like line inside a code block of a troubleshooting field is not reported', () => {
  const solution = 'Set it:\n\n{{code language="none"}}\n== not a heading\n{{/code}}';
  assert.deepEqual(ts(lint([troubleshooting({}, { solution })])), []);
});

test('a troubleshooting page gets no "explanation shows nothing" advisory', () => {
  assert.deepEqual(lint([troubleshooting()]).filter((p) => p.includes('shows nothing')), []);
});

test('a body object given empty or next to another one is reported', () => {
  const empty = page(['documentation', 'xs', 'admin', 'tomcat-cache'], { content: '', troubleshooting: {} });
  assert.match(lint([empty]).join('\n'), /troubleshooting given but empty/);
  const both = troubleshooting({ macro: { description: 'A box.' } });
  assert.match(lint([both]).join('\n'), /macro and troubleshooting both given/);
});

test('the troubleshooting fields are linted like the content', () => {
  const problems = lint([troubleshooting({}, { solution: 'Raise it with {{code}}cacheMaxSize{{/code}}.' })]);
  assert.equal(problems.filter((p) => p.includes('inline code macro')).length, 1);
});

test('a version macro without content is reported, one with content or shown as an example is accepted', () => {
  const version = (content) => lint([page(['documentation', 'xs', 'admin', 'group'], { content })])
    .filter((p) => p.includes('version macro without content'));
  assert.equal(version('|Foo {{version since="18.4.2"/}}|Bar').length, 1);
  assert.equal(version('{{version since="18.4.2"}}{{/version}}').length, 1);
  assert.deepEqual(version('|{{version since="18.4.2"}}Foo{{/version}}|Bar'), []);
  assert.deepEqual(version('Write ##~{{version since="18.4.2"/}}##.'), []);
  assert.deepEqual(version('{{code language="none"}}\n{{version since="18.4.2"/}}\n{{/code}}'), []);
});

test('an image shown from another page is accepted, one missing from this page is reported', () => {
  const undeclared = (reference) => lint([page(['documentation', 'xs', 'admin', 'group'],
    { content: `{{image reference="${reference}" size="large" alt="A group"/}}` })])
    .filter((p) => p.includes('referenced but not declared'));
  assert.deepEqual(undeclared('other-page.WebHome@group.png'), []);
  assert.equal(undeclared('group.png').length, 1);
});
