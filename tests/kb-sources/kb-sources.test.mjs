// What the KB source sync decides without the network: which pages a KB file cites, where the wiki
// keeps them, and which ones the routine must read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backlogErrors, backlogKeys, changesUrl, classify, wikiSources, diffFrom, editsSince, newPages, pageIdKey, pageKey, pinArg,
  restPaths, unpinnedSources, versionCmp }
  from '../../scripts/kb-sources.mjs';

const VIEW = 'https://dev.xwiki.org/xwiki/bin/view/';
const CONTRIB = 'https://contrib.xwiki.org/xwiki/bin/view/';

test('one page per dev.xwiki.org URL, whatever its anchor, query, slash or encoding', () => {
  assert.equal(pageKey(`${VIEW}Community/CodeStyle/JavaCodeStyle/#HDeprecation`), `${VIEW}Community/CodeStyle/JavaCodeStyle`);
  assert.equal(pageKey(`${VIEW}Community/CodeStyle/JavaCodeStyle?viewer=changes`), `${VIEW}Community/CodeStyle/JavaCodeStyle`);
  assert.equal(pageKey(`${VIEW}Community/Some+Page`), pageKey(`${VIEW}Community/Some%20Page`));
  assert.equal(pageKey('https://www.xwiki.org/xwiki/bin/view/Documentation/'), null);
  assert.equal(pageKey('https://extensions.xwiki.org/xwiki/bin/view/Extension/Component+Module'), null);
  assert.equal(pageKey(VIEW), null);
  assert.equal(pageKey(`${VIEW}Community/Bad%E0`), null);
  assert.equal(pageKey(`${CONTRIB}Main/RequestingAProject#HNaming`), `${CONTRIB}Main/RequestingAProject`);
});

test('only the dev.xwiki.org and contrib.xwiki.org pages of the sources: frontmatter list are cited', () => {
  const md = [
    '---',
    'title: T',
    'sources:',
    `  - ${VIEW}Community/Testing/JavaUnitTesting/#HBestpractices`,
    `  - ${VIEW}Community/Testing/JavaUnitTesting/#HMocking`,
    '  - https://extensions.xwiki.org/xwiki/bin/view/Extension/Component+Module',
    '  - John Ousterhout, "A Philosophy of Software Design"',
    `  - ${VIEW}Community/CodeStyle — the rules common to all languages`,
    `  - "${VIEW}Community/Quoted"`,
    `  - [Docker testing](${VIEW}Community/Testing/DockerTesting/)`,
    `  - ${CONTRIB}Main/Administration#HGitHubrepository`,
    'verify: |',
    `  curl ${VIEW}Community/ReleaseProcess`,
    '---',
    `See ${VIEW}Community/DevelopmentPractices in the body.`,
  ].join('\n');
  assert.deepEqual(wikiSources(md), [`${VIEW}Community/Testing/JavaUnitTesting`, `${VIEW}Community/CodeStyle`,
    `${VIEW}Community/Quoted`, `${VIEW}Community/Testing/DockerTesting`, `${CONTRIB}Main/Administration`]);
  assert.deepEqual(wikiSources('no frontmatter'), []);
});

test('a view URL resolves to the nested page first, then the terminal one', () => {
  assert.deepEqual(restPaths(`${VIEW}Community/CodeStyle`),
    ['spaces/Community/spaces/CodeStyle/pages/WebHome', 'spaces/Community/pages/CodeStyle']);
  assert.deepEqual(restPaths(`${VIEW}Community`), ['spaces/Community/pages/WebHome']);
  assert.deepEqual(restPaths(`${CONTRIB}Main/Committers`),
    ['spaces/Main/spaces/Committers/pages/WebHome', 'spaces/Main/pages/Committers']);
  assert.deepEqual(restPaths(pageKey(`${VIEW}Community/Some+Page`)),
    ['spaces/Community/spaces/Some%20Page/pages/WebHome', 'spaces/Community/pages/Some%20Page']);
});

test('versions compare as numbers, not strings', () => {
  assert.ok(versionCmp('10.1', '9.1') > 0);
  assert.ok(versionCmp('4.130', '4.14') > 0);
  assert.equal(versionCmp('28.1', '28.1'), 0);
});

test('a page is changed, moved, unpinned or unreachable, and a pin no file cites is unused', () => {
  const nested = 'spaces/C/spaces/A/pages/WebHome';
  const cited = new Map([['a', ['kb/x.md']], ['b', ['kb/x.md', 'kb/y.md']], ['c', ['kb/y.md']],
    ['d', ['kb/z.md']], ['e', ['kb/z.md']]]);
  const pins = { a: '9.1', b: '3.2', d: '1.1', e: '164.1', gone: '2.1' };
  const current = new Map([['a', { version: '10.1', path: nested }], ['b', { version: '3.2', path: nested }],
    ['c', { version: '1.1', path: nested }], ['d', { error: 'HTTP 403' }], ['e', { version: '1.1', path: nested }]]);
  assert.deepEqual(classify(cited, pins, current), {
    changed: [{ key: 'a', files: ['kb/x.md'], from: '9.1', to: '10.1', changes: 'a/?viewer=changes&rev1=9.1&rev2=10.1' }],
    moved: [{ key: 'e', files: ['kb/z.md'], from: '164.1', to: '1.1' }],
    unpinned: [{ key: 'c', files: ['kb/y.md'], to: '1.1' }],
    unreachable: [{ key: 'd', files: ['kb/z.md'], reason: 'HTTP 403' }],
    unusedPins: ['gone'],
  });
});

test('the wiki\'s view of the change ends with a slash for a nested page only', () => {
  assert.equal(changesUrl(`${VIEW}Community/CodeStyle`, 'spaces/Community/spaces/CodeStyle/pages/WebHome', '27.1', '28.1'),
    `${VIEW}Community/CodeStyle/?viewer=changes&rev1=27.1&rev2=28.1`);
  assert.equal(changesUrl(`${VIEW}Community/DevelopmentPractices`, 'spaces/Community/pages/DevelopmentPractices', '253.1', '264.2'),
    `${VIEW}Community/DevelopmentPractices?viewer=changes&rev1=253.1&rev2=264.2`);
});

test('the edits since a pin, newest first, with the author\'s short name', () => {
  const summaries = [
    { version: '9.1', modified: Date.UTC(2026, 0, 2), modifier: 'xwiki:XWiki.Old', comment: '' },
    { version: '10.1', modified: Date.UTC(2026, 0, 3), modifier: 'xwiki:XWiki.VincentMassol', comment: 'c1' },
    { version: '11.1', modified: Date.UTC(2026, 0, 4), modifier: 'xwiki:XWiki.surli' },
  ];
  assert.deepEqual(editsSince(summaries, '9.1'), [
    { version: '11.1', date: '2026-01-04', author: 'surli', comment: '' },
    { version: '10.1', date: '2026-01-03', author: 'VincentMassol', comment: 'c1' },
  ]);
});

test('a pin argument may name the exact version read', () => {
  assert.deepEqual(pinArg(`${VIEW}Community/CodeStyle/@27.1`), [`${VIEW}Community/CodeStyle`, '27.1']);
  assert.deepEqual(pinArg(`${VIEW}Community/CodeStyle#HComments`), [`${VIEW}Community/CodeStyle`, undefined]);
});

test('a diff starts from the version named, else from the pin; an unpinned page needs a version', () => {
  const pins = { [`${VIEW}Community/CodeStyle`]: '27.1' };
  assert.deepEqual(diffFrom(`${VIEW}Community/CodeStyle/@25.2`, pins), { key: `${VIEW}Community/CodeStyle`, from: '25.2' });
  assert.deepEqual(diffFrom(`${VIEW}Community/CodeStyle#HComments`, pins), { key: `${VIEW}Community/CodeStyle`, from: '27.1' });
  assert.deepEqual(diffFrom(`${VIEW}Community/Testing/DockerTesting/@81.1`, {}),
    { key: `${VIEW}Community/Testing/DockerTesting`, from: '81.1' });
  assert.throws(() => diffFrom(`${VIEW}Community/Testing/DockerTesting/`, pins), /not pinned.*@<version>/);
  assert.throws(() => diffFrom('https://www.xwiki.org/xwiki/bin/view/Main/', pins), /not a dev\.xwiki\.org or contrib\.xwiki\.org page/);
});

test('a cited page without a pin is reported, once per citing file', () => {
  const md = (...urls) => ['---', 'sources:', ...urls.map((u) => `  - ${u}`), '---', 'Body'].join('\n');
  const pins = { [`${VIEW}Community/Pinned`]: '3.1' };
  const files = [
    { file: 'a.md', markdown: md(`${VIEW}Community/Pinned/#HX`, `${VIEW}Community/New`, `${VIEW}Community/New#HY`) },
    { file: 'b.md', markdown: md(`${VIEW}Community/New`, 'https://www.xwiki.org/xwiki/bin/view/Documentation/') },
    { file: 'c.md', markdown: 'No frontmatter' },
  ];
  assert.deepEqual(unpinnedSources(files, pins), [
    { file: 'a.md', key: `${VIEW}Community/New` },
    { file: 'b.md', key: `${VIEW}Community/New` },
  ]);
});

test('a REST pageId names the same page as its view URL, escaped dots included', () => {
  assert.equal(pageIdKey('dev:Community.Accessibility.DevelopmentRules.WebHome'), `${VIEW}Community/Accessibility/DevelopmentRules`);
  assert.equal(pageIdKey('dev:Community.DevelopmentPractices'), `${VIEW}Community/DevelopmentPractices`);
  assert.equal(pageIdKey('dev:Community.Accessibility.DevelopmentRules.Target size exceptions.WebHome'),
    pageKey(`${VIEW}Community/Accessibility/DevelopmentRules/Target+size+exceptions/`));
  assert.equal(pageIdKey('dev:ReleasePlans.ReleasePlan18\\.10\\.0'), `${VIEW}ReleasePlans/ReleasePlan18.10.0`);
  assert.equal(pageIdKey('contrib:Main.RequestingAProject'), `${CONTRIB}Main/RequestingAProject`);
  assert.equal(pageIdKey('extensions:Extension.Some Page'), null);
});

test('a new page is a documentation page of either wiki created in the window that nothing here cites yet', () => {
  const since = Date.UTC(2026, 10, 2);
  const at = (d) => Date.UTC(2026, 10, d);
  const summaries = [
    { pageId: 'dev:Community.Accessibility.Resources.WebHome', version: '1.1', modified: at(14), modifier: 'xwiki:XWiki.VincentMassol' },
    { pageId: 'dev:Community.Accessibility.Resources.WebHome', version: '2.1', modified: at(15) },
    { pageId: 'dev:Community.Building.WebHome', version: '1.1', modified: at(3) },
    { pageId: 'dev:Community.Moved.WebHome', version: '3.2', modified: at(14) },
    { pageId: 'dev:Community.Old.WebHome', version: '1.1', modified: at(1) },
    { pageId: 'dev:Community.Translated.WebHome', version: '1.1', modified: at(4), language: 'fr' },
    { pageId: 'dev:ReleasePlans.ReleasePlan18\\.10\\.0', version: '1.1', modified: at(5) },
    { pageId: 'dev:Onboarding.NewTopic.WebHome', version: '1.1', modified: at(6), modifier: 'xwiki:XWiki.surli' },
    { pageId: 'contrib:Main.NewContribPage', version: '1.1', modified: at(7), modifier: 'xwiki:XWiki.tmortagne' },
    { pageId: 'contrib:Movies.Demo', version: '1.1', modified: at(8) },
    { pageId: 'extensions:Extension.New.WebHome', version: '1.1', modified: at(9) },
  ];
  assert.deepEqual(newPages(summaries, since, new Set([`${VIEW}Community/Building`])), [
    { key: `${VIEW}Onboarding/NewTopic`, date: '2026-11-06', author: 'surli' },
    { key: `${CONTRIB}Main/NewContribPage`, date: '2026-11-07', author: 'tmortagne' },
    { key: `${VIEW}Community/Accessibility/Resources`, date: '2026-11-14', author: 'VincentMassol' },
  ]);
});

test('a backlog URL with literal spaces names the whole page', () => {
  assert.deepEqual(backlogKeys([{ sources: [{ url: `${VIEW}Community/Accessibility/DevelopmentRules/Target size exceptions` }] }]),
    [pageKey(`${VIEW}Community/Accessibility/DevelopmentRules/Target%20size%20exceptions`)]);
});

test('a backlog the batch routine cannot use is reported', () => {
  const ok = { id: 'S01', fact: 'f', kb_target: 'kb/x.md', sources: [{ url: `${VIEW}Community/A`, version: '1.1' }],
    probe: 'q?', status: 'candidate' };
  assert.deepEqual(backlogErrors([ok, { ...ok, id: 'S02', status: 'dropped', note: 'declined in <url>' }]), []);
  assert.deepEqual(backlogErrors({}), ['not a JSON array']);
  assert.deepEqual(backlogErrors([ok, ok]), ['entry 1 (S01): duplicate id']);
  assert.deepEqual(backlogErrors([{ ...ok, status: 'done' }]), ['entry 0 (S01): a done fact needs a note']);
  assert.deepEqual(backlogErrors([{ ...ok, status: 'open', sources: [{ url: 'https://example.org/' }] }]), [
    'entry 0 (S01): sources need a dev.xwiki.org or contrib.xwiki.org url and the version read',
    'entry 0 (S01): status is not candidate, done or dropped',
  ]);
});

test('a page argument may hold literal spaces', () => {
  assert.deepEqual(pinArg(`${VIEW}Community/Accessibility/DevelopmentRules/Target size exceptions@3.1`),
    [pageKey(`${VIEW}Community/Accessibility/DevelopmentRules/Target%20size%20exceptions`), '3.1']);
});
