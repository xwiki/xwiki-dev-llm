// The written XWiki rules a finding cites or applies, resolved to their text in the plugin snapshot the
// arm ran, so the judge rules on whether the rule applies to the code instead of on its own idea of the
// convention. Pure functions, except `snapshotRules`, which reads the snapshot (and uses its own KB
// search to point at rules a finding may apply without citing them).
//
// Rule = { id: 'conventions/versioning.md#Section', file, section, text }; candidate = { id, file, first }
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ORG = 'instructions/xwiki-org.md';

/**
 * The rule files a text cites, as { file, section } with `file` relative to the plugin's `xwiki/`
 * directory (`kb/conventions/x.md`, `instructions/xwiki-org.md`) and `section` the anchor or `null`.
 * Accepts repo paths (`xwiki/kb/…`), GitHub blob links, bare `kb/…` and `xwiki-org.md`, with an
 * optional `#anchor` (URL-encoded or not). Deduplicated, in order of appearance.
 */
export function citedRefs(text) {
  const out = [];
  const seen = new Set();
  const re = /(?:^|[^\w/.-])(?:[\w./:-]*\/)?(?:xwiki\/)?((?:kb\/[\w/.-]+?\.md)|(?:(?:instructions\/)?xwiki-org\.md))(#[^\s)\]`'"»,;]+)?/g;
  for (const m of String(text).matchAll(re)) {
    const file = m[1].endsWith('xwiki-org.md') ? ORG : m[1];
    let section = null;
    if (m[2]) { try { section = decodeURIComponent(m[2].slice(1)); } catch { section = m[2].slice(1); } }
    const k = `${file}#${section ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ file, section });
  }
  return out;
}

/** GitHub-style anchor of a heading: lower case, punctuation dropped, spaces to dashes. */
export const slug = (h) => String(h).toLowerCase().replace(/`/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-');

/**
 * Splits a Markdown file into sections at `#`/`##`/`###` headings (not inside fenced code); the
 * front matter is dropped. Returns [{ heading, level, text }] where text includes the heading line and
 * runs to the next heading of the same or a higher level.
 */
export function sections(md) {
  const body = String(md).replace(/^---\n[\s\S]*?\n---\n/, '');
  const lines = body.split('\n');
  const heads = [];
  let fence = null;
  lines.forEach((l, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l);
    if (f) { if (fence === null) fence = f[1][0]; else if (f[1][0] === fence) fence = null; return; }
    const h = fence === null && /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(l);
    if (h) heads.push({ i, level: h[1].length, heading: h[2].trim() });
  });
  return heads.map((h, n) => {
    const end = heads.slice(n + 1).find((x) => x.level <= h.level)?.i ?? lines.length;
    return { heading: h.heading, level: h.level, text: lines.slice(h.i, end).join('\n').trim() };
  });
}

/** The section of `md` an anchor or heading names (exact heading, or slug), else null. */
export function sectionByName(md, name) {
  const all = sections(md);
  return all.find((s) => s.heading === name) || all.find((s) => slug(s.heading) === slug(name)) || null;
}

/**
 * The paragraph (or list item) of `review` that contains `quote` — a reviewer's citation link usually
 * ends the item, past the ~400 characters the judge's quote keeps. Matches on the quote's first
 * stretch of at least 30 characters (before any "..." elision), whitespace-normalised. '' if absent.
 */
export function paragraphAround(review, quote) {
  const norm = (s) => String(s).replace(/\s+/g, ' ');
  const head = norm(quote).split(/\s*(?:\.\.\.|…)\s*/).find((p) => p.trim().length >= 30)?.trim().slice(0, 60);
  if (!head) return '';
  const paras = String(review).split(/\n\s*\n|\n(?=\s*(?:\d+\.|[-*])\s)/);
  return paras.find((p) => norm(p).includes(head)) || '';
}

/**
 * The rules of one finding. `refs` are its citations (citedRefs); `readFile(rel)` returns a snapshot
 * file's text (rel to the snapshot's `xwiki/`) or null; `searchHits` are the snapshot KB search's hits
 * for the finding's claim ([{ file, section, score, tag, first }], file relative to kb/).
 * Returns { rules, candidates }:
 *  - rules: the cited sections, with their text — an anchored citation gives that section; a file
 *    cited without one gives its (at most `perFile`) sections ranked best by the search, else the one
 *    sharing the most words with `claim`;
 *  - candidates: pointers (id + first line, no text) to the best uncited `[rule]` hits, for the
 *    judge to open when the finding applies a convention without citing it. A KB search ranks any
 *    claim against some section, so a hit is never taken as proof that the finding applies a rule.
 */
export function pickRules({ refs, readFile, searchHits = [], claim = '', maxCandidates = 3, perFile = 2, maxChars = 7000 }) {
  const rules = [];
  const have = new Set();
  const add = (file, sec) => {
    const id = `${file.replace(/^kb\//, '')}#${sec.heading}`;
    if (have.has(id)) return;
    have.add(id);
    const text = sec.text.length > maxChars ? `${sec.text.slice(0, maxChars)}\n[…]` : sec.text;
    rules.push({ id, file, section: sec.heading, text });
  };
  const words = (s) => new Set(String(s).toLowerCase().match(/[@\w]{4,}/g) || []);
  const cw = words(claim);
  for (const r of refs) {
    const md = readFile(r.file);
    if (md == null) continue;
    if (r.section) {
      const s = sectionByName(md, r.section);
      if (s) { add(r.file, s); continue; }
    }
    const kbRel = r.file.replace(/^kb\//, '');
    const hits = searchHits.filter((h) => h.file === kbRel).map((h) => sectionByName(md, h.section)).filter(Boolean);
    if (hits.length) { for (const h of hits.slice(0, perFile)) add(r.file, h); continue; }
    const ranked = sections(md).filter((s) => s.level >= 2)
      .map((s) => ({ s, n: [...words(s.text)].filter((w) => cw.has(w)).length })).sort((a, b) => b.n - a.n);
    if (ranked[0]?.n > 0) add(r.file, ranked[0].s);
  }
  const candidates = searchHits.filter((h) => h.tag === '[rule]' && !have.has(`${h.file}#${h.section}`))
    .slice(0, maxCandidates).map((h) => ({ id: `${h.file}#${h.section}`, file: `kb/${h.file}`, first: h.first || '' }));
  return { rules, candidates };
}

/**
 * Whether a finding turns on a written convention, for --rejudge rules: it cites a rule file, or its
 * claim or the earlier verdict's reason argues from a convention or the codebase's practice.
 */
export function ruleBound(f, rules) {
  if (rules.length) return true;
  const t = `${f.claim}\n${f.why || ''}`;
  return /\b(convention|practice|rule|policy|guideline|code style|checkstyle)s?\b|@since|@Unstable|@Deprecated|license header|commit (message|summary)|summary line|javadoc/i.test(t);
}

/**
 * The issue-tracker section of a skill run's context pack (`## JIRA issues …` up to the next `## `),
 * trimmed to `max` characters, or '' — the facts (title, fix versions, description) the reviewers
 * were given, which the judge cannot fetch offline.
 */
export function issueSection(packMd, max = 6000) {
  const m = /^## (?:JIRA|Issue)[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m.exec(String(packMd));
  if (!m) return '';
  const s = m[0].trim();
  return s.length > max ? `${s.slice(0, max)}\n[…]` : s;
}

const searchCache = new Map();
/** The snapshot's own KB search (`xwiki/scripts/kb-search.mjs`), loaded once per snapshot. */
async function searcher(pluginDir) {
  if (!searchCache.has(pluginDir)) {
    searchCache.set(pluginDir, (async () => {
      const f = path.join(pluginDir, 'scripts', 'kb-search.mjs');
      if (!fs.existsSync(f)) return null;
      const m = await import(pathToFileURL(f).href);
      const index = m.loadIndex(path.join(pluginDir, 'kb'), { cacheDir: null });
      return (q) => m.search(index, m.promptToQuery ? m.promptToQuery(q) : q, { k: 12 });
    })());
  }
  return searchCache.get(pluginDir);
}

/**
 * The rules of one finding in one snapshot (`pluginDir` = the snapshot's `xwiki/` directory):
 * `text` is everything the reviewers wrote about it (claim, quotes, the review paragraphs around
 * them), searched for citations; `claim` is what the search ranks on.
 */
export async function snapshotRules(pluginDir, { text, claim }) {
  const readFile = (rel) => {
    const f = path.join(pluginDir, rel);
    return f.startsWith(pluginDir) && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  };
  const search = await searcher(pluginDir);
  const searchHits = search ? search(claim) : [];
  return pickRules({ refs: citedRefs(text), readFile, searchHits, claim });
}
