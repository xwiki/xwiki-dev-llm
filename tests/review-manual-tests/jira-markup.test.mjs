// Escaping drafted JIRA texts about XWiki tests, and reading JIRA's rendering for breakage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeMarkup, renderProblems } from '../../xwiki/skills/xwiki-review-manual-tests/tools/lib/jira-markup.mjs';

test('an XWiki macro in monospace keeps its braces', () => {
  assert.equal(escapeMarkup('Insert a {{velocity}} macro, then {{/velocity}}.'),
    'Insert a {{&#123;&#123;velocity&#125;&#125;}} macro, then {{&#123;&#123;/velocity&#125;&#125;}}.');
  assert.equal(escapeMarkup('{{toc start="2"/}}'), '{{&#123;&#123;toc start="2"/&#125;&#125;}}');
});

test('an ordinary monospace span is left alone', () => {
  for (const s of ['Extend {{PanelIT#createPanel}}.', 'The {{context.getDoc()}} call', 'In {{xwiki-platform-panels-test-docker}}']) {
    assert.equal(escapeMarkup(s), s);
  }
});

test('XWiki link syntax and bracketed words become literal; JIRA links, mentions and keys do not', () => {
  assert.equal(escapeMarkup('Type [[label>>Main.WebHome]] here'), 'Type \\[\\[label>>Main.WebHome\\]\\] here');
  assert.equal(escapeMarkup('Click [Save] then'), 'Click \\[Save\\] then');
  const kept = '[LikeIT#like|https://github.com/x] [~someone] [XWIKI-123] [http://a.b]';
  assert.equal(escapeMarkup(kept), kept);
});

test('escaping twice changes nothing', () => {
  const once = escapeMarkup('{{info}}x{{/info}} [[a>>b]] [Save]');
  assert.equal(escapeMarkup(once), once);
});

test('nothing is escaped inside a code block', () => {
  const s = 'Before [Save]\n{code}\n{{velocity}}[[a>>b]]{{/velocity}}\n{code}\nafter';
  assert.equal(escapeMarkup(s), 'Before \\[Save\\]\n{code}\n{{velocity}}[[a>>b]]{{/velocity}}\n{code}\nafter');
});

test('a clean rendering has no problem', () => {
  const md = '* Check {{&#123;&#123;info&#125;&#125;}}\n* Then save';
  const html = '<ul><li>Check <tt>{{info}}</tt></li><li>Then save</li></ul>';
  assert.deepEqual(renderProblems(md, html), []);
});

test('render errors, broken spans, stray backslashes and lost list items are reported', () => {
  const problems = renderProblems('* a {{x}}s\n* b\n* c', '<ul><li>a {{x}}s \\- b</li></ul><span class="error">&#91;Save&#93;</span>');
  assert.equal(problems.length, 4, problems.join(' | '));
});
