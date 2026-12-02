/*
 * Escaping and render checking of JIRA wiki markup drafted for testneeded issues.
 *
 * The rules are kb/servers/jira.md ("Wiki-markup gotchas"); this module applies the ones texts about
 * XWiki tests need: an XWiki macro call written in monospace (`{{velocity}}` renders as the word
 * "velocity"), XWiki link syntax `[[label>>Page]]`, and a bracketed word, which JIRA reads as a link.
 * Nothing is escaped inside `{code}` / `{noformat}` blocks, whose content is literal. Escaping twice
 * changes nothing.
 */

// XWiki macros a manual test commonly names. A closing tag `{{/x}}` or a call with a parameter
// (`{{x a="b"}}`) is a macro whatever its name.
export const MACROS = ['velocity', 'html', 'groovy', 'python', 'include', 'display', 'chart', 'dashboard', 'gadget',
  'toc', 'info', 'warning', 'error', 'success', 'box', 'code', 'children', 'id', 'mention', 'footnote', 'putFootnotes',
  'gallery', 'office', 'context', 'cache', 'async', 'ref', 'attachments', 'comment', 'translation', 'notifications',
  'activity', 'liveData', 'liveTable', 'documentTree', 'tree', 'container', 'figure', 'image', 'template', 'wikimacro',
  'rss', 'formula', 'diagram', 'tabs', 'tab', 'panel', 'useravatar', 'displayIcon', 'blog', 'contentsList'];

const NAME = MACROS.join('|');
const MACRO_CALL = new RegExp(
  `\\{\\{((?:\\/[A-Za-z][\\w-]*|(?:${NAME})(?=[\\s/}])[^{}]*|[A-Za-z][\\w-]*\\s+[\\w-]+="[^{}]*)\\/?)\\}\\}`, 'g');

const CODE_BLOCK = /(\{(code|noformat)(?::[^}]*)?\}[\s\S]*?\{\2\})/;

/** Applies fn to the parts of the markup outside code blocks. */
function outsideCode(markup, fn) {
  return String(markup).split(CODE_BLOCK).map((part, i) => (i % 3 === 0 ? fn(part) : i % 3 === 1 ? part : ''))
    .join('');
}

function escapePart(text) {
  return text
    .replace(MACRO_CALL, (m, inner) => `{{&#123;&#123;${inner}&#125;&#125;}}`)
    .replace(/(?<!\\)\[\[/g, '\\[\\[')
    .replace(/(?<!\\)\]\]/g, '\\]\\]')
    .replace(/(^|[^\\[|])\[([^\]|[\n]+)\](?!\()/gm, (m, before, inner) =>
      /^(https?:|mailto:|~|\^|#)/.test(inner) || /^[A-Z][A-Z0-9]+-\d+$/.test(inner) || inner.endsWith('\\')
        ? m : `${before}\\[${inner}\\]`);
}

/** The markup with XWiki macro calls, XWiki link syntax and bracketed words made literal. */
export const escapeMarkup = markup => outsideCode(markup, escapePart);

/** The problems seen in JIRA's rendering of the markup (POST /rest/api/1.0/render); [] when clean. */
export function renderProblems(markup, html) {
  const problems = [];
  const text = String(html).replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<[^>]+>/g, '')
    .replace(/&#123;/g, '{').replace(/&#125;/g, '}').replace(/&#91;/g, '[').replace(/&#93;/g, ']');
  const errors = String(html).match(/<span class="error">[\s\S]*?<\/span>/g);
  if (errors) problems.push(`render error: ${errors.map(e => e.replace(/<[^>]+>/g, '')).join(' ')}`);
  // A literal {{ }} is wanted only where an XWiki macro was turned into entities.
  const wanted = (String(markup).match(/&#123;&#123;/g) ?? []).length;
  if ((text.match(/\{\{/g) ?? []).length > wanted) problems.push('literal {{ or }}: a broken monospace span, or wiki verbatim syntax ({{{ }}}): describe it in words');
  if (/\\[^\s]/.test(text)) problems.push('visible backslash: a quoted Java string literal with escapes (\\n, \\") or a hand-escaped character: describe the value in words, the preview escapes what JIRA needs');
  const listLines = outsideCode(markup, p => p).split('\n').filter(l => /^\s*[*#-]+ \S/.test(l)).length;
  const items = (String(html).match(/<li>/g) ?? []).length;
  if (items < listLines) problems.push(`list broken: ${listLines} list lines, ${items} rendered items`);
  return problems;
}
