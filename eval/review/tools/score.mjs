// Per-arm scores against the pooled answer key (see lib/score.mjs), with cost and wall time per PR and
// the recall ratio vs a baseline arm on the cases both ran.
// usage: node score.mjs <cases.json[,more.json]> [arms…] [--base plain2] [--per-case] [--json] [--bench dir] [--out dir]
// Arms default to every arm judged in the pools of these cases.
import fs from 'node:fs';
import path from 'node:path';
import { loadCases, parseArgs, poolFile, readJson, runDir } from './lib/common.mjs';
import { armTotals, caseScore, ratioVs } from './lib/score.mjs';

const args = parseArgs(process.argv.slice(2));
const [casesSpec, ...armArgs] = args._;
if (!casesSpec) { console.error('usage: node score.mjs <cases.json> [arms…] [--base plain2]'); process.exit(2); }
const cases = loadCases(casesSpec);
const pools = Object.fromEntries(cases.map((c) => [c.id, readJson(poolFile(args, c.id), null)]));
const arms = armArgs.length ? armArgs : [...new Set(Object.values(pools).flatMap((p) => Object.keys(p?.arms || {})))].sort();
const base = args.base || (arms.includes('plain2') ? 'plain2' : 'plain');

/** Cost and wall time of a run: meta.json, else the October status.txt. */
function runInfo(id, arm) {
  const d = runDir(args, id, arm);
  const m = readJson(path.join(d, 'meta.json'), null);
  if (m) return { cost: m.cost, wall: m.wall };
  const f = path.join(d, 'status.txt');
  if (!fs.existsSync(f)) return null;
  const s = fs.readFileSync(f, 'utf8');
  return { cost: Number(s.match(/"cost":([\d.]+)/)?.[1] ?? 0), wall: Number(s.match(/wall=(\d+)/)?.[1] ?? 0) };
}

const rows = arms.map((arm) => {
  const runs = Object.fromEntries(cases.map((c) => [c.id, runInfo(c.id, arm)]).filter(([, r]) => r));
  const t = armTotals(cases, pools, arm, runs);
  const r = arm === base ? null : ratioVs(cases, pools, arm, base);
  return { ...t, ratio: r };
});
const pct = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
if (args.json) { console.log(JSON.stringify(rows, null, 1)); process.exit(0); }
console.log(`| arm | PRs | recall (key) | GT recall | pooled real | nits | false /10 PRs | uncited | ratio vs ${base} | $/PR | wall/PR |`);
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const t of rows) {
  console.log(`| ${t.arm} | ${t.cases} | ${pct(t.recall)} (${t.credit}/${t.keySize}) | ${pct(t.gtRecall)} | ${t.poolReal} | ${t.nit} | ${t.falsePer10?.toFixed(1) ?? '-'} (${t.false}) | ${t.uncited} | `
    + `${t.ratio ? `${t.ratio.ratio?.toFixed(2)}× on ${t.ratio.cases}` : '-'} | ${t.costPerPr?.toFixed(2) ?? '-'} | ${t.wallPerPr ? Math.round(t.wallPerPr) + ' s' : '-'} |`);
}
const cats = [...new Set(rows.flatMap((t) => Object.keys(t.byCategory)))].sort();
console.log(`\n| arm | ${cats.join(' | ')} |\n|---|${cats.map(() => '---').join('|')}|`);
for (const t of rows) console.log(`| ${t.arm} | ${cats.map((k) => (t.byCategory[k] ? `${pct(t.byCategory[k].credit / t.byCategory[k].key)} of ${t.byCategory[k].key}` : '-')).join(' | ')} |`);
if (args['per-case']) {
  console.log(`\n| case | key | ${arms.join(' | ')} |\n|---|---|${arms.map(() => '---').join('|')}|`);
  for (const c of cases) {
    const s = arms.map((a) => caseScore(c, pools[c.id], a));
    const k = s.find(Boolean)?.keySize ?? '-';
    console.log(`| ${c.id} | ${k} | ${s.map((x) => (x ? `${x.credit} (n${x.nit} f${x.false})` : '-')).join(' | ')} |`);
  }
}
// Precision controls (LGTM-only PRs, no ground truth): every finding there is adjudicated like any
// other; report what each arm raised on them, by verdict.
const controls = cases.filter((c) => c.control);
if (controls.length) {
  console.log(`\nControls (${controls.length} LGTM-only PRs): findings raised, by verdict\n| arm | PRs | real | nit | false | uncited |\n|---|---|---|---|---|---|`);
  for (const arm of arms) {
    const per = controls.map((c) => caseScore(c, pools[c.id], arm)).filter(Boolean);
    if (!per.length) continue;
    const sum = (k) => per.reduce((s, x) => s + (k === 'real' ? x.poolReal : x[k]), 0);
    console.log(`| ${arm} | ${per.length} | ${sum('real')} | ${sum('nit')} | ${sum('false')} | ${sum('uncited')} |`);
  }
}
