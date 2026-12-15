// H4: aggregate the per-comment theme tags (tags-chunk*.jsonl) into clusters with evidence.
// usage: node cluster.mjs > clusters.md ; also writes clusters.json
import fs from 'node:fs';

const comments = new Map(JSON.parse(fs.readFileSync('toplevel.json', 'utf8')).map((c) => [c.id, c]));
const tags = fs.readdirSync('.').filter((f) => /^tags-chunk\d+\.jsonl$/.test(f))
  .flatMap((f) => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const by = {};
for (const t of tags) {
  const c = comments.get(t.id);
  if (!c) continue;
  (by[t.theme] ??= []).push({ ...t, repo: c.repo, pr: c.pr, who: c.who, at: c.at.slice(0, 10), url: c.url });
}
const clusters = Object.entries(by).map(([theme, ev]) => ({
  theme, n: ev.length, prs: new Set(ev.map((e) => `${e.repo}#${e.pr}`)).size,
  reviewers: new Set(ev.map((e) => e.who)).size,
  from: ev.map((e) => e.at).sort()[0], to: ev.map((e) => e.at).sort().at(-1),
  evidence: ev.sort((a, b) => a.at.localeCompare(b.at)),
})).sort((a, b) => b.prs - a.prs);
fs.writeFileSync('clusters.json', JSON.stringify(clusters, null, 1));
for (const c of clusters) {
  console.log(`\n## ${c.theme} — ${c.n} comments, ${c.prs} PRs, ${c.reviewers} reviewers, ${c.from}..${c.to}`);
  for (const e of c.evidence) console.log(`- ${e.at} ${e.repo.split('/')[1]}#${e.pr} ${e.who} [${e.id}]: ${e.gist}`);
}
