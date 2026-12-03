// Building a batch's plan from the checker and verifier outputs: what is mechanical is done, what needs
// judgment is asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, cleanTitle, parseShas, rewriteKeys, SPILL_TITLE, spillComments } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/plan-builder.mjs';
import { escapeMarkup } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/jira-markup.mjs';
import { JIRA_TEXT_LIMIT, validatePlan } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/plan.mjs';

const OLD = 'a'.repeat(40);
const SHA = 'b'.repeat(40);
const shas = { 'xwiki-platform': SHA };
const gh = (sha, line) => `https://github.com/xwiki/xwiki-platform/blob/${sha}/m/FooIT.java#L${line}`;
const readLines = (repo, sha) => (sha === OLD ? ['a', 'b'] : ['x', 'a', 'b']);
const page = name => `https://test.xwiki.org/xwiki/bin/view/S/${encodeURIComponent(name)}`;
const candidates = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'X'].map(n => ({ ref: `S.${n}`, title: `${n} [Since 9.0]`, url: page(n) }));
const proof = [{ regression: 'save lost', method: 'FooIT#save', assertion: 'assertTrue(saved)', url: gh(SHA, 2) }];
const groupText = `The manual tests are here:\n* [A|${page('A')}]\n* [B|${page('B')}]\n\nh3. Missing automated coverage\n* a`;
const checks = [
  { ref: 'S.A', verdict: 'NOT_COVERED', action: 'create', mergeGroup: 'g', jiraSummary: 'Add automated tests for "A" and "B"', jiraDescription: groupText },
  { ref: 'S.B', verdict: 'PARTIALLY_COVERED', action: 'create', mergeGroup: 'g', jiraSummary: 'Add automated tests for "A" and "B"', jiraDescription: groupText },
  { ref: 'S.C', verdict: 'NOT_COVERED', action: 'extend', extendKind: 'rewrite', extendKey: 'XWIKI-1', extendSummary: 'Add automated tests for "X" and "C"', extendText: 'h4. C\n* check c' },
  { ref: 'S.D', verdict: 'NOT_COVERED', action: 'extend', extendKind: 'rewrite', extendKey: 'XWIKI-1', extendSummary: 'Add automated tests for "X" and "D"', extendText: 'h4. D\n* check d' },
  { ref: 'S.E', verdict: 'PARTIALLY_COVERED', action: 'extend', extendKind: 'comment', extendKey: 'XWIKI-2', extendText: '* also check e' },
  { ref: 'S.F', verdict: 'FULLY_COVERED', action: 'none', proof, staleExpected: 'the button is now "Save"' },
  { ref: 'S.G', verdict: 'NOT_AUTOMATABLE', action: 'none', notAutomatableReason: 'needs a human eye' },
  { ref: 'S.H', verdict: 'OBSOLETE', action: 'none', obsolete: { feature: 'Message Stream', removedBy: 'the forum vote https://forum.xwiki.org/t/1' } },
  // The checker re-run on G after the verifier disagreed: its gap replaces the first entry.
  { ref: 'S.G', verdict: 'PARTIALLY_COVERED', action: 'create', jiraSummary: 'Add automated test for "G"', jiraDescription: `The manual test is here: [G|${page('G')}]` },
];
const verifications = [
  { ref: 'S.F', claim: 'covered', verdict: 'agree', reason: 'FooIT#save fails on it' },
  { ref: 'S.G', claim: 'not-automatable', verdict: 'disagree', reason: 'a screenshot diff can observe it.', missing: 'compare the rendering' },
  { ref: 'S.H', claim: 'obsolete', verdict: 'agree', reason: 'removed from XWiki Standard by the vote' },
];
const original = `The manual test is here: [X|${page('X')}]\n\nh3. Existing automated coverage\n* [FooIT|${gh(OLD, 2)}]: a\n\n` +
  'h3. Missing automated coverage\n* x\n\nSuggested location: {{FooIT}} (it)\n\n_Found by reviewing._';
const originals = { 'XWIKI-1': { summary: 'Add automated test for "X"', description: original, resolution: null } };
const overrides = { fields: { XWIKI: { affects: '1.0', components: ['Development Issues only'] } }, summaries: { 'XWIKI-1': 'Add automated tests for "X", "C" and "D"' } };
const build = more => buildPlan({ checks, verifications, candidates, overrides, originals, shas, date: '2026-12-02', readLines, ...more });

test('a valid plan: one create per merge group, one rewrite per issue, comments and verified statuses', () => {
  const { plan, errors, problems, repinned } = build();
  assert.deepEqual([errors, problems, repinned], [[], [], { kept: 0, moved: 1 }]);
  assert.deepEqual(validatePlan(plan), []);
  assert.deepEqual(plan.jira.map(x => `${x.id} ${x.action} ${x.refs.join(',')}`),
    ['n1 create S.A,S.B', 'n2 create S.G', 'e1 rewrite S.C,S.D', 'c1 comment S.E']);
  const rewrite = plan.jira[2];
  assert.equal(rewrite.summary, overrides.summaries['XWIKI-1']);
  assert.equal(rewrite.original.description, original);
  assert.equal(rewrite.description, `The manual tests are here:\n* [X|${page('X')}]\n* [C|${page('C')}]\n* [D|${page('D')}]\n\n` +
    `h3. Existing automated coverage\n* [FooIT|${gh(SHA, 3)}]: a\n\nh3. Missing automated coverage\n* x\n\n` +
    'h4. C\n* check c\n\nh4. D\n* check d\n\nSuggested location: {{FooIT}} (it)\n\n_Found by reviewing._');
  assert.equal(plan.jira[3].body, `This also covers the manual test [E|${page('E')}].\n\n* also check e`);
  assert.deepEqual(plan.disagreements, [{ ref: 'S.G', checker: 'not-automatable', verifier: 'a screenshot diff can observe it. Missing: compare the rendering' }]);
  const status = Object.fromEntries(plan.status.map(s => [s.ref.slice(2), s]));
  assert.deepEqual([status.A.jira, status.C.jira, status.E.jira, status.G.jira], [['@n1'], ['XWIKI-1'], ['XWIKI-2'], ['@n2']]);
  assert.deepEqual(status.F.notes, ['Expected result to update by the QA team: the button is now "Save".']);
  assert.deepEqual([status.F.status, status.F.tests, status.F.verifier.verdict], ['Automated', [gh(SHA, 2)], 'agree']);
  assert.equal(status.H.status, undefined);
  assert.match(status.H.notes[0], /^Proposed as obsolete: Message Stream was removed by the forum vote/);
});

test('what needs judgment is asked for, not picked', () => {
  const { errors } = build({ overrides: {} });
  assert.ok(errors.some(e => e.includes('fields.XWIKI')), errors.join(' | '));
  assert.ok(errors.some(e => e.includes('summaries["XWIKI-1"]') && e.includes('"Add automated tests for "X" and "C""')), errors.join(' | '));
  // One extend proposes its own summary.
  assert.deepEqual(build({ checks: checks.filter(e => e.ref !== 'S.D'), overrides: { fields: overrides.fields } }).errors, []);
});

test('inconsistent or unverified inputs are errors', () => {
  const bad = [
    { ...checks[0], jiraDescription: `${groupText}\n* more` },
    checks[1],
    { ...checks[2], extendText: 'Summary: x\nh4. C' },
    { ref: 'S.F', verdict: 'FULLY_COVERED', action: 'none', proof },
    { ref: 'S.G', verdict: 'NOT_AUTOMATABLE', action: 'none', notAutomatableReason: 'r' },
    { ref: 'S.E', verdict: 'NOT_COVERED', action: 'none' },
    { ref: 'S.H', verdict: 'NOT_AUTOMATABLE', action: 'none' },
    { ref: 'S.X', verdict: 'FULLY_COVERED', action: 'close', proof, close: { key: 'XWIKI-1', resolution: 'Invalid' } },
  ];
  const { errors } = build({ checks: bad, verifications: [...verifications.slice(1), { ref: 'S.X', claim: 'close', verdict: 'agree', reason: 'r' }] });
  for (const expected of ['merge group g', 'h4. section only', 'no verifier verdict', 'disagrees', 'needs action create or extend',
    'S.H: its not-automatable claim has no verifier verdict (the verifier judged "obsolete")', 'needs notAutomatableReason', 'also extends it']) {
    assert.ok(errors.some(e => e.includes(expected)), `${expected} in ${errors.join(' | ')}`);
  }
});

test('rebuilding from the applied text, escaped or with CRLF line ends, drops the rewrite and keeps the status', () => {
  const withMacro = checks.map(e => (e.ref === 'S.D' ? { ...e, extendText: 'h4. D\n* insert {{info}}' } : e));
  const first = build({ checks: withMacro }).plan.jira[2];
  const applied = { summary: first.summary, description: escapeMarkup(first.description), resolution: null };
  assert.notEqual(applied.description, first.description);
  for (const description of [applied.description, applied.description.replace(/\n/g, '\r\n')]) {
    const { plan, errors } = build({ checks: withMacro, originals: { 'XWIKI-1': { ...applied, description } }, overrides: { fields: overrides.fields } });
    assert.deepEqual(errors, []);
    assert.ok(!plan.jira.some(x => x.action === 'rewrite'));
  }
  const { plan } = build({ checks: withMacro, originals: { 'XWIKI-1': applied }, overrides: { fields: overrides.fields } });
  assert.deepEqual(plan.status.find(s => s.ref === 'S.C').jira, ['XWIKI-1']);
});

test('links join an existing list; without a location line the sections go before the footer', () => {
  const text = `The manual tests are here:\n* [X|${page('X')}]\n* [Y|${page('Y')}]\n\nh3. Missing automated coverage\n* x\n\n_Found by reviewing._`;
  const { plan } = build({ checks: [checks[2]], originals: { 'XWIKI-1': { summary: 's', description: text, resolution: null } } });
  assert.equal(plan.jira[0].description, `The manual tests are here:\n* [X|${page('X')}]\n* [Y|${page('Y')}]\n* [C|${page('C')}]\n\n` +
    'h3. Missing automated coverage\n* x\n\nh4. C\n* check c\n\n_Found by reviewing._');
  const resolved = build({ checks: [checks[2]], originals: { 'XWIKI-1': { summary: 's', description: text, resolution: 'Fixed' } } });
  assert.ok(resolved.errors.some(e => e.includes('resolved')));
});

test('a link pinned by hand in the overrides replaces the inherited one before re-pinning', () => {
  const pinned = gh(SHA, 9);
  const { plan, problems } = build({ overrides: { ...overrides, pins: { [gh(OLD, 2)]: pinned } } });
  assert.deepEqual(problems, []);
  assert.ok(plan.jira[2].description.includes(`[FooIT|${pinned}]`));
});

test('a rewrite over JIRA\'s limit keeps the links in the description and moves the added sections to comments', () => {
  const long = n => `h4. ${n}\n${'* check that the macro is inserted with its parameters\n'.repeat(400).trimEnd()}`;
  const big = checks.map(e => (e.ref === 'S.C' || e.ref === 'S.D' ? { ...e, extendText: long(e.ref.slice(2)) } : e));
  const { plan, errors, problems } = build({ checks: big });
  assert.deepEqual([errors, problems], [[], []]);
  assert.deepEqual(validatePlan(plan), []);
  const items = plan.jira.filter(x => x.key === 'XWIKI-1');
  assert.deepEqual(items.map(x => `${x.id} ${x.action}`), ['e1 rewrite', 'c1 comment', 'c2 comment']);
  assert.equal(items[0].description, `The manual tests are here:\n* [X|${page('X')}]\n* [C|${page('C')}]\n* [D|${page('D')}]\n\n` +
    `h3. Existing automated coverage\n* [FooIT|${gh(SHA, 3)}]: a\n\nh3. Missing automated coverage\n* x\n\n` +
    'Suggested location: {{FooIT}} (it)\n\n_Found by reviewing._\n\n' +
    'The missing automated coverage of each manual test added to this issue is in the comments below.');
  // Together the two sections are over the limit too: one comment each.
  assert.deepEqual(items.slice(1).map(x => x.body), [`${SPILL_TITLE}\n\n${long('C')}`, `${SPILL_TITLE}\n\n${long('D')}`]);
  assert.deepEqual(plan.status.find(s => s.ref === 'S.D').jira, ['XWIKI-1']);

  // Rebuilt once applied: the sections are in a comment, nothing is left to write.
  const applied = { summary: items[0].summary, description: items[0].description, resolution: null, comments: items.slice(1).map(x => x.body) };
  const again = build({ checks: big, originals: { 'XWIKI-1': applied }, overrides: { fields: overrides.fields } });
  assert.deepEqual(again.errors, []);
  assert.ok(!again.plan.jira.some(x => x.key === 'XWIKI-1'));

  // A single section over the limit is to shorten.
  const huge = checks.map(e => (e.ref === 'S.C' ? { ...e, extendText: `h4. C\n${'* x'.repeat(JIRA_TEXT_LIMIT)}` } : e));
  assert.ok(build({ checks: huge }).errors.some(e => e.includes('shorten it')));
});

test('spilled sections are split into comments under the limit', () => {
  const sections = ['h4. A\n* a', 'h4. B\n* b', 'h4. C\n* c'];
  assert.deepEqual(spillComments(sections), [`${SPILL_TITLE}\n\n${sections.join('\n\n')}`]);
  const limit = SPILL_TITLE.length + 2 + 2 * sections[0].length + 2;
  assert.deepEqual(spillComments(sections, limit), [`${SPILL_TITLE}\n\n${sections[0]}\n\n${sections[1]}`, `${SPILL_TITLE}\n\n${sections[2]}`]);
  assert.equal(spillComments(sections, 10), null);
});

test('helpers', () => {
  assert.equal(cleanTitle('Save [Since XWiki 12.6] Action [Deprecated]'), 'Save Action');
  assert.deepEqual(parseShas('xwiki-platform abc\nxwiki-commons def\n'), { 'xwiki-platform': 'abc', 'xwiki-commons': 'def' });
  assert.deepEqual(rewriteKeys(checks), ['XWIKI-1']);
});
