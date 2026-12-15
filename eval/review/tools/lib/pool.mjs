// The pooled answer key of one case (pool/<id>.json), as pure functions over its JSON:
//   { id, next: <n>, arms: { <arm>: { hash, gt: { G1: { verdict, quote } }, findings: [ 'F1', … ] } },
//     findings: { F1: { claim, location, quotes: { <arm>: text }, verdict, category, citation, why,
//                       tries, recheck? } } }
// A finding is every distinct non-ground-truth point any arm raised; it is adjudicated once (verdict
// real | nit | false | uncited) and its key never changes. Ground-truth matches are kept per arm.
import { createHash } from 'node:crypto';

export const VERDICTS = ['real', 'nit', 'false'];
export const CATEGORIES = ['bug', 'design', 'tests', 'conventions', 'style'];

export const emptyPool = (id) => ({ id, next: 1, arms: {}, findings: {} });
export const hashText = (t) => createHash('sha256').update(String(t)).digest('hex').slice(0, 16);

/** Arms whose review is not yet in the pool, or changed since it was matched. */
export const armsToMatch = (pool, reviews) => Object.entries(reviews).filter(([arm, text]) => pool.arms[arm]?.hash !== hashText(text)).map(([arm]) => arm);

/**
 * Records one match call: `letters` maps a letter to its arm; `out` is the judge's
 * { reviews: [{ letter, gt: [{ id, verdict, quote }] }], findings: [{ claim, location, existing, raisedBy: [{ letter, quote }] }] }.
 * An existing key that is not in the pool is treated as new. Returns { pool, added: [keys] }.
 */
export function applyMatch(pool, letters, out, reviews, gtIds) {
  const p = structuredClone(pool);
  const added = [];
  const armFindings = Object.fromEntries(Object.values(letters).map((a) => [a, new Set()]));
  for (const f of out.findings || []) {
    const by = (f.raisedBy || []).filter((r) => letters[r.letter]);
    if (!by.length) continue;
    let key = f.existing && p.findings[f.existing] ? f.existing : null;
    if (!key) {
      key = `F${p.next++}`;
      p.findings[key] = { claim: f.claim, location: f.location || '', quotes: {}, verdict: null };
      added.push(key);
    }
    for (const r of by) {
      const arm = letters[r.letter];
      armFindings[arm].add(key);
      if (!p.findings[key].quotes[arm]) p.findings[key].quotes[arm] = r.quote || '';
    }
  }
  for (const [letter, arm] of Object.entries(letters)) {
    const rev = (out.reviews || []).find((r) => r.letter === letter) || { gt: [] };
    const gt = {};
    for (const id of gtIds) {
      const g = rev.gt?.find((x) => x.id === id);
      gt[id] = { verdict: ['hit', 'partial', 'miss'].includes(g?.verdict) ? g.verdict : 'miss', quote: g?.quote || '' };
    }
    p.arms[arm] = { hash: hashText(reviews[arm]), gt, findings: [...armFindings[arm]].sort(byKey) };
  }
  return { pool: p, added };
}

export const byKey = (a, b) => Number(a.slice(1)) - Number(b.slice(1));

/** Keys that still need a verdict. */
export const unjudged = (pool) => Object.keys(pool.findings).filter((k) => !pool.findings[k].verdict).sort(byKey);

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

/**
 * Why a `real` verdict's citation does not hold, or null when it does: it must name a file of the
 * checkout and quote lines that are in it (each non-blank quoted line, whitespace-normalised, a line
 * of the file or a substring of one; a quote may elide with "..."). `readFile(path)` returns the
 * file's text or null.
 */
export function citationProblem(v, readFile) {
  if (v.verdict !== 'real') return null;
  const c = v.citation || {};
  if (!c.path || !c.quote || !norm(c.quote)) return 'no citation (path and quoted code lines are required for a real verdict)';
  const text = readFile(String(c.path).replace(/^\.?\//, '').replace(/:\d+(-\d+)?$/, ''));
  if (text == null) return `cited file ${c.path} is not in the checkout`;
  const fileLines = text.split('\n').map(norm).filter(Boolean);
  const quoted = String(c.quote).split('\n').map((l) => norm(l.replace(/^\s*\d+[:|→\t]\s?/, '').replace(/^[+-](?=\s)/, ''))).filter((l) => l && !/^(\.\.\.|…)$/.test(l));
  const missing = quoted.filter((q) => !q.split(/\s*(?:\.\.\.|…)\s*/).filter(Boolean).every((part) => fileLines.some((l) => l.includes(part))));
  if (!quoted.length) return 'the quote holds no code line';
  if (missing.length > Math.floor(quoted.length / 4)) return `quoted lines not found in ${c.path}: ${missing.slice(0, 2).map((m) => `"${m.slice(0, 80)}"`).join(', ')}`;
  return null;
}

/** A seeded RNG (mulberry32), so a recheck sample can be reproduced. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random `frac` of `items` (at least one when there are any). */
export function sample(items, frac, random = Math.random) {
  const n = Math.min(items.length, Math.max(1, Math.round(items.length * frac)));
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

/** Agreement of [first, second] label pairs: raw share and Cohen's kappa. */
export function agreement(pairs) {
  const n = pairs.length;
  if (!n) return { n: 0, agree: 0, pct: null, kappa: null };
  const agree = pairs.filter(([a, b]) => a === b).length;
  const labels = [...new Set(pairs.flat())];
  const pe = labels.reduce((s, l) => s + (pairs.filter(([a]) => a === l).length / n) * (pairs.filter(([, b]) => b === l).length / n), 0);
  const po = agree / n;
  return { n, agree, pct: po, kappa: pe === 1 ? 1 : (po - pe) / (1 - pe) };
}
