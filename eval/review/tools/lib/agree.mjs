// Judge self-agreement, as pure functions: a stratified sample of pool findings, the two binary readings
// the score uses (real vs not → recall; false vs not → precision), majority votes, and agreement between
// two named judgements stored on the findings (pool findings[k][name] = { verdict, … }).
import { agreement, rng } from './pool.mjs';

/** The two bits the score reads from a verdict. */
export const isReal = (v) => v === 'real';
export const isFalse = (v) => v === 'false';

/**
 * A sample of `rows` ([{ id, key, verdict }]): every row of `must` (matched on id+key), then rows drawn at
 * random per verdict until each verdict has `perVerdict` (counting the `must` rows). Seeded, sorted by id+key.
 */
export function stratifiedSample(rows, { perVerdict = 10, must = [], seed = 1, verdicts = ['real', 'nit', 'false'] } = {}) {
  const same = (a, b) => a.id === b.id && a.key === b.key;
  const picked = rows.filter((r) => must.some((m) => same(m, r)));
  const random = rng(seed);
  for (const v of verdicts) {
    const pool = rows.filter((r) => r.verdict === v && !picked.some((p) => same(p, r)));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const have = picked.filter((p) => p.verdict === v).length;
    picked.push(...pool.slice(0, Math.max(0, perVerdict - have)));
  }
  return picked.sort((a, b) => a.id.localeCompare(b.id) || Number(a.key.slice(1)) - Number(b.key.slice(1)));
}

/**
 * The majority verdict of `votes` (verdict strings; missing ones skipped), or null when there is none.
 * A three-way split (real / nit / false) resolves to `nit`: the votes agree it is neither surely real nor
 * surely false. A two-vote tie is null (needs a tiebreak).
 */
export function majority(votes) {
  const vs = votes.filter(Boolean);
  if (!vs.length) return null;
  const n = {};
  for (const v of vs) n[v] = (n[v] || 0) + 1;
  const top = Object.entries(n).sort((a, b) => b[1] - a[1]);
  if (top[0][1] * 2 > vs.length) return top[0][0];
  if (vs.length >= 3 && top.length === 3) return 'nit';
  return null;
}

/** The judgement `name` of a pool finding: a stored named judgement, or `verdict` for the main one. */
export const judgementOf = (f, name) => (name === 'verdict' ? f.verdict : f[name]?.verdict) || null;

/**
 * Agreement between two judgements over `rows` ([{ f }] or findings), each judgement a name or a function
 * f → verdict. Returns { exact, real, false, confusion } over the rows where both exist.
 */
export function compare(rows, a, b) {
  const get = (g) => (typeof g === 'function' ? g : (f) => judgementOf(f, g));
  const pairs = rows.map((r) => r.f ?? r).map((f) => [get(a)(f), get(b)(f)]).filter(([x, y]) => x && y && x !== 'uncited' && y !== 'uncited');
  const confusion = {};
  for (const [x, y] of pairs) confusion[`${x}->${y}`] = (confusion[`${x}->${y}`] || 0) + 1;
  return {
    exact: agreement(pairs),
    real: agreement(pairs.map(([x, y]) => [isReal(x), isReal(y)])),
    false: agreement(pairs.map(([x, y]) => [isFalse(x), isFalse(y)])),
    confusion,
  };
}

/** One line for a report: "exact 24/30 (80%, κ 0.70); real 27/30 (90%, κ 0.75); false …". */
export function fmtCompare(c) {
  const f = (a) => `${a.agree}/${a.n} (${a.pct == null ? '-' : Math.round(a.pct * 100)}%, κ ${a.kappa == null ? '-' : a.kappa.toFixed(2)})`;
  return `exact ${f(c.exact)}; real-vs-not ${f(c.real)}; false-vs-not ${f(c.false)}`;
}
