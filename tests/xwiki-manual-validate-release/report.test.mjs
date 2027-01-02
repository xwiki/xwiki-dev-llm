// The Manual QA Validation report: the verdict and grouping derived from report.json, the escaping
// of report.md, and a render of a whole run to HTML and Markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { derive, mdEscape, nameVersion } from '../../xwiki/skills/xwiki-manual-validate-release/tools/lib/report-model.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const TOOL = join(here, '../../xwiki/skills/xwiki-manual-validate-release/tools/report.mjs');
const FIXTURE = join(here, 'fixtures/report.json');
const id = (s) => String(s ?? '');
const run = (over) => derive(Object.assign({ product: 'XWiki', version: '17.10.2', date: '2026-12-08', issues: [] }, over), id, id);
const issue = (key, verdict, more) => Object.assign({ key, title: 'Title of ' + key, priority: 'Major', verdict, stage: 'deep', reason: 'r' }, more);

test('a blocking issue the user decided does not block leaves the version Validated', () => {
  const D = run({ verdict: 'notValidated', issues: [issue('XWIKI-23801', 'blocks', { decision: { verdict: 'does-not-block', by: 'jdoe' } })] });
  assert.equal(D.ver, true);
  assert.equal(D.verdictMismatch, true);
  assert.deepEqual(D.keysOf(D.outs), ['XWIKI-23801']);
});

test('a doubt the user decided blocks makes it Not validated, whatever report.json says', () => {
  const D = run({ verdict: 'validated', issues: [issue('XWIKI-23655', 'doubt', { decision: { verdict: 'blocks', by: 'jdoe' } }), issue('XWIKI-23710', 'no', { stage: 'triage' })] });
  assert.equal(D.ver, false);
  assert.equal(D.verdictMismatch, true);
  assert.deepEqual(D.keysOf(D.blocks), ['XWIKI-23655']);
});

test('no verdict in report.json is no mismatch', () => {
  assert.equal(run({ issues: [issue('XWIKI-1', 'no')] }).verdictMismatch, false);
});

test('a "possibly" never read in full, or an unknown verdict, is to decide, not dropped', () => {
  const D = run({ issues: [issue('XCOMMONS-3301', 'possibly', { stage: 'triage' }), issue('XWIKI-2', undefined), issue('XWIKI-3', 'no', { stage: 'triage' })] });
  assert.deepEqual(D.keysOf(D.dec).sort(), ['XCOMMONS-3301', 'XWIKI-2']);
  assert.deepEqual(D.keysOf(D.possibles), ['XCOMMONS-3301']);
  assert.equal(D.label(D.possibles[0]), 'Not read in full');
  assert.match(D.ask, /never read in full/);
  const read = D.stages.find((s) => s.label.startsWith('Read in full'));
  assert.ok(!read.keys.includes('XCOMMONS-3301'));
  assert.ok(D.stages.some((s) => s.keys && s.keys.includes('XCOMMONS-3301') && /never read/.test(s.label)));
  assert.equal(D.ver, true);
});

test('a priority outside JIRA\'s five, or none, is counted under Other and sorted last', () => {
  const D = run({ issues: [issue('XRENDERING-812', 'doubt', { priority: 'To be reviewed' }), issue('XWIKI-9', 'doubt', { priority: undefined }), issue('XWIKI-5', 'doubt', { priority: 'Trivial' })] });
  assert.deepEqual(D.pri.map((x) => x[0]), ['Trivial', 'Other']);
  assert.deepEqual(D.pri[1][1].sort(), ['XRENDERING-812', 'XWIKI-9']);
  assert.equal(D.keysOf(D.dec)[0], 'XWIKI-5');
});

test('the LTS line shows only for a Validated N.10.x', () => {
  const lts = '17.4.x and 16.10.x can get their last release';
  assert.equal(run({ lts, version: '17.10.2' }).showLts, true);
  assert.equal(run({ lts, version: '17.4.5' }).showLts, false);
  assert.equal(run({ lts, version: '17.10.0-rc-1' }).showLts, false);
  assert.equal(run({ lts, version: '17.10.2', issues: [issue('XWIKI-1', 'blocks')] }).showLts, false);
  assert.equal(run({ lts: null, version: '17.10.2' }).showLts, false);
});

test('a decided does-not-block keeps its decision and who made it, and is listed first', () => {
  const D = run({ issues: [issue('XWIKI-7', 'no', { stage: 'triage', priority: 'Blocker' }), issue('XWIKI-23801', 'blocks', { decision: { verdict: 'does-not-block', by: 'jdoe' } })] });
  assert.equal(D.decided(D.outSorted[0]), 'Decided: does-not-block by jdoe (model: blocks)');
  assert.equal(D.decided(D.outSorted[1]), '');
});

test('tokens with no count add nothing', () => {
  assert.equal(run({ tokens: [{ role: 'triage', n: 1200 }, { role: 'deep' }, null] }).tokens, 1200);
});

test('only an https release-note link is linked', () => {
  const url = (u) => run({ releaseNote: { url: u } }).rnUrl;
  assert.equal(url('https://www.xwiki.org/xwiki/bin/view/ReleaseNotes/Data/XWiki/17.10.2/'), 'https://www.xwiki.org/xwiki/bin/view/ReleaseNotes/Data/XWiki/17.10.2/');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'http://www.xwiki.org/', 'data:text/html,<script>', '//evil.example/', 'not a url']) assert.equal(url(bad), null, bad);
});

test('"X" becomes the version where it names one, in any case', () => {
  const r = nameVersion({ version: '17.10.2', issues: [{ reason: 'Affects X. In X the X-ray view breaks; X\'s editor', affects: 'X and later' }] });
  assert.equal(r.issues[0].reason, 'Affects 17.10.2. In 17.10.2 the X-ray view breaks; 17.10.2\'s editor');
  assert.equal(r.issues[0].affects, '17.10.2 and later');
});

test('Markdown escaping: no list, heading, quote, code block or strike from issue text', () => {
  assert.equal(mdEscape('- not sure'), '\\- not sure');
  assert.equal(mdEscape('+ layout only'), '\\+ layout only');
  assert.equal(mdEscape('1. Unclear'), '1\\. Unclear');
  assert.equal(mdEscape('2) Unclear'), '2\\) Unclear');
  assert.equal(mdEscape('# Steps'), '\\# Steps');
  assert.equal(mdEscape('> quoted'), '\\> quoted');
  assert.equal(mdEscape('    indented code'), 'indented code');
  assert.equal(mdEscape('---'), '\\---');
  assert.equal(mdEscape('was ~~fixed~~'), 'was \\~\\~fixed\\~\\~');
  assert.equal(mdEscape('a\n- b'), 'a - b');
  assert.equal(mdEscape('17.10.2 and -1'), '17.10.2 and -1');
  assert.equal(mdEscape('</script><img src=x onerror=alert(1)>'), '\\</script\\>\\<img src=x onerror=alert(1)\\>');
});

test('derive can be given to the page by its source', () => {
  const src = derive.toString();
  assert.ok(!src.includes('`'), 'no template literal');
  const D = new Function(src + '; return derive;')()({ version: '1.10.0', issues: [{ key: 'XWIKI-1', verdict: 'blocks' }] }, id, id);
  assert.equal(D.ver, false);
});

test('a run renders to HTML and Markdown without Chrome, issue text kept as text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-report-test-'));
  try {
    copyFileSync(FIXTURE, join(dir, 'report.json'));
    const p = spawnSync(process.execPath, [TOOL, dir, '--no-pdf'], { encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    assert.match(p.stderr, /report\.json says "notValidated"/);
    assert.ok(!existsSync(join(dir, 'report.pdf')));
    const html = readFileSync(join(dir, 'report.html'), 'utf8');
    const md = readFileSync(join(dir, 'report.md'), 'utf8');
    assert.ok(!/<img src=x|<\/script><img/i.test(html), 'hostile title escaped in the page');
    // Every inline script of the page compiles, derive's injected source included.
    const scripts = [...html.matchAll(/<script data-own>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.some((s) => s.includes('function derive(')));
    for (const s of scripts) new Script(s);
    assert.match(md, /\*\*Proposed verdict: Validated\*\*/);
    assert.match(md, /### Not read in full: \[XCOMMONS-3301\]/);
    assert.match(md, /\*\*Decided: does-not-block by jdoe \(model: blocks\)\*\*/);
    assert.match(md, /^\| Other \|/m);
    assert.match(md, /^\\- not sure the \\<b\\>LDAP\\<\/b\\>/m);
    assert.match(md, /^> \\# Steps 1\. log in \\> twice \\~\\~fails\\~\\~$/m);
    assert.match(md, /\*\*LTS branches\*\*/);
    assert.match(md, /Total cost\*\*: 460,500 tokens/);
    assert.match(md, /^## Ruled out: 3 issues/m);
    assert.ok(!/(^|[^\\])<img/m.test(md), 'no raw tag in report.md');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a non-https release note is shown as text, and no status means no empty row', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-report-test-'));
  try {
    const r = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    delete r.verdict;
    r.releaseNote = { url: 'javascript:alert(1)' };
    r.issues = r.issues.filter((i) => i.key === 'XWIKI-23710');
    writeFileSync(join(dir, 'report.json'), JSON.stringify(r));
    const p = spawnSync(process.execPath, [TOOL, dir, '--no-pdf'], { encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    assert.equal(p.stderr, '');
    const md = readFileSync(join(dir, 'report.md'), 'utf8');
    assert.ok(!md.includes('](javascript'));
    assert.match(md, /^# XWiki 17\.10\.2 QA validation$/m);
    assert.match(md, /^- \*\*Release note\*\*: javascript:alert\(1\)$/m);
    assert.match(md, /^## Ruled out: 1 issue \(0 read in full\)$/m);
    assert.ok(!readFileSync(join(dir, 'report.html'), 'utf8').includes('href="javascript'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
