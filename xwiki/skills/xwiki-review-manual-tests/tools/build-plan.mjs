#!/usr/bin/env node
/*
 * Builds a batch's plan.json from its checker and verifier outputs (references/drafting.md, "The plan").
 * Reads JIRA (each issue to rewrite, live) and the checkouts of code/; writes nothing but the plan.
 *
 *   node build-plan.mjs <batch> --checks <checker output>... [--verify <verifier output>...]
 *                       [--overrides <file>] [--date YYYY-MM-DD] [--out <plan.json>]
 *
 * A later output replaces an earlier entry of the same test (a re-run). The overrides file (default
 * <batch>/plan-overrides.json) holds what only a human or an LLM can decide:
 *   {"fields": {"<project>": {"affects": "<version>", "components": ["…"]}}, "summaries": {"<key>": "<summary>"},
 *    "pins": {"<link the builder could not re-pin>": "<the link pinned by hand>"}}
 * Exit 1 without writing on an error (each says what to do); a link of a rewrite it could not re-pin is
 * listed and written as is: pin it in the overrides' `pins` and build again (the preview rejects it).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { jira, pool } from './lib/http.mjs';
import { buildPlan, parseShas, rewriteKeys } from './lib/plan-builder.mjs';

const args = process.argv.slice(2);
const batch = args[0] && !args[0].startsWith('--') ? resolve(args[0]) : null;
const values = flag => {
  const i = args.indexOf(flag);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j++) out.push(args[j]);
  return out;
};
const checkFiles = values('--checks');
if (!batch || !checkFiles.length) {
  console.error('usage: build-plan.mjs <batch> --checks <file>... [--verify <file>...] [--overrides <file>] [--date YYYY-MM-DD] [--out <file>]');
  process.exit(2);
}
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const out = values('--out')[0] ?? join(batch, 'plan.json');
if (existsSync(join(dirname(out), 'apply.log.json'))) {
  console.error(`${dirname(out)} holds an applied plan (apply.log.json): build the follow-up plan from only the entries left to do, in another directory (--out)`);
  process.exit(1);
}
const overridesFile = values('--overrides')[0] ?? join(batch, 'plan-overrides.json');
const checks = checkFiles.flatMap(json);
const shas = parseShas(readFileSync(join(batch, 'code-shas.txt'), 'utf8'));

// The live text of each issue to rewrite.
const originals = {};
const unread = [];
await pool(rewriteKeys(checks), 4, async key => {
  const r = await jira('GET', `/issue/${encodeURIComponent(key)}?fields=summary,description,resolution,comment`);
  if (r.status === 200) {
    const f = r.json.fields;
    originals[key] = { summary: f.summary, description: f.description ?? '', resolution: f.resolution?.name ?? null,
      comments: (f.comment?.comments ?? []).map(c => c.body ?? '') };
  } else {
    unread.push(`${key}: JIRA answered ${r.status}`);
  }
});

// A file at a commit of a checkout (code/<repo> or code/contrib/<repo>).
const cache = new Map();
const commits = new Map();
function readLines(repo, sha, path) {
  const dir = [join(batch, 'code', repo), join(batch, 'code', 'contrib', repo)].find(existsSync);
  if (!dir) throw new Error(`no checkout of ${repo} in code/`);
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const c = `${dir} ${sha}`;
  if (!commits.has(c)) {
    try {
      git('cat-file', '-e', `${sha}^{commit}`);
      commits.set(c, true);
    } catch {
      commits.set(c, false);
    }
  }
  if (!commits.get(c)) {
    throw new Error(`commit ${sha.slice(0, 11)} is not in ${dir}: fetch it (a --filter=blob:none clone has the history, a shallow one does not)`);
  }
  const k = `${repo} ${sha} ${path}`;
  if (!cache.has(k)) {
    try {
      cache.set(k, git('show', `${sha}:${path}`).split('\n'));
    } catch {
      cache.set(k, null);
    }
  }
  return cache.get(k);
}

const { plan, errors, problems, repinned } = buildPlan({
  checks,
  verifications: values('--verify').flatMap(json),
  candidates: json(join(batch, 'candidates.json')),
  overrides: existsSync(overridesFile) ? json(overridesFile) : {},
  originals,
  shas,
  date: values('--date')[0] ?? new Date().toLocaleDateString('en-CA'),
  readLines,
});
errors.unshift(...unread);
if (errors.length) {
  console.error(`No plan written; ${errors.length} to fix (overrides: ${overridesFile}):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
writeFileSync(out, `${JSON.stringify(plan, null, 1)}\n`);
const count = {};
for (const x of plan.jira) count[x.action] = (count[x.action] ?? 0) + 1;
for (const s of plan.status) count[s.status ?? 'obsolete proposal'] = (count[s.status ?? 'obsolete proposal'] ?? 0) + 1;
console.log(`${out}: ${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ')}; ${plan.disagreements.length} disagreements; ` +
  `rewrite links re-pinned: ${repinned.kept} same line, ${repinned.moved} moved`);
if (problems.length) {
  console.log(`${problems.length} links to pin by hand in the overrides' pins, then build again (the preview rejects them):`);
  for (const p of problems) console.log(`  ${p}`);
  process.exit(1);
}
