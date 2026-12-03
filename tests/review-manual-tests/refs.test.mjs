// Matching a manual test to the texts that link it, as a JIRA description or comment writes the URL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linksTest, refOf, refOfUrl, restPage, splitRef, testRefsIn, viewUrl } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/refs.mjs';

test('a ref splits on unescaped dots only', () => {
  assert.deepEqual(splitRef('Web Tests.Login'), ['Web Tests', 'Login']);
  assert.deepEqual(splitRef('Macros.Chart Macro 1\\.2'), ['Macros', 'Chart Macro 1.2']);
});

test('view and REST URLs encode each segment', () => {
  assert.equal(viewUrl('Web Tests.Login'), 'https://test.xwiki.org/xwiki/bin/view/Web%20Tests/Login');
  assert.equal(restPage('A.B.Page'), 'https://test.xwiki.org/xwiki/rest/wikis/test/spaces/A/spaces/B/pages/Page');
});

test('a URL written with %20 or + and trailing punctuation is the same test', () => {
  for (const url of ['https://test.xwiki.org/xwiki/bin/view/Web%20Tests/Login',
    'https://test.xwiki.org/xwiki/bin/view/Web+Tests/Login/', 'https://test.xwiki.org/xwiki/bin/view/Web%20Tests/Login.',
    'https://test.xwiki.org/xwiki/bin/view/Web%20Tests/Login?viewer=history#x']) {
    assert.equal(refOfUrl(url), 'Web Tests.Login', url);
  }
  assert.equal(refOf('https://test.xwiki.org/xwiki/rest/wikis/test/spaces/Web%20Tests/pages/Login'), 'Web Tests.Login');
});

test('a sibling test sharing a prefix of the name is not a match', () => {
  const description = 'The manual test is here: [Delete page|https://test.xwiki.org/xwiki/bin/view/Nested%20Spaces/Delete%20non%20terminal%20page%20with%20children]';
  assert.equal(linksTest(description, 'Nested Spaces.Delete non terminal page'), false);
  assert.equal(linksTest(description, 'Nested Spaces.Delete non terminal page with children'), true);
});

test('every linked test is found once, in JIRA link syntax and bare', () => {
  const text = '* [A|https://test.xwiki.org/xwiki/bin/view/S/A]\nsee https://test.xwiki.org/xwiki/bin/view/S/B and https://test.xwiki.org/xwiki/bin/view/S/A';
  assert.deepEqual(testRefsIn(text), ['S.A', 'S.B']);
});

test('parentheses inside a page name are part of the link, a closing one around it is not', () => {
  const ref = 'Nested Spaces.Inherit permissions (no override)';
  const url = viewUrl(ref);
  assert.ok(url.includes('(no%20override)'));
  for (const text of [`[Inherit|${url}]`, `see it (${url})`, `[Inherit](${url})`, `[Inherit|${url.replace('(', '%28').replace(')', '%29')}]`]) {
    assert.ok(linksTest(text, ref), text);
  }
  assert.deepEqual(testRefsIn('(see https://test.xwiki.org/xwiki/bin/view/S/A)'), ['S.A']);
});

test('a dot inside a page name survives the round trip', () => {
  assert.equal(refOfUrl(viewUrl('Macros.Chart 1\\.2')), 'Macros.Chart 1\\.2');
});
