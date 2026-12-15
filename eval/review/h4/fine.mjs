// H4: fine-grained clusters over the tagged gists (clusters.json), with evidence PRs, reviewers and dates.
// usage: node fine.mjs > fine.md ; also writes fine.json
import fs from 'node:fs';
const ev = JSON.parse(fs.readFileSync('clusters.json', 'utf8')).flatMap((c) => c.evidence.map((e) => ({ ...e, theme: c.theme })));
const T = (...t) => (e) => t.includes(e.theme);
const R = (re, themes) => (e) => re.test(e.gist + ' ' + (e.quote || '')) && (!themes || themes.includes(e.theme));
const FINE = {
  'js-async-await': R(/async|await|promise/i, ['frontend-js-css', 'readability-simplify']),
  'js-const-let-no-var': (e) => R(/(\bvar\b|\bconst\b|\blet\b)(?!\(--)/i, ['frontend-js-css', 'readability-simplify'])(e) && !/async|closest|URLSearchParams|var\(--/i.test(e.gist),
  'css-theme-variables': (e) => R(/CSS|LESS|style variable|theme|--spacing|font|padding|radius|magic pixel/i, ['frontend-js-css', 'string-constants', 'code-comment-quality'])(e) && /variable|magic|hardcoded|non-standard/i.test(e.gist) && !/fallback|cssVariablesInit|TODO/i.test(e.gist),
  'css-no-variable-fallback': R(/fallback (values )?on (CSS )?variables|CSS fallback on variables/i),
  'html-css-kebab-case': R(/kebab|dash-separated/i),
  'unrelated-changes-out-of-pr': (e) => !/unrelated (checks|modules|JS)/i.test(e.gist) && R(/unrelated|not strictly related|separate (PR|commit)|out of (the )?PR|mix unrelated|One PR per issue|refactoring\/migration commits|separate from improvements/i)(e),
  'translation-new-key-on-meaning-change': R(/semantic|new key|never change existing|changing existing translation|modified translation/i, ['translations-i18n']),
  'translation-template-keys-in-web-war': R(/web-war|oldcore/i, ['translations-i18n']),
  'escape-velocity-output': R(/escapetool\.xml|escape (rendered|translat|output|data|values|every|URL)|must be escaped|escaping/i, ['escaping-security']),
  'build-urls-with-escapetool-url-or-api': R(/escapetool\.url|URLSearchParams|URLs? by string|query string/i),
  'equals-hashcode-tostring-builders': R(/equals\/hashCode|EqualsBuilder|ToStringBuilder|hashCode to/i),
  'internal-type-leaks-into-api': R(/Protected members are public|internal classes via public|must be public, not internal|Exposing internal/i),
  'todo-references-issue': (e) => e.theme === 'jira-in-code-comments' || R(/upstream issue/i, ['code-comment-quality'])(e),
  'modern-collections-list-of': T('modern-collections'),
  'library-helper-over-handwritten': R(/commons|StringUtils|Strings\.CS|IOUtils|FileUtils|StandardCharsets|Objects\.equals|Comparator\.|library solutions/i, ['reuse-existing-helper', 'readability-simplify', 'other-javax-jakarta', 'null-optional']),
  'mockito-mock-without-class': R(/mock\(\)|without class/i),
  // already in the KB, counted for completeness
  'since-tag': T('since-tag'),
  'unstable-annotation': T('unstable-annotation'),
  'page-object-boundary': R(/page.?object|getDriver|WebDriver|\bPO\b/i, ['test-intent', 'component-design', 'it-page-cleanup', 'test-assertion-style', 'reuse-existing-helper']),
  'comments-no-change-history': R(/history|previous implementation|in the past|commit message|context of the change|PR\/commit/i, ['code-comment-quality']),
  'logging-conventions': T('logging'),
  // H1 gaps
  'h1-velocity-empty-check': R(/\$!|empty check|isBlank/i),
  'h1-thread-sleep': T('thread-sleep-tests'),
  'h1-jakarta': (e) => /jakarta/i.test(e.gist),
};
const out = {};
for (const [k, f] of Object.entries(FINE)) {
  const m = ev.filter(f);
  out[k] = { prs: [...new Set(m.map((e) => `${e.repo.split('/')[1].replace('xwiki-', '')}#${e.pr}`))],
    reviewers: [...new Set(m.map((e) => e.who))], dates: [...new Set(m.map((e) => e.at))].sort(),
    evidence: m.map((e) => `${e.at} ${e.repo.split('/')[1]}#${e.pr} ${e.who}: ${e.gist} (${e.url})`) };
}
fs.writeFileSync('fine.json', JSON.stringify(out, null, 1));
for (const [k, v] of Object.entries(out)) {
  console.log(`\n## ${k} — ${v.prs.length} PRs, ${v.reviewers.length} reviewers (${v.reviewers.join(', ')}), ${v.dates[0] ?? '-'}..${v.dates.at(-1) ?? '-'}`);
  v.evidence.forEach((l) => console.log('- ' + l));
}
