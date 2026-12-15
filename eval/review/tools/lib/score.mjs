// Scoring against the pooled answer key, as pure functions.
// A case's key = every human ground-truth item ∪ every pool finding adjudicated `real`. An arm earns,
// per case, 1 for a ground-truth hit, ½ for a partial, 1 for each real pool finding it raised. Nits,
// false and uncited findings are counted apart and never enter recall.

/** The answer key of one case: [{ key, source: 'gt'|'pool', category }]. */
const CATEGORY = { convention: 'conventions', test: 'tests' };
export const category = (k) => CATEGORY[k] || k;

export function answerKey(c, pool) {
  return c.gt.map((g) => ({ key: g.id, source: 'gt', category: category(g.kind) }))
    .concat(Object.entries(pool?.findings || {}).filter(([, f]) => f.verdict === 'real').map(([k, f]) => ({ key: k, source: 'pool', category: f.category })));
}

/** What one arm earned on one case, or null when the arm was not judged there. */
export function caseScore(c, pool, arm) {
  const a = pool?.arms?.[arm];
  if (!a) return null;
  const key = answerKey(c, pool);
  const raised = new Set(a.findings);
  const items = key.map((k) => {
    const credit = k.source === 'gt' ? ({ hit: 1, partial: 0.5 }[a.gt[k.key]?.verdict] || 0) : (raised.has(k.key) ? 1 : 0);
    return { ...k, credit };
  });
  const count = (v) => a.findings.filter((f) => pool.findings[f]?.verdict === v).length;
  return {
    id: c.id, keySize: key.length, credit: items.reduce((s, i) => s + i.credit, 0), items,
    gt: { n: c.gt.length, hit: items.filter((i) => i.source === 'gt' && i.credit === 1).length, partial: items.filter((i) => i.source === 'gt' && i.credit === 0.5).length },
    poolReal: count('real'), nit: count('nit'), false: count('false'), uncited: count('uncited'),
  };
}

/** Totals of an arm over `cases` (only those where it was judged). `runs` maps case id → { cost, wall }. */
export function armTotals(cases, pools, arm, runs = {}) {
  const per = cases.map((c) => caseScore(c, pools[c.id], arm)).filter(Boolean);
  const t = { arm, cases: per.length, keySize: 0, credit: 0, gtN: 0, gtHit: 0, gtPartial: 0, poolReal: 0, nit: 0, false: 0, uncited: 0, cost: 0, wall: 0, byCategory: {} };
  for (const s of per) {
    t.keySize += s.keySize; t.credit += s.credit; t.gtN += s.gt.n; t.gtHit += s.gt.hit; t.gtPartial += s.gt.partial;
    t.poolReal += s.poolReal; t.nit += s.nit; t.false += s.false; t.uncited += s.uncited;
    t.cost += runs[s.id]?.cost || 0; t.wall += runs[s.id]?.wall || 0;
    for (const i of s.items) {
      const b = (t.byCategory[i.category] ??= { key: 0, credit: 0 });
      b.key++; b.credit += i.credit;
    }
  }
  t.recall = t.keySize ? t.credit / t.keySize : null;
  t.gtRecall = t.gtN ? (t.gtHit + t.gtPartial / 2) / t.gtN : null;
  t.falsePer10 = t.cases ? (t.false / t.cases) * 10 : null;
  t.costPerPr = t.cases ? t.cost / t.cases : null;
  t.wallPerPr = t.cases ? t.wall / t.cases : null;
  return t;
}

/** Recall of `arm` over that of `base`, on the cases both were judged on. */
export function ratioVs(cases, pools, arm, base) {
  const both = cases.filter((c) => pools[c.id]?.arms?.[arm] && pools[c.id]?.arms?.[base]);
  const a = armTotals(both, pools, arm), b = armTotals(both, pools, base);
  return { cases: both.length, arm: a.recall, base: b.recall, ratio: b.credit ? a.credit / b.credit : null };
}
