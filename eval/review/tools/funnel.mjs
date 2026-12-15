// Funnel of skill runs: maps each answer-key item (human ground truth ∪ pooled real findings, from
// pool/<id>.json — run judge.mjs first) to the furthest stage it reached (lib/funnel.mjs), reading the
// sub-agent transcripts: runs/<id>/<arm>/subagents/ (run.mjs copies them there), else the October copy
// in <bench>/subagents/<id>-wt-<arm>/. One LLM call per run matches items to reviewer outputs and to
// verifier inputs; cached in funnel/<id>-<arm>.json.
// usage: node funnel.mjs <cases.json[,more.json]> [ids…] --arms new,new2 [--model claude-opus-5-5] [--concurrency 3] [--bench dir] [--out dir]
import fs from 'node:fs';
import path from 'node:path';
import { claudeStructured, pool as runPool } from './lib/claude.mjs';
import { benchRoot, loadCases, outRoot, parseArgs, poolFile, readJson, runDir, writeJson } from './lib/common.mjs';
import { STAGES, stageOf, tally } from './lib/funnel.mjs';
import { caseScore } from './lib/score.mjs';
import { parseJsonl, runStats, subagent, verifierVerdict } from './lib/transcript.mjs';
import { sessionSubagentsDir } from './run.mjs';

const args = parseArgs(process.argv.slice(2));
const [casesSpec, ...ids] = args._;
if (!casesSpec || !args.arms) { console.error('usage: node funnel.mjs <cases.json> [ids…] --arms new,new2'); process.exit(2); }
const arms = String(args.arms).split(',');
const cases = loadCases(casesSpec).filter((c) => !ids.length || ids.includes(c.id));

const jsonlUnder = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? jsonlUnder(path.join(d, e.name)) : e.name.endsWith('.jsonl') ? [path.join(d, e.name)] : [])).sort();

/**
 * The sub-agents of a run's own session (an October copy can mix a failed earlier session in), from
 * workflows/ subdirectories too (verifiers run from a Workflow land there): the run's copy, else the
 * session's directory in the Claude config dir, else the October copy in <bench>/subagents/.
 */
function subagentsOf(id, arm) {
  const t = path.join(runDir(args, id, arm), 'transcript.jsonl');
  const sessionId = fs.existsSync(t) ? runStats(parseJsonl(fs.readFileSync(t, 'utf8'))).sessionId : null;
  const dirs = [path.join(runDir(args, id, arm), 'subagents'), sessionSubagentsDir(sessionId), path.join(benchRoot(args), 'subagents', `${id}-wt-${arm}`)];
  const d = dirs.find((x) => x && fs.existsSync(x));
  if (!d) return null;
  const all = jsonlUnder(d).map((f) => subagent(parseJsonl(fs.readFileSync(f, 'utf8'))));
  const own = all.filter((s) => !sessionId || s.sessionId === sessionId);
  return own.length ? own : all;
}

const schema = {
  type: 'object',
  properties: {
    verifiers: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['keep', 'drop'] } }, required: ['id', 'verdict'] } },
    items: { type: 'array', items: { type: 'object', properties: {
      key: { type: 'string' }, generatedBy: { type: 'array', items: { type: 'string' } }, verifiedBy: { type: 'array', items: { type: 'string' } },
    }, required: ['key', 'generatedBy', 'verifiedBy'] } },
  },
  required: ['verifiers', 'items'],
};

const finding = (prompt) => {
  // A verifier's prompt opens with its instructions' path; the finding follows.
  // An October session's own plugin appended a <context_window_protection> block: cut it.
  const p = prompt.split('<context_window_protection>')[0];
  const i = p.search(/\bFinding\b/) >= 0 ? p.search(/\bFinding\b/) : p.search(/finding/i);
  return (i >= 0 ? p.slice(i) : p).slice(0, 2500);
};

function prompt(c, key, reviewers, verifiers) {
  return `A code-review pipeline ran several reviewer agents on one change, then gave each merged finding to a verifier that kept or dropped it.
For each answer-key item below, say which reviewer outputs raise essentially the same point (same code or mechanism, same direction of fix; a reviewer that only touches the concern without the key point does not count), and which verifiers were given that point. Also give each verifier's verdict: "keep" if it kept the finding (at any severity), "drop" otherwise.

Change: ${c.repo} PR ${c.pr}.

Answer-key items:
${key.map((k) => `- ${k.key}: ${k.text}`).join('\n')}

${reviewers.map((r) => `===== REVIEWER ${r.id} (${r.role}) — final output =====\n${r.output.slice(0, 12000)}\n`).join('\n')}
${verifiers.map((v) => `===== VERIFIER ${v.id} — finding it was given =====\n${finding(v.prompt)}\n----- its answer -----\n${v.output.slice(0, 1500)}\n`).join('\n')}
Return the JSON object only: every verifier once in "verifiers", every answer-key item once in "items" (empty arrays when none).`;
}

async function funnelRun(c, arm) {
  const cache = path.join(outRoot(args), 'funnel', `${c.id}-${arm}.json`);
  const pool = readJson(poolFile(args, c.id), null);
  const score = caseScore(c, pool, arm);
  if (!score) return null;
  const subs = subagentsOf(c.id, arm);
  if (!subs) { console.error(`${c.id} ${arm}: no sub-agent transcripts`); return null; }
  const reviewers = subs.filter((s) => s.kind === 'reviewer').map((s, i) => ({ ...s, id: `R${i + 1}` }));
  const verifiers = subs.filter((s) => s.kind === 'verifier').map((s, i) => ({ ...s, id: `V${i + 1}` }));
  const key = score.items.map((i) => ({ ...i, text: i.source === 'gt' ? c.gt.find((g) => g.id === i.key).text : pool.findings[i.key].claim }));
  const sig = JSON.stringify(key.map((k) => k.key));
  let m = readJson(cache, null);
  if (!m || m.sig !== sig) {
    const r = await claudeStructured(prompt(c, key, reviewers, verifiers), { model: args.model || 'claude-opus-5-5', effort: args.effort || 'high', tools: '', jsonSchema: schema });
    m = { sig, cost: r.cost, out: r.out };
    writeJson(cache, m);
  }
  const verdicts = Object.fromEntries(m.out.verifiers.map((v) => [v.id, v.verdict]));
  const regexAgree = verifiers.filter((v) => verifierVerdict(v.output).verdict === verdicts[v.id]).length;
  const rows = key.map((k) => {
    const x = m.out.items.find((i) => i.key === k.key) || { generatedBy: [], verifiedBy: [] };
    const roles = x.generatedBy.map((id) => reviewers.find((r) => r.id === id)?.role).filter(Boolean);
    return { id: c.id, arm, key: k.key, source: k.source, category: k.category, roles,
      stage: stageOf({ posted: k.credit > 0, generatedBy: x.generatedBy, verifiedBy: x.verifiedBy }, verdicts) };
  });
  return { id: c.id, arm, rows, reviewers: reviewers.length, verifiers: verifiers.length, kept: Object.values(verdicts).filter((v) => v === 'keep').length, regexAgree };
}

const jobs = cases.flatMap((c) => arms.map((a) => [c, a]));
const results = (await runPool(jobs, Number(args.concurrency || 3), async ([c, a]) => {
  try { return await funnelRun(c, a); } catch (e) { console.error(`${c.id} ${a}: FAILED ${e.message}`); return null; }
})).filter(Boolean);

const rows = results.flatMap((r) => r.rows);
const line = (label, rs) => { const t = tally(rs); return `| ${label} | ${rs.length} | ${STAGES.map((s) => t[s]).join(' | ')} |`; };
console.log(`| items | n | ${STAGES.join(' | ')} |\n|---|---|${STAGES.map(() => '---').join('|')}|`);
for (const a of arms) {
  const rs = rows.filter((r) => r.arm === a);
  if (!rs.length) continue;
  console.log(line(`${a}: all`, rs));
  console.log(line(`${a}: human GT`, rs.filter((r) => r.source === 'gt')));
  console.log(line(`${a}: pooled real`, rs.filter((r) => r.source === 'pool')));
  for (const cat of [...new Set(rs.map((r) => r.category))].sort()) console.log(line(`${a}: ${cat}`, rs.filter((r) => r.category === cat)));
}
console.log('\n| run | reviewers | verifiers | kept | verdict regex agrees | ' + STAGES.join(' | ') + ' |\n|---|---|---|---|---|' + STAGES.map(() => '---').join('|') + '|');
for (const r of results) { const t = tally(r.rows); console.log(`| ${r.id} ${r.arm} | ${r.reviewers} | ${r.verifiers} | ${r.kept} | ${r.regexAgree}/${r.verifiers} | ${STAGES.map((s) => t[s]).join(' | ')} |`); }
if (args.json) writeJson(path.resolve(String(args.json)), rows);
