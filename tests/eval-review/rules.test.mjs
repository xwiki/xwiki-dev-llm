// The review benchmark's pure logic (eval/review/tools/lib).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { citedRefs, issueSection, paragraphAround, pickRules, ruleBound, sectionByName, sections, slug, snapshotRules } from '../../eval/review/tools/lib/rules.mjs';

const KB = `---
title: Backward compatibility policy
summary: x
---

# Backward compatibility policy

Intro.

## Test code is not API

Test frameworks are not API.

## \`@Unstable\` annotation

New public API **must** be marked \`@Unstable\`, even on a new member of an existing type that
is already \`@Unstable\`.

\`\`\`
## not a heading (fenced)
\`\`\`

### Lifecycle

At most one release cycle.

## Deprecation

Deprecate first.
`;

test('citedRefs finds GitHub links, repo paths, bare kb paths and xwiki-org.md, with anchors', () => {
  const t = 'Add it. — [kb/conventions/versioning.md](https://github.com/xwiki/xwiki-dev-llm/blob/v2.5.16/xwiki/kb/conventions/versioning.md)\n'
    + 'see xwiki/kb/conventions/backward-compatibility.md#%60%40Unstable%60-annotation and kb/testing/strategy.md#Functional tests, '
    + 'and xwiki-org.md, instructions/xwiki-org.md#commits';
  assert.deepEqual(citedRefs(t), [
    { file: 'kb/conventions/versioning.md', section: null },
    { file: 'kb/conventions/backward-compatibility.md', section: '`@Unstable`-annotation' },
    { file: 'kb/testing/strategy.md', section: 'Functional' },
    { file: 'instructions/xwiki-org.md', section: null },
    { file: 'instructions/xwiki-org.md', section: 'commits' },
  ]);
  assert.deepEqual(citedRefs('no rule here, just Foo.md and docs/kb.md'), []);
});

test('sections splits at headings outside fences and drops the front matter', () => {
  const s = sections(KB);
  assert.deepEqual(s.map((x) => [x.level, x.heading]), [[1, 'Backward compatibility policy'], [2, 'Test code is not API'], [2, '`@Unstable` annotation'], [3, 'Lifecycle'], [2, 'Deprecation']]);
  const u = s[2].text;
  assert.match(u, /^## `@Unstable` annotation/);
  assert.match(u, /not a heading \(fenced\)/);
  assert.match(u, /### Lifecycle/, 'a section runs over its sub-sections');
  assert.doesNotMatch(u, /Deprecate first/);
  assert.doesNotMatch(s[0].text, /^title:/m);
});

test('sectionByName matches the exact heading or its GitHub slug', () => {
  assert.equal(slug('`@Unstable` annotation'), 'unstable-annotation');
  assert.equal(sectionByName(KB, '`@Unstable` annotation').heading, '`@Unstable` annotation');
  assert.equal(sectionByName(KB, 'unstable-annotation').heading, '`@Unstable` annotation');
  assert.equal(sectionByName(KB, '`@Unstable`-annotation').heading, '`@Unstable` annotation');
  assert.equal(sectionByName(KB, 'nope'), null);
});

test('paragraphAround returns the review item holding a quote, citation included', () => {
  const review = '### Automated review\n\n1. First point about something else entirely here.\n'
    + '2. `generate(Map, Map)` carries a member-level `@since` but no member-level `@Unstable`. Add it. — [kb/conventions/backward-compatibility.md](https://x/kb/conventions/backward-compatibility.md)\n'
    + '3. Third.\n';
  const p = paragraphAround(review, '`generate(Map, Map)` carries a member-level `@since` but no member-level ... Add it.');
  assert.match(p, /^2\. /);
  assert.match(p, /backward-compatibility\.md/);
  assert.equal(paragraphAround(review, 'short'), '');
  assert.equal(paragraphAround(review, 'a quote of more than thirty characters that is not in the review'), '');
});

test('pickRules resolves anchored, search-ranked and word-ranked citations, and lists uncited hits as pointers', () => {
  const files = { 'kb/conventions/backward-compatibility.md': KB, 'instructions/xwiki-org.md': '# Org\n\n## Commits\n\nThe summary line is the issue title, verbatim.\n' };
  const readFile = (rel) => files[rel] ?? null;
  // Anchored citation → that section.
  let r = pickRules({ refs: [{ file: 'kb/conventions/backward-compatibility.md', section: 'unstable-annotation' }], readFile });
  assert.deepEqual(r.rules.map((x) => x.id), ['conventions/backward-compatibility.md#`@Unstable` annotation']);
  assert.match(r.rules[0].text, /even on a new member/);
  // File-only citation → the section the search ranks best in that file.
  const hits = [
    { file: 'conventions/versioning.md', section: 'Other', score: 30, tag: '[rule]', first: 'v' },
    { file: 'conventions/backward-compatibility.md', section: 'Deprecation', score: 20, tag: '[rule]', first: 'Deprecate first.' },
    { file: 'conventions/old.md', section: 'X', score: 19, tag: '[superseded]', first: 'old' },
  ];
  r = pickRules({ refs: [{ file: 'kb/conventions/backward-compatibility.md', section: null }], readFile, searchHits: hits });
  assert.deepEqual(r.rules.map((x) => x.section), ['Deprecation']);
  assert.deepEqual(r.candidates.map((x) => x.id), ['conventions/versioning.md#Other'], 'cited and non-rule hits are not candidates');
  assert.equal(r.candidates[0].file, 'kb/conventions/versioning.md');
  assert.equal(r.candidates[0].text, undefined, 'a candidate carries no rule text');
  const two = [{ file: 'conventions/backward-compatibility.md', section: 'Test code is not API', score: 25, tag: '[rule]' }, ...hits];
  r = pickRules({ refs: [{ file: 'kb/conventions/backward-compatibility.md', section: null }], readFile, searchHits: two });
  assert.deepEqual(r.rules.map((x) => x.section), ['Test code is not API', 'Deprecation'], 'a file-only citation gives its two best sections');
  r = pickRules({ refs: [{ file: 'kb/conventions/backward-compatibility.md', section: null }], readFile, searchHits: two, perFile: 1 });
  assert.deepEqual(r.rules.map((x) => x.section), ['Test code is not API']);
  // File-only citation, no search hit in it → the section sharing the most words with the claim.
  r = pickRules({ refs: [{ file: 'instructions/xwiki-org.md', section: null }], readFile, claim: 'The summary line does not copy the issue title' });
  assert.deepEqual(r.rules.map((x) => x.id), ['instructions/xwiki-org.md#Commits']);
  // Unknown file or anchor that matches nothing and no word in common → nothing.
  r = pickRules({ refs: [{ file: 'kb/missing.md', section: null }, { file: 'instructions/xwiki-org.md', section: 'nope' }], readFile, claim: 'zzzz' });
  assert.deepEqual(r.rules, []);
  // Long sections are cut.
  r = pickRules({ refs: [{ file: 'kb/conventions/backward-compatibility.md', section: 'Deprecation' }], readFile, maxChars: 5 });
  assert.match(r.rules[0].text, /\[…\]$/);
});

test('ruleBound selects cited findings and findings argued from a convention', () => {
  assert.equal(ruleBound({ claim: 'x' }, [{ id: 'a' }]), true);
  assert.equal(ruleBound({ claim: 'Test classes should not carry @since.' }, []), true);
  assert.equal(ruleBound({ claim: 'Use a counter.', why: 'The file follows the existing convention for loggers.' }, []), true);
  assert.equal(ruleBound({ claim: 'The cache can race with the DB.', why: 'Speculative, no concrete case.' }, []), false);
});

test('snapshotRules reads a snapshot and searches it with the snapshot\'s own kb-search', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'));
  fs.mkdirSync(path.join(root, 'kb', 'conventions'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'kb', 'conventions', 'backward-compatibility.md'), KB);
  fs.writeFileSync(path.join(root, 'scripts', 'kb-search.mjs'), `
    export const loadIndex = (root) => ({ root });
    export const search = (index, q) => q.includes('Unstable') ? [{ file: 'conventions/backward-compatibility.md', section: 'Deprecation', score: 9, tag: '[rule]', first: 'Deprecate first.' }] : [];`);
  const r = await snapshotRules(root, { text: 'See kb/conventions/backward-compatibility.md#unstable-annotation', claim: 'member lacks @Unstable' });
  assert.deepEqual(r.rules.map((x) => x.section), ['`@Unstable` annotation']);
  assert.deepEqual(r.candidates.map((x) => x.id), ['conventions/backward-compatibility.md#Deprecation']);
  const none = await snapshotRules(path.join(root, 'nowhere'), { text: 'kb/conventions/backward-compatibility.md', claim: 'x' });
  assert.deepEqual(none, { rules: [], candidates: [] });
});

test('issueSection takes the pack\'s JIRA section, up to the next one', () => {
  const pack = '# Change under review\n\n## Commits\n\nabc\n\n## JIRA issues (title, description and fix versions only)\n\n### XCOMMONS-1: Race in X\n\nBug, fix versions: 18.4.9\n\n## Prior reviews\n\nnone\n';
  assert.equal(issueSection(pack), '## JIRA issues (title, description and fix versions only)\n\n### XCOMMONS-1: Race in X\n\nBug, fix versions: 18.4.9');
  assert.match(issueSection('## JIRA issues\n\n### K-1: last section\n'), /K-1: last section$/);
  assert.equal(issueSection('# Change\n\n## Commits\n'), '');
  assert.match(issueSection('## JIRA issues\n' + 'x'.repeat(50), 20), /\[…\]$/);
});
