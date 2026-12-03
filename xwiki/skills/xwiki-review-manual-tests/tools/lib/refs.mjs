/*
 * Manual-test references and URLs on test.xwiki.org.
 *
 * A ref is the test page's full name, `Space.Page` (`Web Tests.Login`), with `\.` for a dot inside a name
 * and nested spaces as more segments. Test pages are terminal pages, so their view URL is
 * `/bin/view/<space>/.../<page>`. Two texts name the same test only when they hold the same URL once
 * decoded (kb/testing/manual-tests.md): sibling tests share most of their name, and JIRA texts write a
 * space as `%20` or `+`.
 */

export const SITE = 'https://test.xwiki.org';
export const REST = `${SITE}/xwiki/rest/wikis/test`;

/** The ref's segments, unescaped: `A.B\.C` -> ['A', 'B.C']. */
export function splitRef(ref) {
  const out = [];
  let cur = '';
  for (let i = 0; i < ref.length; i++) {
    const c = ref[i];
    if (c === '\\' && i + 1 < ref.length) {
      cur += ref[++i];
    } else if (c === '.') {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

/** The ref built from unescaped segments. */
export const joinRef = segments => segments.map(s => s.replace(/\\/g, '\\\\').replace(/\./g, '\\.')).join('.');

/** The ref with its escapes dropped: how TestReportingExecutions page names spell it. */
export const plainRef = ref => splitRef(ref).join('.');

export const viewUrl = ref => `${SITE}/xwiki/bin/view/${splitRef(ref).map(encodeURIComponent).join('/')}`;

/** The REST URL of the test page (nested spaces included). */
export function restPage(ref) {
  const segments = splitRef(ref);
  const page = segments.pop();
  return `${REST}${segments.map(s => `/spaces/${encodeURIComponent(s)}`).join('')}/pages/${encodeURIComponent(page)}`;
}

const decode = s => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s.replace(/\+/g, ' ');
  }
};

/**
 * The canonical ref of a test page URL (`/bin/view/` or a REST page URL), or null when the URL is not
 * one. Query, fragment, trailing slash and trailing sentence punctuation are dropped.
 */
export function refOfUrl(url) {
  const m = String(url).match(/^https?:\/\/test\.xwiki\.org\/xwiki\/(bin\/view|rest\/wikis\/test)\/([^?#\s]*)/i);
  if (!m) return null;
  const path = m[2].replace(/[.,;:]+$/, '').replace(/\/+$/, '');
  let segments = path.split('/').filter(Boolean).map(decode);
  if (m[1].toLowerCase().startsWith('rest')) {
    segments = segments.filter((s, i) => i % 2 === 1);
  }
  return segments.length ? joinRef(segments) : null;
}

/** A ref given as a ref or as a URL. */
export const refOf = input => (/^https?:\/\//i.test(input) ? refOfUrl(input) : input);

// A page name may hold parentheses (`Inherit ... (with no ... child)`): a `)` ends the URL only when it
// closes a parenthesis opened before it, as in a Markdown link or a sentence `(see <URL>)`.
const unbalancedClose = url => {
  let depth = 0;
  for (let i = 0; i < url.length; i++) {
    if (url[i] === '(') depth++;
    else if (url[i] === ')' && --depth < 0) return i;
  }
  return -1;
};

/** Every test page a text links to, as canonical refs (duplicates removed). */
export function testRefsIn(text) {
  const urls = (String(text ?? '').match(/https?:\/\/test\.xwiki\.org\/xwiki\/bin\/view\/[^\s|\]\["'<>}]+/gi) ?? [])
    .map(url => (unbalancedClose(url) < 0 ? url : url.slice(0, unbalancedClose(url))));
  return [...new Set(urls.map(refOfUrl).filter(Boolean))];
}

/** Whether the text links to exactly this test (not a sibling sharing a prefix of its name). */
export const linksTest = (text, ref) => testRefsIn(text).includes(joinRef(splitRef(ref)));
