// Judge self-agreement on a fixed sample of pool findings.
// usage:
//   node agree.mjs sample <cases.json> [--pool dir] [--per 10] [--seed 1] [--must recheck.json] → <pool>/_agree-sample.json
//   node agree.mjs report <cases.json> [--pool dir] [--sample file] <a> <b> [<c>…]
//     each argument is a judgement name stored on the findings (`verdict` = the main one), or a majority
//     of names joined with '+' (e.g. v4a+v4b+v4c); every pair is compared (exact, real-vs-not, false-vs-not).
// --must takes the items of an earlier recheck file whose two verdicts differ (they must be in the sample).
import path from 'node:path';
import { loadCases, parseArgs, poolDir, poolFile, readJson, writeJson } from './lib/common.mjs';
import { compare, fmtCompare, judgementOf, majority, stratifiedSample } from './lib/agree.mjs';

const args = parseArgs(process.argv.slice(2));
const [cmd, casesSpec, ...names] = args._;
if (!['sample', 'report'].includes(cmd) || !casesSpec) { console.error('usage: node agree.mjs sample|report <cases.json> --out dir …'); process.exit(2); }
const cases = loadCases(casesSpec);
const pools = Object.fromEntries(cases.map((c) => [c.id, readJson(poolFile(args, c.id), { findings: {} })]));
const sampleFile = args.sample ? path.resolve(String(args.sample)) : path.join(poolDir(args), '_agree-sample.json');

if (cmd === 'sample') {
  const rows = cases.flatMap((c) => Object.entries(pools[c.id].findings).map(([key, f]) => ({ id: c.id, key, verdict: f.verdict })));
  const must = args.must ? (readJson(path.resolve(String(args.must)), {}).items || []).filter((i) => i.verdict !== i.recheck) : [];
  const items = stratifiedSample(rows, { perVerdict: Number(args.per || 10), must, seed: Number(args.seed || 1) });
  writeJson(sampleFile, { at: new Date().toISOString(), seed: Number(args.seed || 1), must: must.map(({ id, key }) => ({ id, key })), items });
  const n = (v) => items.filter((i) => i.verdict === v).length;
  console.log(`${items.length} findings (real ${n('real')}, nit ${n('nit')}, false ${n('false')}; ${must.length} required) → ${sampleFile}`);
} else {
  const items = readJson(sampleFile, { items: [] }).items;
  const rows = items.map(({ id, key }) => ({ id, key, f: pools[id].findings[key] })).filter((r) => r.f);
  const getter = (n) => (n.includes('+') ? (f) => majority(n.split('+').map((x) => judgementOf(f, x))) : n);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const c = compare(rows, getter(names[i]), getter(names[j]));
    console.log(`${names[i]} vs ${names[j]}: ${fmtCompare(c)}\n  ${JSON.stringify(c.confusion)}`);
  }
  if (args.list) for (const r of rows) console.log(`${r.id} ${r.key}: ${names.map((n) => `${n}=${typeof getter(n) === 'function' ? getter(n)(r.f) : judgementOf(r.f, n)}`).join(' ')}`);
}
