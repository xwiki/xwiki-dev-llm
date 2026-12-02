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

test('a dot inside a page name survives the round trip', () => {
  assert.equal(refOfUrl(viewUrl('Macros.Chart 1\\.2')), 'Macros.Chart 1\\.2');
});
