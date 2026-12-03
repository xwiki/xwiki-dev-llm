#!/usr/bin/env node
/*
 * Turns a batch's plan into the ONE preview the user approves. Writes nothing to JIRA or test.xwiki.org.
 *
 *   node preview.mjs <plan.json>
 *
 * It escapes every JIRA description and comment (lib/jira-markup.mjs) and saves the escaped plan back,
 * validates the plan (a text over JIRA's 32,767 characters included), checks each rewrite's original is still the issue's live text and each issue to
 * comment or close exists (and is open, to close), renders every text through JIRA and reports what
 * breaks, and computes each status object from the live one. PREVIEW.md, next to the plan, shows every
 * exact text (original and new for a rewrite), every status object, and the proof and verifier verdict
 * behind each claim that stops or retires a manual test, the verifier disagreements first, with the
 * plan's hash. PREVIEW.json records that hash and the problem count: apply.mjs refuses a plan changed
 * after the preview or previewed with problems. Exit 1 when anything must be fixed first.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { escapeMarkup, renderProblems } from './lib/jira-markup.mjs';
import { planHash, planMarker, statusProps, validatePlan } from './lib/plan.mjs';
import { jira, render, xwiki } from './lib/http.mjs';
import { restPage, viewUrl } from './lib/refs.mjs';

const file = process.argv[2];
if (!file) {
  console.error('usage: preview.mjs <plan.json>');
  process.exit(2);
}
const plan = JSON.parse(readFileSync(file, 'utf8'));
for (const x of plan.jira ?? []) {
  if (x.description) x.description = escapeMarkup(x.description);
  if (x.body) x.body = escapeMarkup(x.body);
}
const problems = validatePlan(plan);
const marker = problems.some(p => p.startsWith('review.')) ? '(invalid review date or SHA)' : planMarker(plan);

const fence = text => `~~~\n${text}\n~~~`;
const claim = x => (x.proof?.length ? `Proof:\n${x.proof.map(p => `- ${p.regression} -> [${p.method}](${p.url}): \`${p.assertion}\``).join('\n')}\n\n` : '') +
  (x.verifier ? `Verifier: ${x.verifier.verdict} (${x.verifier.reason})\n\n` : '');
let jiraMd = '';
for (const x of plan.jira ?? []) {
  const text = x.description ?? x.body;
  try {
    for (const p of renderProblems(text, await render(text))) problems.push(`${x.id} (${x.key ?? x.project}): ${p}`);
  } catch (e) {
    problems.push(`${x.id}: render check failed: ${e.message}`);
  }
  if (x.key) {
    const live = await jira('GET', `/issue/${x.key}?fields=summary,description,status,resolution`);
    if (live.status !== 200) problems.push(`${x.id}: ${x.key} not readable (${live.status})`);
    else if (x.action === 'rewrite' && ((live.json.fields.description ?? '') !== x.original.description || live.json.fields.summary !== x.original.summary)) {
      problems.push(`${x.id}: ${x.key} changed since it was drafted: re-read it and redraft`);
    } else if (x.action === 'close' && live.json.fields.resolution) problems.push(`${x.id}: ${x.key} is already resolved`);
  }
  const tests = (x.refs ?? []).map(r => `[${r}](${viewUrl(r)})`).join(', ');
  if (x.action === 'create') {
    jiraMd += `### ${x.id}: NEW ${x.project} Task${tests ? ` for ${tests}` : ''}\n\nSummary: ${x.summary}\n\nAffects: ${x.affects}; components: ${(x.components ?? []).join(', ') || 'none'}; label testneeded\n\n${fence(x.description)}\n\n`;
  } else if (x.action === 'rewrite') {
    jiraMd += `### ${x.id}: REWRITE ${x.key}${tests ? ` (now also ${tests})` : ''}\n\nOriginal summary: ${x.original.summary}\n\nNew summary: ${x.summary}\n\nOriginal description:\n\n${fence(x.original.description)}\n\nNew description:\n\n${fence(x.description)}\n\n`;
  } else if (x.action === 'comment') {
    jiraMd += `### ${x.id}: COMMENT on ${x.key}${tests ? ` (${tests})` : ''}\n\n${fence(x.body)}\n\n`;
  } else if (x.action === 'close') {
    jiraMd += `### ${x.id}: CLOSE ${x.key} as ${x.resolution} (assigned to you, empty documentation fields set to N/A)\n\n${claim(x)}${fence(x.body)}\n\n`;
  }
}

let statusMd = '';
for (const s of plan.status ?? []) {
  const page = restPage(s.ref);
  const list = await xwiki(`${page}/objects/QA.AutomatedTestStatusClass`);
  if (list.status !== 200) problems.push(`${s.ref}: page not readable (${list.status})`);
  const first = list.json?.objectSummaries?.[0];
  const cur = first ? Object.fromEntries(((await xwiki(`${page}/objects/QA.AutomatedTestStatusClass/${first.number}`)).json?.properties ?? [])
    .map(p => [p.name, p.value ?? ''])) : {};
  const urls = (s.jira ?? []).map(j => (j.startsWith('@') ? `<key of the new issue ${j.slice(1)}>` : `https://jira.xwiki.org/browse/${j}`));
  const next = statusProps(cur, s, urls, marker);
  statusMd += `### [${s.ref}](${viewUrl(s.ref)})${first ? '' : ' (new status object)'}${s.deprecate ? ' + set deprecated=yes' : ''}\n\n` +
    claim(s) + `- status: ${cur.status ? `${cur.status} -> ` : ''}${next.status || '(none)'}\n- jira: ${next.jira || '(none)'}\n- tests:\n${fence(next.tests || '(none)')}\n- notes:\n${fence(next.notes)}\n\n`;
}

const bytes = `${JSON.stringify(plan, null, 1)}\n`;
writeFileSync(file, bytes);
const hash = planHash(bytes);
const count = a => (plan.jira ?? []).filter(x => x.action === a).length;
const md = `# Review batch preview\n\nPlan: ${file}\nPlan hash: ${hash}\nReview marker: ${marker}\n\n` +
  `JIRA: ${count('create')} new issues, ${count('rewrite')} rewrites, ${count('comment')} comments, ${count('close')} closes. ` +
  `test.xwiki.org: ${(plan.status ?? []).length} status objects.\n\n` +
  ((plan.disagreements ?? []).length ? `## Verifier disagreements (the outcome is the verifier's)\n\n${plan.disagreements
    .map(d => `- [${d.ref}](${viewUrl(d.ref)}): the checker said ${d.checker}; the verifier: ${d.verifier}`).join('\n')}\n\n` : '') +
  (problems.length ? `## Problems to fix before approval\n\n${problems.map(p => `- ${p}`).join('\n')}\n\n` : '') +
  `## JIRA\n\n${jiraMd || 'Nothing.\n\n'}## test.xwiki.org status objects\n\n${statusMd || 'Nothing.\n'}`;
const out = join(dirname(file), 'PREVIEW.md');
writeFileSync(out, md);
writeFileSync(join(dirname(file), 'PREVIEW.json'), JSON.stringify({ hash, problems: problems.length }));
console.log(`${out}: hash ${hash}, ${problems.length} problems`);
for (const p of problems) console.log(`  ${p}`);
process.exit(problems.length ? 1 : 0);
