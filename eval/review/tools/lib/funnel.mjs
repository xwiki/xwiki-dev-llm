// The skill's funnel, as pure functions: how far each answer-key item got through a run.
//   never      — no reviewer raised it
//   generated  — a reviewer raised it, but no verifier was given it (lost when findings were merged)
//   dropped    — a verifier was given it and dropped it
//   kept       — a verifier kept it, but the comment does not carry it (cut by the caps or the write-up)
//   posted     — the comment carries it (the judge's hit/partial, or the arm raised the pool finding)

export const STAGES = ['never', 'generated', 'dropped', 'kept', 'posted'];

/** The furthest stage of one item: { posted, generatedBy: [ids], verifiedBy: [ids] }, verdicts: id → keep|drop. */
export function stageOf(item, verdicts = {}) {
  if (item.posted) return 'posted';
  const vs = (item.verifiedBy || []).map((v) => verdicts[v]);
  if (vs.includes('keep')) return 'kept';
  if (vs.length) return 'dropped';
  if ((item.generatedBy || []).length) return 'generated';
  return 'never';
}

/** Counts per stage of a list of { stage } rows, every stage present. */
export function tally(rows) {
  const t = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const r of rows) t[r.stage]++;
  return t;
}
