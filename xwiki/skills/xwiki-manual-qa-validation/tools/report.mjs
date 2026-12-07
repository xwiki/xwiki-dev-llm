#!/usr/bin/env node
/*
 * Renders a Manual QA Validation run as one self-contained HTML page (report.html), from the
 * run's report.json, so the verdict, the issues the user must decide, the funnel of candidates and
 * every ruled-out issue read at a glance — and the page is the same from run to run, written by
 * this script rather than by the model.
 *
 *   node report.mjs <run dir>   reads <run dir>/report.json, writes report.html and report.md
 *
 * report.md is the same report in Markdown; the page embeds it and its Export menu downloads it,
 * the page itself or its data, copies the Markdown, or prints. Only Node's path API builds paths,
 * so the script runs the same on Windows, Linux and macOS.
 *
 * report.json: { product, version, date, dryRun?, verdict: "validated" | "notValidated",
 *   releaseNote: { url, status }, window: { start, basis }, lts (string or null),
 *   stages: [{ label, n, keys?: [], jql? }], jiraIds?: { <key>: <JIRA numeric id> },
 *   tokens: [{ role, n }],
 *   issues: [{ key, title, priority, affected: [], fix: [], resolution, status, created,
 *     criterion, verdict: "blocks" | "doubt" | "does-not-block" | "no" | "possibly",
 *     stage: "deep" | "triage", reason, quote, source: "reused" | "new", fixUnknown,
 *     likelyAffects, solvedBy?: [{ key, title, fix: [] }], affects?, decision? }] }
 * `solvedBy` lists the issue that solved a "Solved By" one — several when the run could not tell
 * which. A stage's count links to its issues in JIRA: `jql` (the prefilter's query) or `keys`, the
 * issues it kept; `jiraIds` lets a long list fit in a link. `affects` is free text, shown only when
 * the structured fields are missing. `decision`, once the user has decided an issue, is
 * { verdict: "blocks" | "does-not-block", by }.
 * Every value is written as text, never markup: issue text comes from JIRA reporters.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node report.mjs <run dir>');
  process.exit(2);
}
const r = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
// The skill writes "X" for the version under validation; the page names the version instead. Only
// the run's own wording is changed: `affects` entirely, the reasons where "X" stands for a version.
const named = (t, all) => String(t ?? '')
  .replace(all ? /(?<![\w.-])X(?![\w.-])/g : /(?<=\b(?:in|affects?|of|on|than|before|after|for) )X\b|\bX(?='s\b)/g, r.version);
for (const i of r.issues || []) {
  i.affects = named(i.affects, true);
  i.reason = named(i.reason, false);
}
// The data goes into the page as JSON inside a script element: "<" is escaped so that no value can
// close the element, and the page renders every value with textContent.
const data = JSON.stringify(r).replace(/</g, '\\u003c');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const title = `${r.product} ${r.version} QA validation`;
// The section copy buttons are icons: copy, then a check once copied or a cross when the browser
// refused. Their name is in aria-label and title.
const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const icons = {
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
  ok: svg('<path d="M5 12l5 5L20 7"/>'),
  fail: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>')
};

// What the page and report.md both show, computed once: this function runs here for report.md and
// in the page, which is given its source, so it uses no template literal and nothing of this
// module. `esc` makes a text safe for the output format and `link(key, title)` links an issue.
function derive(R, esc, link) {
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const final = (i) => (i.decision && i.decision.verdict) || i.verdict;
  const issues = R.issues || [];
  const blocks = issues.filter((i) => final(i) === 'blocks');
  const doubts = issues.filter((i) => final(i) === 'doubt');
  const outs = issues.filter((i) => ['does-not-block', 'no'].includes(final(i)));
  const deepOut = outs.filter((i) => i.stage === 'deep').length;
  const ver = R.verdict === 'validated';
  const ask = 'Proposed on ' + R.date + '. ' + (blocks.length
    ? blocks.length + (blocks.length > 1 ? ' issues block' : ' issue blocks') + ' and ' + doubts.length + ' ' + (doubts.length === 1 ? 'is' : 'are') + ' in doubt: you decide each one before anything is recorded.'
    : doubts.length ? 'Nothing blocks; ' + doubts.length + ' ' + (doubts.length === 1 ? 'issue is' : 'issues are') + ' in doubt: you decide each one before anything is recorded.' : 'Nothing blocks and nothing is in doubt.');
  const keysOf = (list) => list.map((i) => i.key);
  const pr = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial'];
  const order = (a, b) => (final(a) === 'blocks' ? 0 : 1) - (final(b) === 'blocks' ? 0 : 1) || pr.indexOf(a.priority) - pr.indexOf(b.priority);
  const dec = blocks.concat(doubts).sort(order);
  const stages = (R.stages || []).map((s) => Object.assign({}, s)).concat([
    { label: 'Read in full (deep read)', n: blocks.length + doubts.length + deepOut, c: 'mid', keys: keysOf(issues.filter((i) => i.stage === 'deep' || ['blocks', 'doubt'].includes(final(i)))) },
    { label: 'In doubt', n: doubts.length, c: 'd', keys: keysOf(doubts) },
    { label: 'Block', n: blocks.length, c: 'b', keys: keysOf(blocks) }]);
  // Per priority: the keys of its candidates, then of those ruled out at triage, ruled out after a
  // deep read, in doubt and blocking.
  const pri = pr.map((p) => {
    const of = issues.filter((i) => i.priority === p);
    const c = (f) => keysOf(of.filter(f));
    return [p, keysOf(of), c((i) => final(i) === 'no'), c((i) => final(i) === 'does-not-block'), c((i) => final(i) === 'doubt'), c((i) => final(i) === 'blocks')];
  }).filter((x) => x[1].length);
  const outSorted = outs.slice().sort((a, b) => (a.stage === 'deep' ? 0 : 1) - (b.stage === 'deep' ? 0 : 1) || pr.indexOf(a.priority) - pr.indexOf(b.priority));

  // Each count opens its issues in JIRA. JIRA answers 400 to a request over 8 KB, the URL and every
  // header counted, and a signed-in user's cookies take several KB of it: a link stays under 3.5 KB.
  // A list too long for that names the issues by their numeric id, shorter than the key, and is
  // split into parts when even that is too long. A stage with a "jql" links that query instead.
  const ids = R.jiraIds || {};
  const MAXURL = 3500, KEYMAX = 3500;
  const jurl = (q) => 'https://jira.xwiki.org/issues/?jql=' + encodeURIComponent(q).replace(/%2C/g, ',');
  const jlists = (keys) => {
    if (!keys || !keys.length) return [];
    const ks = keys.slice().sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const one = jurl('key in (' + ks.join(',') + ') ORDER BY key');
    if (one.length <= KEYMAX) return [one];
    const refs = ks.map((k) => String(ids[k] || k));
    const per = Math.floor((MAXURL - 100) / (Math.max(...refs.map((x) => x.length)) + 1));
    const size = Math.ceil(refs.length / Math.ceil(refs.length / per));
    const out = [];
    for (let i = 0; i < refs.length; i += size) out.push(jurl('id in (' + refs.slice(i, i + size).join(',') + ') ORDER BY key'));
    return out;
  };

  // One line saying where the bug stands against the tested version, from the structured fields:
  // the versions are said once, and a "Solved By" issue names the issue that solved it.
  const vs = (a) => esc((a || []).join(', '));
  const where = (i) => {
    if (!i.status && !i.created && !(i.affected || []).length) return esc(i.affects);
    const parts = [(i.affected || []).length ? 'Affected ' + vs(i.affected) : 'No affected version'];
    const notIn = i.fixUnknown ? ', whether ' + esc(R.version) + ' has the fix is unknown' : ', not in ' + esc(R.version);
    if (i.resolution === 'Solved By') {
      const by = i.solvedBy || [];
      const fix = (i.fix || []).length ? i.fix : (by[0] && by[0].fix) || [];
      parts.push(by.length
        ? 'Solved by ' + by.map((s) => link(s.key, s.title)).join(' or ') + (fix.length ? ', fixed in ' + vs(fix) : ', not fixed yet') + notIn
        : 'Solved By an issue not identified' + notIn);
    } else if ((i.fix || []).length) {
      parts.push('Fixed in ' + vs(i.fix) + notIn);
    } else {
      parts.push('Unresolved' + (i.status ? ' (' + esc(i.status) + ')' : ''));
    }
    if (i.likelyAffects) parts.push('fixed on the branch after ' + esc(R.version) + ', so likely in it');
    if (i.created) parts.push('created ' + esc(i.created));
    return parts.join(' · ');
  };
  const reused = issues.filter((i) => i.source === 'reused').length;
  const tokens = (R.tokens || []).reduce((s, t) => s + t.n, 0);
  return { fmt, final, issues, blocks, doubts, outs, deepOut, ver, ask, keysOf, pr, order, dec, stages, pri, outSorted, jurl, jlists, where, reused, tokens };
}

// The scope, stated before any result: what the page decides, which issues it considers and the
// criterion they are judged on. "**" marks bold, in an intro or an item's text; the page and report.md render it each their way.
const V = r.version;
const w = r.window || {};
const scope = [
  { t: 'What this page decides', items: [
    ['The verdict', `: whether ${r.product} ${V} can be marked **Validated** by Manual QA. It is **Not validated** when one known bug still present in ${V} meets the criterion below;`],
    ['A snapshot in time', `: the verdict records what Manual QA found on ${V} on its validation date, not a promise that the version has no bugs. It never changes afterwards: a bug found later is listed in the release note's Blocker issues.`]] },
  { t: 'Issues considered', intro: 'Only the JIRA issues that are, at once:', items: [
    ['Bugs of XWIKI, XCOMMONS or XRENDERING', ': issues of type Bug from XWIKI (Platform), XCOMMONS (Commons) and XRENDERING (Rendering);'],
    [`Still present in ${V}`, `: they affect ${V} and are not fixed in it, being unresolved or fixed (Fixed or Solved By) only in a later version;`],
    ...(w.start ? [['Recent', `: created since ${w.start}${w.basis ? ` (${w.basis})` : ''}; an older one only when its priority was raised since;`]] : []),
    ['Not closed otherwise', ': issues closed as Duplicate, Invalid, Cannot Reproduce, Won\'t Fix or Inactive are left out, as are other issue types and JIRA projects.']] },
  { t: 'Criterion', intro: 'An issue blocks validation when, in a normal use of a supported setup, it causes:', items: [
    ['Data loss', ': content, attachments, history, objects, users or rights deleted or silently corrupted, with no way back from the UI;'],
    ['XWiki cannot start or be upgraded', ' on a supported database, servlet container, OS or Java version;'],
    ['Login broken', ': users cannot authenticate, or lose their session;'],
    ['An important feature unusable', ', such as editing and saving pages, attachments, search, rights or import/export, with no reasonable workaround.']],
    outro: 'Each issue is judged on what happens to users, whatever its JIRA priority: a cosmetic Blocker does not block, a Major that deletes data does.' }];
const bold = (s, e, b) => String(s).split('**').map((p, i) => (i % 2 ? b(e(p)) : e(p))).join('');
const scopeHtml = scope.map((s) => `<dt>${esc(s.t)}</dt><dd>${s.intro ? bold(s.intro, esc, (x) => `<b>${x}</b>`) : ''}`
  + (s.items ? `<ul>${s.items.map(([l, t]) => `<li><b>${esc(l)}</b>${bold(t, esc, (x) => `<b>${x}</b>`)}</li>`).join('')}</ul>` : '')
  + (s.outro ? esc(s.outro) : '') + '</dd>').join('');

// report.md: the same report as Markdown, saved next to report.html and offered by the page's
// Export menu. Values are escaped so that issue text cannot add Markdown of its own.
const md = (() => {
  const me = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').replace(/([\\`*_[\]<>|#])/g, '\\$1');
  const url = (u) => u.replace(/\(/g, '%28').replace(/\)/g, '%29');
  const browse = (k) => `https://jira.xwiki.org/browse/${encodeURIComponent(k)}`;
  const D = derive(r, me, (k) => `[${me(k)}](${browse(k)})`);
  const count = (n, keys, jql) => {
    const L = jql ? [D.jurl(jql)] : D.jlists(keys);
    if (!n || !L.length) return D.fmt(n);
    return `[${D.fmt(n)}](${url(L[0])})` + (L.length > 1 ? ` (JIRA lists: ${L.map((u, i) => `[${i + 1}](${url(u)})`).join(' ')})` : '');
  };
  const table = (head, rows, nums = []) => [
    `| ${head.join(' | ')} |`, `| ${head.map((_, i) => (nums.includes(i) ? '---:' : '---')).join(' | ')} |`,
    ...rows.map((x) => `| ${x.join(' | ')} |`)].join('\n');
  const name = `${r.product} ${r.version}`;
  const rn = r.releaseNote || {};
  const out = [`# ${rn.url ? `[${me(name)}](${url(rn.url)})` : me(name)} QA validation`, ''];
  if (r.dryRun) out.push('> **Dry run: nothing recorded**', '');
  out.push(`**Proposed verdict: ${D.ver ? 'Validated' : 'Not validated'}**`, '', me(D.ask), '',
    table(['Block', 'In doubt', 'Candidates', 'Ruled out'], [[D.blocks.length, D.doubts.length, D.issues.length, D.outs.length].map(D.fmt)], [0, 1, 2, 3]), '');
  out.push('## Scope', '');
  for (const s of scope) {
    out.push(`### ${me(s.t)}`, '');
    if (s.intro) out.push(bold(s.intro, me, (x) => `**${x}**`), '');
    if (s.items) out.push(...s.items.map(([l, t]) => `- **${me(l)}**${bold(t, me, (x) => `**${x}**`)}`), '');
    if (s.outro) out.push(me(s.outro), '');
  }
  out.push('## Issues to decide', '', 'Each one meets, or may meet, the validation criterion. For a doubt, ask on the issue or on #xwiki.', '');
  if (!D.dec.length) out.push('None.', '');
  for (const i of D.dec) {
    const v = D.final(i);
    out.push(`### ${v === 'blocks' ? 'Blocks' : 'Doubt'}: [${me(i.key)}](${browse(i.key)}) ${me(i.title)}`, '',
      [me(i.priority), me(i.criterion || 'no criterion')]
        .concat(i.fixUnknown ? ['fix unknown'] : [], i.decision ? [`decided: ${me(v)}${i.decision.by ? ` by ${me(i.decision.by)}` : ''}`] : [],
          [i.source === 'reused' ? 'verdict reused' : 'judged this run']).join(' · '), '',
      me(i.reason), '');
    if (i.quote) out.push(`> ${me(i.quote)}`, '');
    out.push(D.where(i), '');
  }
  out.push('## By JIRA priority', '', 'What decides is the content, not the priority: the issues that block or are in doubt need not be Blockers.', '',
    table(['Priority', 'Candidates', 'Ruled out at triage', 'Ruled out, deep read', 'Doubt', 'Block'],
      D.pri.map((x) => [x[0]].concat(x.slice(1).map((k) => count(k.length, k)))), [1, 2, 3, 4, 5]), '');
  out.push('## From every bug to the few that decide', '',
    `JIRA bugs of XWIKI, XCOMMONS and XRENDERING, filtered to those still present in ${me(r.version)}, then judged against the criterion whatever their priority.`, '',
    table(['Stage', 'Issues'], D.stages.map((s) => [me(s.label), count(s.n, s.keys, s.jql)]), [1]), '');
  out.push(`## Ruled out: ${D.fmt(D.outs.length)} issues (${D.fmt(D.deepOut)} read in full)`, '',
    'Judged not to meet the criterion: read in full (deep read) or obviously not (triage).', '',
    table(['Issue', 'Priority', 'Judged at', 'Title', 'Why not'],
      D.outSorted.map((i) => [`[${me(i.key)}](${browse(i.key)})`, me(i.priority), i.stage === 'deep' ? 'deep read' : 'triage', me(i.title), me(i.reason)])), '');
  out.push('## Run', '');
  if (rn.url || rn.status) out.push(`- **Release note**: ${rn.url ? `[${me(name)}](${url(rn.url)})` : ''}${rn.status ? `${rn.url ? ', ' : ''}current status: ${me(rn.status)}` : ''}`);
  out.push(`- **Verdicts**: ${D.fmt(D.reused)} reused from the shared file, ${D.fmt(D.issues.length - D.reused)} judged this run`);
  if (r.lts) out.push(`- **LTS branches**: ${me(r.lts)}`);
  if (D.tokens) out.push(`- **Total cost**: ${D.fmt(D.tokens)} tokens`);
  return out.join('\n') + '\n';
})();
// Export file names: "xwiki-18.8.0-qa-validation.md" and so on.
const base = `${r.product} ${r.version} qa validation`.toLowerCase().replace(/[^a-z0-9.]+/g, '-');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
/* VOICE work: a release sign-off sheet that a tester and the committers read
   IDEA an inspection report with its stamp: the verdict, then each finding to sign
   PICTURE the funnel of JIRA bugs narrowing down to the few that decide the verdict
   COLOUR white and black, one mint field; red marks what blocks, amber what is in doubt
   TYPE Space Grotesk 700 + Inter
   LAYOUT laptop: mint verdict field left, scope right; phone: verdict, scope, issues; the funnel, then the ruled-out list, last before the run */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0b0c0c);--ink:light-dark(#111,#eef0ef);--soft:light-dark(#5b605e,#a3aaa6);--rule:light-dark(#e3e6e4,#262a28);--mint:light-dark(#b8f5d0,#10291c);--mintink:light-dark(#0d2a1a,#b8f5d0);--block:light-dark(#c62f22,#ff7a6b);--doubt:light-dark(#9a6200,#f2b84b);--ok:light-dark(#1d7a46,#7ee0a6);--panel:light-dark(#f5f7f6,#141716)}
/* --edge: where every section's content starts and ends, so the verdict, the scope and the bands
   below share one left and one right edge: the page margin, or the centred 1240px column. */
:root{--edge:max(16px,5cqw,calc((100cqw - 1240px) / 2));--pt:clamp(28px,4vw,56px)}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{container-type:inline-size;margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
a{color:inherit;text-underline-offset:3px}
h1,h2,.num{font-family:"Space Grotesk",Inter,sans-serif;letter-spacing:-.02em}
h1{font-size:clamp(32px,5vw,48px);line-height:1.05;margin:0 0 18px;text-wrap:balance}
h2{font-size:26px;line-height:1.15;margin:0 0 6px}
.band{padding:var(--pt) var(--edge)}
.wrap{max-width:1240px;margin:0 auto}
.lede{color:var(--soft);margin:0 0 22px;max-width:70ch}
.top{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);margin:var(--pt) var(--edge) 0;--in:clamp(20px,3vw,40px)}
.verdict{background:var(--mint);color:var(--mintink);padding:var(--in);border-radius:8px;display:flex;flex-direction:column}
/* The box is as tall as the scope beside it; its figures sit at its foot. */
.verdict>.figs{margin-top:auto;padding-top:18px}
.stamp{display:inline-block;border:3px solid currentColor;border-radius:6px;padding:6px 16px;font:700 clamp(26px,4vw,40px)/1.1 "Space Grotesk",sans-serif;transform:rotate(-2deg);margin:4px 0 18px}
.stamp.no{color:var(--block)}
.stamp.yes{color:var(--ok)}
.dry{display:inline-block;font-size:13px;font-weight:600;border-radius:99px;padding:2px 10px;background:var(--ink);color:var(--bg);margin-bottom:14px}
.figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(7.5em,1fr));gap:14px;margin:8px 0 0}
.figs a{display:block;border-top:3px solid currentColor;padding-top:6px;text-decoration:none;color:inherit;min-height:44px;border-radius:2px}
.figs a:hover .lab{text-decoration:underline}
.figs a.b{color:var(--block)}
.figs a.d{color:var(--doubt)}
.figs a.c .lab,.figs a.o .lab{color:var(--mintink)}
.figs a.o{color:color-mix(in srgb,var(--mintink) 60%,transparent)}
.figs a:focus-visible{outline:3px solid var(--mintink);outline-offset:3px}
html{scroll-behavior:smooth;scroll-padding-top:16px}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
.num{font-size:clamp(28px,4vw,40px);font-weight:700;line-height:1;display:block}
.lab{font-size:14px}
.scope{padding:var(--in) 0 0 max(4vw,16px)}
.scope dl{margin:0;font-size:15px}
.scope dt{font:700 17px/1.3 "Space Grotesk",Inter,sans-serif;letter-spacing:-.01em;margin:18px 0 4px;padding-left:10px;border-left:4px solid var(--ok)}
.scope dt:first-child{margin-top:4px}
.scope dd{margin:0;max-width:75ch}
.scope ul{margin:4px 0 6px;padding-left:1.2em}
.scope li{margin:2px 0}
.scope .small{margin:6px 0 0}
.row{display:grid;grid-template-columns:minmax(0,1fr) 5em;gap:10px;align-items:center;margin:9px 0}
.row .t{font-size:14px;color:var(--soft);grid-column:1/-1;margin-bottom:-6px}
.bar{height:22px;border-radius:3px;background:var(--ink);min-width:3px}
.bar.mid{background:var(--soft)}
.bar.b{background:var(--block)}
.bar.d{background:var(--doubt)}
.row .v{font:600 15px Inter,sans-serif;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
a.jl,.parts a{text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-decoration-thickness:1px}
a.jl:hover,.parts a:hover{text-decoration-color:currentColor}
.parts{font-size:13px;white-space:nowrap}
.parts a{display:inline-block;min-width:24px;text-align:center}
.cards{display:grid;gap:14px}
.ctl{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin:0 0 10px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{font:600 14px Inter,sans-serif;min-height:40px;padding:0 14px;border-radius:99px;border:1px solid var(--rule);background:var(--bg);color:var(--ink);cursor:pointer}
.chip[aria-checked=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.chip.b[aria-checked=true]{background:var(--block);border-color:var(--block)}
.chip.d[aria-checked=true]{background:var(--doubt);border-color:var(--doubt)}
.sel{font-size:14px;color:var(--soft);display:flex;gap:8px;align-items:center}
select{font:16px Inter,sans-serif;min-height:40px;padding:0 10px;border:1px solid var(--soft);border-radius:6px;background:var(--bg);color:var(--ink)}
.ctl input[type=search]{margin:0;width:min(100%,300px)}
select:focus-visible,.chip:focus-visible{outline:3px solid var(--doubt);outline-offset:2px}
.card{border:1px solid var(--rule);border-left:6px solid var(--doubt);border-radius:6px;padding:16px 18px;background:var(--panel)}
.card.blocks{border-left-color:var(--block)}
.card h3{margin:2px 0 8px;font-size:18px;line-height:1.3}
.meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:14px;color:var(--soft);margin-bottom:8px}
.pill{font-size:13px;font-weight:600;border-radius:99px;padding:1px 9px;white-space:nowrap}
.pill.blocks{background:var(--block);color:var(--bg)}
.pill.doubt{background:var(--doubt);color:var(--bg)}
.pill.flag{border:1px solid var(--doubt);color:var(--doubt)}
blockquote{margin:10px 0;padding:2px 0 2px 12px;border-left:2px solid var(--rule);color:var(--soft);font-style:italic}
.small{font-size:14px;color:var(--soft)}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:15px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--rule);vertical-align:top}
th{font-weight:600}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
details{border-top:1px solid var(--rule);padding:14px 0}
summary{cursor:pointer;font-weight:600;font-size:17px;min-height:44px;display:flex;align-items:center}
input[type=search]{font:16px Inter,sans-serif;padding:10px 12px;border:1px solid var(--soft);border-radius:6px;background:var(--bg);color:var(--ink);width:min(100%,420px);margin:6px 0 12px}
input:focus-visible,summary:focus-visible,a:focus-visible{outline:3px solid var(--doubt);outline-offset:2px}
.facts dl{margin:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 16px;font-size:15px}
.facts dt{color:var(--soft)}
.facts dd{margin:0}
.verdict,.scope,.wrap{position:relative}
.cp{position:absolute;top:0;right:0;width:32px;height:32px;padding:0;display:grid;place-items:center;border:0;border-radius:6px;background:transparent;color:var(--soft);cursor:pointer}
.cp:hover{background:color-mix(in srgb,currentColor 12%,transparent)}
h1 a.rn{text-decoration:underline;text-decoration-thickness:2px;text-decoration-color:color-mix(in srgb,currentColor 35%,transparent);text-underline-offset:6px}
h1 a.rn:hover{text-decoration-color:currentColor}
.verdict>.cp,.scope>.cp{top:var(--in)}
.verdict>.cp{right:var(--in)}
.scope>.cp{right:0}
.verdict>.cp{color:var(--mintink)}
.cp:hover{color:var(--ink)}
.verdict>.cp:hover{color:var(--mintink)}
.cp.cp.done,.verdict>.cp.done{color:var(--ok)}
.cp.cp.failed,.verdict>.cp.failed{color:var(--block)}
.cp:focus-visible{outline:3px solid var(--doubt);outline-offset:2px}
.wrap>h2:first-of-type,.scope>h2{padding-right:6em}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
/* Export: a menu that opens upwards, the page's last control. */
.exp .wrap{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;border-top:1px solid var(--rule);padding-top:22px}
.exp .small{margin:0}
.menu{position:relative}
.exb{font:600 15px Inter,sans-serif;min-height:44px;padding:0 14px 0 18px;border-radius:6px;border:1px solid var(--ink);background:var(--ink);color:var(--bg);display:inline-flex;gap:8px;align-items:center;cursor:pointer}
.exb svg{transition:transform .15s}
.exb[aria-expanded=true] svg{transform:rotate(180deg)}
.exb:focus-visible{outline:3px solid var(--doubt);outline-offset:2px}
.exm{position:absolute;left:0;bottom:calc(100% + 6px);width:max-content;max-width:min(380px,calc(100vw - 32px));background:var(--bg);border:1px solid var(--rule);border-radius:8px;box-shadow:0 10px 30px rgb(0 0 0/.18);padding:6px;z-index:5}
.exm[hidden]{display:none}
.exm button{display:block;width:100%;text-align:left;font:600 15px Inter,sans-serif;color:var(--ink);background:none;border:0;border-radius:6px;padding:9px 12px;cursor:pointer}
.exm button span{display:block;font-weight:400;font-size:13px;color:var(--soft);overflow-wrap:anywhere}
.exm button:hover,.exm button:focus-visible{background:var(--panel);outline:none}
.exm button:focus-visible{box-shadow:inset 0 0 0 2px var(--doubt)}
@media(prefers-reduced-motion:reduce){.exb svg{transition:none}}
@media print{.cp,.exp,.ctl,#dcount,#qcount{display:none}}
@page{margin:14mm 12mm}
@media(max-width:760px){.top{grid-template-columns:minmax(0,1fr)}.scope{padding:var(--pt) 0 0}.scope>.cp{top:var(--pt)}}
@media(max-width:600px){table{font-size:13px}.stack thead{display:none}.stack tr{display:grid;padding-block:10px;border-bottom:1px solid var(--rule)}.stack td{display:flow-root;border:0;padding:3px 0;padding-inline-start:7em;text-align:start}.stack td::before{content:attr(data-l);float:inline-start;width:6.5em;margin-inline-start:-7em;color:var(--soft)}.stack td:empty{display:none}}
</style>
<script data-own>new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document,{childList:true,subtree:true})</script>
</head>
<body>
<header class="top">
  <section class="verdict" aria-labelledby="h">
    <button type="button" class="cp" data-copy="verdict" aria-label="Copy the verdict" title="Copy the verdict">${icons.copy}</button>
    <div id="dry"></div>
    <h1 id="h"></h1>
    <div id="stamp"></div>
    <p id="ask" style="margin:0 0 6px;max-width:44ch"></p>
    <div class="figs" id="figs"></div>
  </section>
  <section class="scope" id="scope" aria-labelledby="scopeh">
    <button type="button" class="cp" data-copy="scope" aria-label="Copy the scope" title="Copy the scope">${icons.copy}</button>
    <h2 id="scopeh">Scope</h2>
    <dl id="sc">${scopeHtml}</dl>
  </section>
</header>
<main>
  <section class="band" id="issues"><div class="wrap">
    <button type="button" class="cp" data-copy="issues" aria-label="Copy the issues to decide" title="Copy the issues to decide">${icons.copy}</button>
    <h2 id="dech">Issues to decide</h2>
    <p class="lede">Each one meets, or may meet, the validation criterion. Red blocks, amber is in doubt: for a doubt, ask on the issue or on #xwiki.</p>
    <div class="ctl" role="group" aria-label="Filter and sort the issues">
      <div class="chips" id="vf" role="radiogroup" aria-label="Verdict"></div>
      <label class="sel">Criterion <select id="cf"><option value="">All</option></select></label>
      <label class="sel">Sort by <select id="so">
        <option value="verdict">Verdict, then priority</option>
        <option value="priority">Priority</option>
        <option value="criterion">Criterion</option>
        <option value="key">Issue key</option>
        <option value="source">Judged this run first</option>
      </select></label>
      <input type="search" id="dq" placeholder="Search key, title or reason" aria-label="Search the issues to decide" autocomplete="off">
    </div>
    <p class="small" id="dcount" aria-live="polite"></p>
    <div class="cards" id="cards"></div>
  </div></section>
  <section class="band" id="by-priority" style="padding-top:0"><div class="wrap">
    <button type="button" class="cp" data-copy="priority" aria-label="Copy the counts by JIRA priority" title="Copy the counts by JIRA priority">${icons.copy}</button>
    <h2>By JIRA priority</h2>
    <p class="lede" id="prilede"></p>
    <div class="scroll"><table class="stack" id="pri"></table></div>
  </div></section>
  <section class="band" id="funnel" style="padding-top:0"><div class="wrap">
    <button type="button" class="cp" data-copy="funnel" aria-label="Copy the funnel" title="Copy the funnel">${icons.copy}</button>
    <h2>From every bug to the few that decide</h2>
    <p class="lede" id="funlede"></p>
    <div id="fun"></div>
  </div></section>
  <section class="band" id="ruled-out" style="padding-top:0"><div class="wrap">
    <button type="button" class="cp" data-copy="out" aria-label="Copy the ruled-out issues" title="Copy the ruled-out issues">${icons.copy}</button>
    <h2>Ruled out</h2>
    <p class="lede">Judged not to meet the criterion: read in full (deep read) or obviously not (triage).</p>
    <details id="out"><summary id="outs"></summary>
      <div class="ctl" role="group" aria-label="Filter the ruled-out issues">
        <label class="sel">Priority <select id="qp"><option value="">All</option></select></label>
        <input type="search" id="q" placeholder="Search key, title or reason" aria-label="Search the ruled-out issues by key, title or reason" autocomplete="off">
      </div>
      <p class="small" id="qcount" aria-live="polite"></p>
      <div class="scroll"><table class="stack" id="outt"></table></div>
    </details>
  </div></section>
  <section class="band" style="padding-top:0"><div class="wrap facts">
    <button type="button" class="cp" data-copy="run" aria-label="Copy the run details" title="Copy the run details">${icons.copy}</button>
    <div><h2>Run</h2><dl id="run"></dl></div>
  </div></section>
  <section class="band exp" id="export" style="padding-top:0"><div class="wrap">
    <div class="menu">
      <button type="button" class="exb" id="exb" aria-haspopup="menu" aria-expanded="false" aria-controls="exm">Export ${icons.down}</button>
      <div class="exm" id="exm" role="menu" aria-labelledby="exb" hidden>
        <button type="button" role="menuitem" data-x="md">Markdown<span>${base}.md, the report as saved with the run</span></button>
        <button type="button" role="menuitem" data-x="html">HTML page<span>${base}.html, this page, to open in any browser</span></button>
        <button type="button" role="menuitem" data-x="json">Data<span>${base}.json, every value of the report</span></button>
        <button type="button" role="menuitem" data-x="copymd">Copy as Markdown<span>for a chat message, a JIRA issue or a forum post</span></button>
        <button type="button" role="menuitem" data-x="print">Print or save as PDF<span>every section, with the ruled-out list open</span></button>
        <button type="button" role="menuitem" data-x="printshort">Print or save as PDF, short<span>every section, with the ruled-out list closed</span></button>
      </div>
    </div>
    <p class="small" id="exst" aria-live="polite">The run's work directory keeps report.md and report.html, next to report.json.</p>
  </div></section>
</main>
<p class="sr" id="cpst" aria-live="polite"></p>
<script type="application/json" id="data" data-own>${data}</script>
<script type="application/json" id="md" data-own>${JSON.stringify(md).replace(/</g, '\\u003c')}</script>
<script data-own>
${derive.toString()}
{
  // The page as served, for the HTML export: taken before this script fills it, without the
  // scripts a host may have added.
  const pristine = (() => {
    const d = document.documentElement.cloneNode(true);
    d.querySelectorAll('script:not([data-own])').forEach((x) => x.remove());
    return '<!DOCTYPE html>\\n' + d.outerHTML + '\\n';
  })();
  const R = JSON.parse(document.getElementById('data').textContent);
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const jira = (k) => '<a href="https://jira.xwiki.org/browse/' + encodeURIComponent(k) + '">' + esc(k) + '</a>';
  const D = derive(R, esc, (k, t) => (t ? '<span title="' + esc(t) + '">' + jira(k) + '</span>' : jira(k)));
  const { fmt, final, issues, blocks, doubts, outs, deepOut, ver, keysOf, pr, order, dec, jurl, jlists, where } = D;

  if (R.dryRun) $('dry').innerHTML = '<span class="dry">Dry run: nothing recorded</span>';
  // The title opens the version's release note on xwiki.org.
  const rnUrl = R.releaseNote && R.releaseNote.url;
  const name = R.product + ' ' + R.version;
  $('h').innerHTML = rnUrl ? '<a class="rn" href="' + esc(rnUrl) + '"' + ' target="_blank" rel="noopener" title="Open the release note of ' + esc(name) + '">' + esc(name) + '</a>' : esc(name);
  $('stamp').innerHTML = '<span class="stamp ' + (ver ? 'yes' : 'no') + '">' + (ver ? 'Validated' : 'Not validated') + '</span>';
  $('ask').textContent = D.ask;
  // Each figure links to the section that lists it; with the filter bar, block and in doubt also
  // select their verdict there, and ruled out opens its list.
  $('figs').innerHTML = [[blocks.length, blocks.length === 1 ? 'blocks' : 'block', 'b', 'issues', 'blocks'],
    [doubts.length, 'in doubt', 'd', 'issues', 'doubt'], [issues.length, 'candidates', 'c', 'by-priority', ''],
    [outs.length, 'ruled out', 'o', 'ruled-out', '']]
    .map(([n, l, c, h, v]) => '<a class="' + c + '" href="#' + h + '" data-v="' + v + '"><span class="num">' + fmt(n) + '</span><span class="lab">' + l + '</span></a>').join('');

  const ext = ' target="_blank" rel="noopener"';
  // [the count, linked to the first list; the other parts, if any, as "JIRA lists: 1 2"]
  const jcount = (n, keys, jql) => {
    const L = jql ? [jurl(jql)] : jlists(keys);
    if (!n || !L.length) return [fmt(n), ''];
    const tip = jql ? 'Open this query in JIRA; issues changed since the run may make its list differ' : 'List these ' + fmt(n) + ' issues in JIRA';
    return ['<a class="jl" href="' + esc(L[0]) + '"' + ext + ' title="' + esc(tip + (L.length > 1 ? ', part 1 of ' + L.length : '')) + '">' + fmt(n) + '</a>',
      L.length > 1 ? 'JIRA lists: ' + L.map((u, i) => '<a href="' + esc(u) + '"' + ext + ' title="Part ' + (i + 1) + ' of ' + L.length + '">' + (i + 1) + '</a>').join(' ') : ''];
  };
  const stages = D.stages;
  for (const s of stages) s.link = jcount(s.n, s.keys, s.jql);
  const max = Math.max(...stages.map((s) => s.n), 1);
  $('funlede').textContent = 'JIRA bugs of XWIKI, XCOMMONS and XRENDERING, filtered to those still present in ' + R.version + ', then judged against the criterion whatever their priority. Each count opens its issues in JIRA.';
  $('fun').innerHTML = stages.map((s) => '<div class="row"><span class="t">' + esc(s.label) + (s.link[1] ? ' · <span class="parts">' + s.link[1] + '</span>' : '') + '</span><div class="bar ' + (s.c || '') + '" style="width:' + Math.max(0.4, 100 * s.n / max).toFixed(2) + '%"></div><span class="v">' + s.link[0] + '</span></div>').join('');

  const card = (i) => {
    const v = final(i);
    const dec = i.decision ? '<span class="pill ' + esc(v) + '">Decided: ' + esc(v) + (i.decision.by ? ' by ' + esc(i.decision.by) : '') + '</span>' : '';
    return '<article class="card ' + esc(v) + '"><div class="meta"><span class="pill ' + esc(v) + '">' + (v === 'blocks' ? 'Blocks' : 'Doubt') + '</span>'
      + '<span>' + jira(i.key) + '</span><span>' + esc(i.priority) + '</span><span>' + esc(i.criterion || 'no criterion') + '</span>'
      + (i.fixUnknown ? '<span class="pill flag">Fix unknown</span>' : '') + dec + '<span>' + (i.source === 'reused' ? 'verdict reused' : 'judged this run') + '</span></div>'
      + '<h3>' + esc(i.title) + '</h3><p style="margin:0">' + esc(i.reason) + '</p>'
      + (i.quote ? '<blockquote>' + esc(i.quote) + '</blockquote>' : '')
      + '<p class="small" style="margin:8px 0 0">' + where(i) + '</p></article>';
  };
  let shown = dec;
  let vsel = '';
  const chips = [['', 'All', ''], ['blocks', 'Blocks', 'b'], ['doubt', 'Doubt', 'd']];
  const counts = { '': dec.length, blocks: blocks.length, doubt: doubts.length };
  $('vf').innerHTML = chips.map(([v, l, c]) => '<button type="button" role="radio" class="chip ' + c + '" data-v="' + v + '" aria-checked="' + (v === vsel) + '">' + l + ' ' + counts[v] + '</button>').join('');
  [...new Set(dec.map((i) => i.criterion).filter(Boolean))].sort().forEach((c) => {
    const o = document.createElement('option'); o.value = c; o.textContent = c; $('cf').appendChild(o);
  });
  const sorts = {
    verdict: order,
    priority: (a, b) => pr.indexOf(a.priority) - pr.indexOf(b.priority) || order(a, b),
    criterion: (a, b) => String(a.criterion).localeCompare(String(b.criterion)) || order(a, b),
    key: (a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }),
    source: (a, b) => (a.source === 'new' ? 0 : 1) - (b.source === 'new' ? 0 : 1) || order(a, b)
  };
  const show = () => {
    const q = $('dq').value.trim().toLowerCase();
    const c = $('cf').value;
    const rows = dec.filter((i) => (!vsel || final(i) === vsel) && (!c || i.criterion === c)
      && (!q || (i.key + ' ' + i.title + ' ' + i.reason + ' ' + (i.quote || '')).toLowerCase().includes(q)))
      .sort(sorts[$('so').value] || order);
    shown = rows;
    $('cards').innerHTML = rows.length ? rows.map(card).join('') : '<p>' + (dec.length ? 'No issue matches these filters.' : 'None.') + '</p>';
    $('dcount').textContent = 'Showing ' + rows.length + ' of ' + dec.length;
  };
  $('vf').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    vsel = b.dataset.v;
    for (const x of $('vf').children) x.setAttribute('aria-checked', String(x === b));
    show();
  });
  $('cf').addEventListener('change', show);
  $('so').addEventListener('change', show);
  $('dq').addEventListener('input', show);
  show();

  const pri = D.pri;
  // A cell: its count linked to its issues in JIRA, and any further parts of the list.
  const pcell = (keys) => { const [a, b] = jcount(keys.length, keys); return a + (b ? '<br><span class="parts">' + b + '</span>' : ''); };
  $('prilede').textContent = 'What decides is the content, not the priority: the issues that block or are in doubt need not be Blockers. Each count opens its issues in JIRA.';
  $('pri').innerHTML = '<thead><tr><th>Priority</th><th class="n">Candidates</th><th class="n">Ruled out at triage</th><th class="n">Ruled out, deep read</th><th class="n">Doubt</th><th class="n">Block</th></tr></thead><tbody>'
    + pri.map((x) => '<tr><td>' + esc(x[0]) + '</td>' + x.slice(1).map((k) => '<td class="n">' + pcell(k) + '</td>').join('') + '</tr>').join('') + '</tbody>';

  $('outs').textContent = 'Show the ' + fmt(outs.length) + ' ruled-out issues (' + fmt(deepOut) + ' read in full)';
  const sorted = D.outSorted;
  // The ruled-out list filters by priority (each with its count) and by a search on key, title and reason.
  pr.forEach((p) => {
    const n = outs.filter((i) => i.priority === p).length;
    if (!n) return;
    const o = document.createElement('option'); o.value = p; o.textContent = p + ' (' + fmt(n) + ')'; $('qp').appendChild(o);
  });
  const outRows = () => {
    const q = $('q').value.trim().toLowerCase();
    const p = $('qp').value;
    return sorted.filter((i) => (!p || i.priority === p) && (!q || (i.key + ' ' + i.title + ' ' + i.reason).toLowerCase().includes(q)));
  };
  const draw = () => {
    const rows = outRows();
    $('qcount').textContent = 'Showing ' + fmt(rows.length) + ' of ' + fmt(outs.length);
    $('outt').innerHTML = '<thead><tr><th>Issue</th><th>Priority</th><th>Judged at</th><th>Title</th><th>Why not</th></tr></thead><tbody>'
      + rows.map((i) => '<tr><td>' + jira(i.key) + '</td><td>' + esc(i.priority) + '</td><td>' + (i.stage === 'deep' ? 'deep read' : 'triage') + '</td><td>' + esc(i.title) + '</td><td>' + esc(i.reason) + '</td></tr>').join('')
      + '</tbody>';
  };
  $('out').addEventListener('toggle', () => { if ($('out').open && !$('outt').rows.length) draw(); });
  $('q').addEventListener('input', draw);
  $('qp').addEventListener('change', draw);
  const openOut = () => { if (!$('out').open) $('out').open = true; };
  $('figs').addEventListener('click', (e) => {
    const a = e.target.closest('a'); if (!a) return;
    if (a.classList.contains('o')) openOut();
    const chip = a.dataset.v && $('vf').querySelector('[data-v="' + a.dataset.v + '"]');
    if (chip) chip.click();
  });
  if (location.hash === '#ruled-out') openOut();

  const rn = R.releaseNote || {};
  const reused = D.reused;
  const runRows = [
    ['Release note', rn.url ? '<a href="' + esc(rn.url) + '">' + esc(R.product + ' ' + R.version) + '</a>, current status: ' + esc(rn.status) : 'Current status: ' + esc(rn.status)],
    ['Verdicts', fmt(reused) + ' reused from the shared file, ' + fmt(issues.length - reused) + ' judged this run'],
    R.lts ? ['LTS branches', esc(R.lts)] : null,
    D.tokens ? ['Total cost', fmt(D.tokens) + ' tokens'] : null].filter(Boolean);
  $('run').innerHTML = runRows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('');

  // Copy: each section copies itself for a document or an XWiki page. A pasted copy has no
  // stylesheet, and editors drop grid and flex layouts, so it is rebuilt with tables and inline
  // styles, in the light colours whatever the theme shown, plus a plain-text version.
  const C = { ink: '#111111', soft: '#5b605e', rule: '#e3e6e4', mint: '#b8f5d0', mintink: '#0d2a1a', block: '#c62f22', doubt: '#9a6200', ok: '#1d7a46', panel: '#f5f7f6', mid: '#8a908d' };
  const F = 'font-family:Inter,Arial,sans-serif;';
  const vc = (v) => v === 'blocks' ? C.block : C.doubt;
  const h2 = (t) => '<h2 style="' + F + 'color:' + C.ink + ';font-size:22px;margin:0 0 6px">' + esc(t) + '</h2>';
  const lede = (t) => '<p style="' + F + 'color:' + C.soft + ';font-size:14px;margin:0 0 12px">' + t + '</p>';
  // Every cell carries its own style (Word does not pass a table's font on to its cells); kept short,
  // since the ruled-out table has hundreds of rows.
  const cell = (tag, h, n) => '<' + tag + ' style="font:' + (tag === 'th' ? '600 ' : '') + '14px Inter,Arial,sans-serif;padding:6px 10px;border-bottom:1px solid ' + C.rule + ';vertical-align:top;text-align:' + (n ? 'right' : 'left') + '">' + h + '</' + tag + '>';
  const tbl = (head, rows, nums) => '<table style="border-collapse:collapse;width:100%;margin:0 0 12px"><thead><tr>'
    + head.map((h, i) => cell('th', esc(h), nums && nums.includes(i))).join('') + '</tr></thead><tbody>'
    + rows.map((r) => '<tr>' + r.map((h, i) => cell('td', h, nums && nums.includes(i))).join('') + '</tr>').join('') + '</tbody></table>';
  const pill = (t, bg) => '<span style="' + F + 'font-size:12px;font-weight:600;background:' + bg + ';color:#ffffff;border-radius:99px;padding:1px 8px">' + esc(t) + '</span>';
  const ex = {
    verdict: () => {
      const col = ver ? C.ok : C.block;
      const fig = (n, l, c) => '<td style="' + F + 'border-top:3px solid ' + c + ';padding:6px 16px 0 0;vertical-align:top;color:' + c + '"><span style="font-size:28px;font-weight:700;line-height:1.1">' + fmt(n) + '</span><br><span style="font-size:13px">' + l + '</span></td>';
      return '<table style="border-collapse:collapse;width:100%"><tr><td bgcolor="' + C.mint + '" style="' + F + 'background:' + C.mint + ';color:' + C.mintink + ';padding:18px 22px">'
        + (R.dryRun ? '<p style="margin:0 0 10px">' + pill('Dry run: nothing recorded', C.ink) + '</p>' : '')
        + '<h1 style="' + F + 'color:' + C.mintink + ';font-size:32px;margin:0 0 10px">' + (rnUrl ? '<a href="' + esc(rnUrl) + '" style="color:' + C.mintink + '">' + esc(name) + '</a>' : esc(name)) + '</h1>'
        + '<p style="margin:0 0 12px"><span style="' + F + 'border:3px solid ' + col + ';border-radius:6px;color:' + col + ';font-size:24px;font-weight:700;padding:3px 12px">' + (ver ? 'Validated' : 'Not validated') + '</span></p>'
        + '<p style="' + F + 'font-size:14px;margin:0 0 12px;color:' + C.mintink + '">' + esc($('ask').textContent) + '</p>'
        + '<table style="border-collapse:collapse"><tr>' + fig(blocks.length, blocks.length === 1 ? 'blocks' : 'block', C.block) + fig(doubts.length, 'in doubt', C.doubt)
        + fig(issues.length, 'candidates', C.mintink) + fig(outs.length, 'ruled out', C.mintink) + '</tr></table></td></tr></table>';
    },
    scope: () => h2('Scope') + [...$('sc').querySelectorAll('dt')].map((dt) => [dt.innerHTML, dt.nextElementSibling.innerHTML]).map(([k, v]) => '<p style="' + F + 'font-size:16px;font-weight:700;color:' + C.ink + ';margin:14px 0 4px;padding-left:8px;border-left:4px solid ' + C.ok + '">' + k + '</p>'
      + '<div style="' + F + 'font-size:14px;color:' + C.ink + '">' + v + '</div>').join(''),
    funnel: () => h2('From every bug to the few that decide') + lede(esc($('funlede').textContent))
      + '<table style="border-collapse:collapse;width:100%">' + stages.map((s) => {
        const w = Math.max(0.5, 100 * s.n / max).toFixed(1);
        const bg = { b: C.block, d: C.doubt, mid: C.mid }[s.c] || C.ink;
        return '<tr><td style="' + F + 'font-size:13px;color:' + C.soft + ';padding:4px 10px 4px 0;width:28%">' + esc(s.label) + (s.link[1] ? ' (' + s.link[1] + ')' : '') + '</td>'
          + '<td style="padding:4px 0"><table width="' + w + '%" style="border-collapse:collapse;width:' + w + '%"><tr><td bgcolor="' + bg + '" style="background:' + bg + ';height:14px;font-size:1px;line-height:1px">&nbsp;</td></tr></table></td>'
          + '<td style="' + F + 'font-size:14px;font-weight:600;text-align:right;padding:4px 0 4px 10px;width:4em;color:' + C.ink + '">' + s.link[0] + '</td></tr>';
      }).join('') + '</table>',
    issues: () => h2('Issues to decide') + lede('Each one meets, or may meet, the validation criterion. Red blocks, amber is in doubt.'
      + (shown.length < dec.length ? ' Showing ' + shown.length + ' of ' + dec.length + ', as filtered.' : ''))
      + shown.map((i) => {
        const v = final(i);
        const meta = [pill(v === 'blocks' ? 'Blocks' : 'Doubt', vc(v)), jira(i.key), esc(i.priority), esc(i.criterion || 'no criterion')]
          .concat(i.fixUnknown ? ['Fix unknown'] : [], i.decision ? ['Decided: ' + esc(v) + (i.decision.by ? ' by ' + esc(i.decision.by) : '')] : [], [i.source === 'reused' ? 'verdict reused' : 'judged this run']);
        return '<table style="border-collapse:collapse;width:100%;margin:0 0 12px"><tr><td bgcolor="' + C.panel + '" style="' + F + 'background:' + C.panel + ';border:1px solid ' + C.rule + ';border-left:6px solid ' + vc(v) + ';padding:12px 16px;color:' + C.ink + '">'
          + '<p style="' + F + 'font-size:13px;color:' + C.soft + ';margin:0 0 6px">' + meta.join(' &middot; ') + '</p>'
          + '<h3 style="' + F + 'font-size:17px;color:' + C.ink + ';margin:0 0 6px">' + esc(i.title) + '</h3>'
          + '<p style="' + F + 'font-size:14px;margin:0 0 6px">' + esc(i.reason) + '</p>'
          + (i.quote ? '<p style="' + F + 'font-size:14px;font-style:italic;color:' + C.soft + ';border-left:2px solid ' + C.rule + ';padding-left:10px;margin:0 0 6px">' + esc(i.quote) + '</p>' : '')
          + '<p style="' + F + 'font-size:13px;color:' + C.soft + ';margin:0">' + where(i) + '</p></td></tr></table>';
      }).join(''),
    priority: () => h2('By JIRA priority') + lede(esc($('prilede').textContent))
      + tbl(['Priority', 'Candidates', 'Ruled out at triage', 'Ruled out, deep read', 'Doubt', 'Block'],
        pri.map((x) => [esc(x[0])].concat(x.slice(1).map(pcell))), [1, 2, 3, 4, 5]),
    out: () => {
      const rows = outRows();
      return h2('Ruled out') + lede('Judged not to meet the criterion: read in full (deep read) or obviously not (triage).'
        + (rows.length < outs.length ? ' Showing ' + rows.length + ' of ' + outs.length + ', as filtered.' : ''))
        + tbl(['Issue', 'Priority', 'Judged at', 'Title', 'Why not'],
          rows.map((i) => [jira(i.key), esc(i.priority), i.stage === 'deep' ? 'deep read' : 'triage', esc(i.title), esc(i.reason)]));
    },
    run: () => h2('Run') + '<table style="border-collapse:collapse">' + runRows.map(([k, v]) => '<tr>'
      + '<td style="' + F + 'font-size:14px;color:' + C.soft + ';padding:3px 16px 3px 0;vertical-align:top;white-space:nowrap">' + k + '</td>'
      + '<td style="' + F + 'font-size:14px;color:' + C.ink + ';padding:3px 0;vertical-align:top">' + v + '</td></tr>').join('') + '</table>'
  };
  // The plain text is the copy as the browser lays it out: table rows become tab-separated lines.
  const asText = (html) => {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px';
    d.innerHTML = html;
    document.body.appendChild(d);
    const t = d.innerText;
    d.remove();
    return t;
  };
  // execCommand('copy') with a copy listener works in a sandboxed frame where the async clipboard
  // needs a permission; the async clipboard is the fallback.
  const copy = async (html, text) => {
    let done = false;
    const on = (e) => { if (html) e.clipboardData.setData('text/html', html); e.clipboardData.setData('text/plain', text); e.preventDefault(); done = true; };
    document.addEventListener('copy', on);
    try { document.execCommand('copy'); } catch (e) { /* the async clipboard below */ }
    document.removeEventListener('copy', on);
    if (!done && !html) await navigator.clipboard.writeText(text);
    else if (!done) await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('.cp'); if (!b) return;
    const html = '<div style="' + F + 'color:' + C.ink + '">' + ex[b.dataset.copy]() + '</div>';
    let ok = true;
    try { await copy(html, asText(html)); } catch (err) { ok = false; }
    b.orig = b.orig || b.innerHTML;
    b.innerHTML = ok ? '${icons.ok}' : '${icons.fail}';
    b.classList.toggle('done', ok);
    b.classList.toggle('failed', !ok);
    $('cpst').textContent = ok ? 'Section copied' : 'The browser did not allow the copy';
    clearTimeout(b.timer);
    b.timer = setTimeout(() => { b.innerHTML = b.orig; b.classList.remove('done', 'failed'); }, 2000);
  });

  // Export: the report as saved with the run (report.md), this page, its data, or the printer.
  const mdText = JSON.parse($('md').textContent);
  // Published as a Claude artifact, the page may not download by itself: the viewer's "downloads"
  // capability saves the file, after the viewer confirms. Anywhere else, a link does.
  const host = window.claude && typeof window.claude.use === 'function' ? window.claude.use('downloads').catch(() => null) : null;
  const save = async (text, ext, type, tail = '') => {
    const name = '${base}' + tail + '.' + ext;
    const dl = host && await host;
    if (dl) {
      try {
        await dl.save({ filename: name, data: text });
        return 'Saved ' + name;
      } catch (err) {
        if (err && err.code === 'declined') return 'Export cancelled';
        throw err;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type + (typeof text === 'string' ? ';charset=utf-8' : '') }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return 'Downloading ' + a.download;
  };
  // A print shows every ruled-out issue, the list open and its filters dropped, or, short, only the
  // list's summary line. The browser's own Print gives the full one.
  let printOpen = true;
  const printAll = (open) => {
    if (!open) { $('out').open = false; return; }
    $('q').value = ''; $('qp').value = ''; openOut(); draw();
  };
  addEventListener('beforeprint', () => printAll(printOpen));
  addEventListener('afterprint', () => { printOpen = true; });
  // report.mjs prints the page to report.pdf through "#print" and to report-short.pdf through
  // "#print-short".
  if (location.hash === '#print-short') printOpen = false;
  if (location.hash === '#print' || location.hash === '#print-short') printAll(printOpen);
  // A Claude artifact may not print: there the item saves the PDF published with the page.
  const pdfOf = async (open) => {
    if (!host) { printOpen = open; printAll(open); print(); return ''; }
    const r = await fetch(open ? 'report.pdf' : 'report-short.pdf').catch(() => null);
    if (!r || !r.ok) return 'No PDF was published with this page: export the HTML page and print it from your browser';
    return save(await r.blob(), 'pdf', 'application/pdf', open ? '' : '-short');
  };
  const exports = {
    md: () => save(mdText, 'md', 'text/markdown'),
    html: () => save(pristine, 'html', 'text/html'),
    json: () => save(JSON.stringify(R, null, 2) + '\\n', 'json', 'application/json'),
    copymd: async () => { await copy('', mdText); return 'Markdown copied'; },
    print: () => pdfOf(true),
    printshort: () => pdfOf(false)
  };
  const exb = $('exb'), exm = $('exm');
  const items = () => [...exm.querySelectorAll('[role=menuitem]')];
  const menu = (open, back) => {
    exm.hidden = !open;
    exb.setAttribute('aria-expanded', String(open));
    if (open) items()[0].focus(); else if (back) exb.focus();
  };
  exb.addEventListener('click', () => menu(exm.hidden));
  exb.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); menu(true); } });
  exm.addEventListener('keydown', (e) => {
    const l = items(), i = l.indexOf(document.activeElement);
    const to = { ArrowDown: (i + 1) % l.length, ArrowUp: (i + l.length - 1) % l.length, Home: 0, End: l.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); l[to].focus(); }
    else if (e.key === 'Escape') menu(false, true);
    else if (e.key === 'Tab') menu(false);
  });
  document.addEventListener('click', (e) => { if (!exm.hidden && !e.target.closest('.menu')) menu(false); });
  exm.addEventListener('click', async (e) => {
    const b = e.target.closest('[role=menuitem]'); if (!b) return;
    menu(false, true);
    let msg;
    try { msg = await exports[b.dataset.x](); } catch (err) { msg = 'The browser did not allow this export'; }
    if (msg) $('exst').textContent = msg;
  });
}
</script>
</body>
</html>
`;
writeFileSync(join(dir, 'report.html'), html);
writeFileSync(join(dir, 'report.md'), md);
console.log(join(dir, 'report.html'));
console.log(join(dir, 'report.md'));

// report.pdf and report-short.pdf: the page printed by a headless Chrome, Chromium or Edge (CHROME
// names one found nowhere else), as a browser prints it, with every ruled-out issue or, short, with
// the list closed. A page published where it may not print offers these files instead. No browser,
// or a failed print: no PDF, and the run goes on.
const onPath = (n) => (process.env.PATH || '').split(delimiter).filter(Boolean).map((d) => join(d, n)).find((f) => existsSync(f));
const chrome = [process.env.CHROME,
  ...['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].filter((v) => process.env[v]).flatMap((v) => [
    join(process.env[v], 'Google', 'Chrome', 'Application', 'chrome.exe'), join(process.env[v], 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map(onPath)]
  .find((c) => c && existsSync(c));
for (const [file, hash] of [['report.pdf', 'print'], ['report-short.pdf', 'print-short']]) {
  const pdf = join(dir, file);
  rmSync(pdf, { force: true });
  if (chrome) {
    // A profile of its own, so that a browser the developer has open does not take the job.
    const profile = mkdtempSync(join(tmpdir(), 'qa-report-'));
    spawnSync(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', `--user-data-dir=${profile}`,
      '--virtual-time-budget=20000', `--print-to-pdf=${pdf}`, `${pathToFileURL(join(dir, 'report.html')).href}#${hash}`],
    { stdio: 'ignore', timeout: 180000 });
    rmSync(profile, { recursive: true, force: true });
  }
  // Success is judged on the file, not the exit code, which some platforms get wrong.
  if (existsSync(pdf) && statSync(pdf).size > 0) console.log(pdf);
  else console.error(chrome ? `${file} not written: ${chrome} did not print the page` : `${file} not written: no Chrome, Chromium or Edge found (set CHROME)`);
}
