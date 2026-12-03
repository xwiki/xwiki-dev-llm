/*
 * Building a batch's plan (references/drafting.md, "The plan") from the checker and verifier outputs.
 *
 * Everything mechanical is done here: the merge groups become one `create` each, the extends of one open
 * issue one `rewrite` (links, h4 sections, re-pinned links) or a `comment`, the verified claims their
 * status objects, the verifier disagreements gaps. What only a human or an LLM can decide is asked for,
 * never picked: the fields of each project's new issues and one summary for an issue several tests
 * extend come from the overrides file, and inconsistent drafts are errors to redo.
 */

import { escapeMarkup } from './jira-markup.mjs';
import { JIRA_TEXT_LIMIT } from './plan.mjs';
import { linksTest } from './refs.mjs';
import { repinLinks } from './repin.mjs';

const CLAIMS = { FULLY_COVERED: 'covered', NOT_AUTOMATABLE: 'not-automatable', OBSOLETE: 'obsolete' };

/** A manual test's title without decorations such as `[Since XWiki 12.6]` (brackets break a link label). */
export const cleanTitle = title => String(title).replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s+/g, ' ').trim();

/** The last entry per ref, in first-seen order: a re-run of an entry replaces it. */
export function latestByRef(entries) {
  const byRef = new Map();
  for (const e of entries) byRef.set(e.ref, e);
  return [...byRef.values()];
}

/** The open issues the plan rewrites, whose live text the builder needs. */
export const rewriteKeys = checks => [...new Set(latestByRef(checks)
  .filter(e => e.action === 'extend' && e.extendKind === 'rewrite' && e.extendKey).map(e => e.extendKey))];

/** `<repo> <sha>` lines (code-shas.txt) as {repo: sha}. */
export const parseShas = text => Object.fromEntries(String(text).split(/\r?\n/).map(l => l.trim().split(/\s+/))
  .filter(p => p.length === 2));

// JIRA may hold a text edited in its UI with CRLF line ends.
const normalized = text => String(text ?? '').replace(/\r\n/g, '\n');

const linkLine = c => `* [${cleanTitle(c.title)}|${c.url}]`;

/** Whether a section is already in one of the texts, as drafted or as the preview escaped it. */
const holds = (texts, section) => texts.some(t => t.includes(section) || t.includes(escapeMarkup(section)));

/** The title of the comments holding the added sections of a rewrite too long for one description. */
export const SPILL_TITLE = 'h3. Missing automated coverage of the added manual tests';
const SPILL_POINTER = /^The missing automated coverage of each manual test added to this issue is in the comments? below\.$/m;
const spillPointer = n => `The missing automated coverage of each manual test added to this issue is in the comment${n > 1 ? 's' : ''} below.`;

/**
 * The sections as comments of at most `limit` characters once escaped, each starting with SPILL_TITLE,
 * or null when one section alone is too long.
 */
export function spillComments(sections, limit = JIRA_TEXT_LIMIT) {
  const comments = [];
  let current = SPILL_TITLE;
  for (const section of sections) {
    const next = `${current}\n\n${section}`;
    if (escapeMarkup(next).length <= limit) {
      current = next;
    } else if (current !== SPILL_TITLE && escapeMarkup(`${SPILL_TITLE}\n\n${section}`).length <= limit) {
      comments.push(current);
      current = `${SPILL_TITLE}\n\n${section}`;
    } else {
      return null;
    }
  }
  return current === SPILL_TITLE ? comments : [...comments, current];
}

/**
 * The description with the tests linked (a single link turned into a list) and the h4 sections added,
 * except those already in it or in one of its comments.
 */
function extendDescription(description, tests, sections, comments = []) {
  let d = description;
  const links = tests.filter(t => !linksTest(d, t.ref)).map(linkLine);
  if (links.length) {
    const one = d.match(/^The manual test is here: *(.+)$/m);
    if (one) {
      d = d.replace(one[0], () => `The manual tests are here:\n* ${one[1].trim()}\n${links.join('\n')}`);
    } else {
      const lines = d.split('\n');
      let i = lines.findIndex(l => /^The manual tests are here:/.test(l));
      if (i < 0) return null;
      for (i++; /^\* /.test(lines[i] ?? ''); i++);
      lines.splice(i, 0, ...links);
      d = lines.join('\n');
    }
  }
  // The live text holds a section as the preview escaped it.
  const added = sections.filter(s => !holds([d, ...comments], s));
  if (!added.length) return d;
  const block = `${added.join('\n\n')}\n\n`;
  const lines = d.split('\n');
  let at = lines.findIndex(l => /^Suggested location:/.test(l));
  if (at < 0) at = lines.findLastIndex(l => /^_.+_\s*$/.test(l));
  if (at < 0) return `${d.replace(/\s*$/, '')}\n\n${block.trimEnd()}`;
  const head = lines.slice(0, at).join('\n').replace(/\s*$/, '');
  return `${head}\n\n${block}${lines.slice(at).join('\n')}`;
}

/**
 * The plan, or the errors that stop it. Inputs:
 * - checks: every checker output entry (later files last), verifications: every verifier output entry;
 * - candidates: candidates.json (title and URL of each test);
 * - overrides: {fields: {<project>: {affects, components}}, summaries: {<issue key>: <summary>},
 *   pins: {<old link>: <link pinned by hand>}};
 * - originals: {<key>: {summary, description, resolution, comments}} read live from JIRA, for the rewrites
 *   (comments: the bodies of its comments);
 * - shas: {repo: sha} of code-shas.txt; date: YYYY-MM-DD; readLines: see repin.mjs.
 * @returns {{plan, errors: string[], problems: string[], repinned: {kept, moved}}} `problems` are links
 * to pin by hand in overrides.pins (the preview rejects them); `errors` mean no plan.
 */
export function buildPlan({ checks, verifications = [], candidates, overrides = {}, originals = {}, shas, date, readLines }) {
  const errors = [];
  const problems = [];
  const repinned = { kept: 0, moved: 0 };
  const entries = latestByRef(checks);
  const verdicts = new Map(latestByRef(verifications).map(v => [v.ref, v]));
  const cand = new Map(candidates.map(c => [c.ref, c]));
  const plan = { review: { date, platformSha: shas['xwiki-platform'], shas }, disagreements: [], jira: [], status: [] };
  const issueOf = {};
  const test = ref => cand.get(ref) ?? (errors.push(`${ref}: not in candidates.json`), { ref, title: ref, url: '' });

  // Claims that stop or retire a manual test need the verifier; a disagreement makes the entry a gap.
  const outcome = new Map();
  for (const e of entries) {
    const verdict = e.verdict === 'CONTRIB' ? e.contribVerdict : e.verdict;
    const claim = e.action === 'close' ? 'close' : CLAIMS[verdict];
    // A verdict is on one claim: a re-run that changed the claim needs its own.
    const found = verdicts.get(e.ref);
    const v = found && (!claim || found.claim === claim) ? found : undefined;
    if (v?.verdict === 'disagree') {
      plan.disagreements.push({ ref: e.ref, checker: v.claim, verifier: `${v.reason}${v.missing ? ` Missing: ${v.missing}` : ''}` });
    }
    if (claim) {
      if (v?.verdict === 'disagree') {
        errors.push(`${e.ref}: the verifier disagrees with "${v.claim}": re-run the checker on it with the verifier's missing parts so it drafts the gap, and pass that output last`);
      } else if (v?.verdict !== 'agree') {
        errors.push(`${e.ref}: its ${claim} claim has no verifier verdict${found ? ` (the verifier judged "${found.claim}")` : ''}: verify it (step 4)`);
      }
      if (claim === 'not-automatable' && !e.notAutomatableReason) errors.push(`${e.ref}: NOT_AUTOMATABLE needs notAutomatableReason`);
      if (claim === 'obsolete' && (!e.obsolete?.feature || !e.obsolete.removedBy)) errors.push(`${e.ref}: OBSOLETE needs obsolete.feature and obsolete.removedBy`);
    } else if (e.action !== 'create' && e.action !== 'extend') {
      errors.push(`${e.ref}: a gap (${verdict}) needs action create or extend, not '${e.action}'`);
    }
    outcome.set(e.ref, { verdict, claim, v });
  }

  // One create per merge group, its drafts identical.
  const groups = new Map();
  for (const e of entries.filter(x => x.action === 'create')) {
    const g = e.mergeGroup || e.ref;
    groups.set(g, [...(groups.get(g) ?? []), e]);
  }
  const fields = overrides.fields ?? {};
  const unfielded = new Set();
  for (const [g, es] of groups) {
    const [first] = es;
    const project = first.project || 'XWIKI';
    if (es.some(e => (e.project || 'XWIKI') !== project || e.jiraSummary !== first.jiraSummary || e.jiraDescription !== first.jiraDescription)) {
      errors.push(`merge group ${g}: the drafts of ${es.map(e => e.ref).join(', ')} differ (project, jiraSummary or jiraDescription): make them one identical draft`);
      for (const e of es) issueOf[e.ref] = g;
      continue;
    }
    for (const e of es) if (!linksTest(first.jiraDescription, e.ref)) errors.push(`merge group ${g}: its description does not link ${e.ref}`);
    if (escapeMarkup(first.jiraDescription).length > JIRA_TEXT_LIMIT) {
      errors.push(`merge group ${g}: its description is over JIRA's limit of ${JIRA_TEXT_LIMIT} characters: split the group`);
    }
    const f = fields[project];
    if (!f?.affects || !f.components) unfielded.add(project);
    const id = `n${plan.jira.filter(x => x.action === 'create').length + 1}`;
    plan.jira.push({ id, action: 'create', project, summary: first.jiraSummary, description: first.jiraDescription,
      affects: f?.affects, components: f?.components, refs: es.map(e => e.ref) });
    for (const e of es) issueOf[e.ref] = `@${id}`;
  }
  for (const p of unfielded) {
    errors.push(`new ${p} issues: set fields.${p} {affects, components} in the overrides file (kb/servers/jira.md, "testneeded issues"; a contrib tracker: its own)`);
  }

  // One rewrite per extended issue, from its live text.
  const rewrites = new Map();
  for (const e of entries.filter(x => x.action === 'extend' && x.extendKind === 'rewrite')) {
    rewrites.set(e.extendKey, [...(rewrites.get(e.extendKey) ?? []), e]);
  }
  const summaries = overrides.summaries ?? {};
  const pins = overrides.pins ?? {};
  for (const [key, es] of rewrites) {
    for (const e of es) issueOf[e.ref] = key;
    const o = originals[key];
    if (!o) {
      errors.push(`${key}: its live text could not be read`);
      continue;
    }
    if (o.resolution) {
      errors.push(`${key}: resolved (${o.resolution}): extend an open issue or create one for ${es.map(e => e.ref).join(', ')}`);
      continue;
    }
    const bad = es.filter(e => !/^h4\. /.test(String(e.extendText ?? '').trim()));
    if (bad.length) {
      errors.push(`${key}: the extendText of ${bad.map(e => e.ref).join(', ')} must be its h4. section only (the summary goes in extendSummary, the link is added here)`);
      continue;
    }
    const comments = (o.comments ?? []).map(normalized);
    const tests = es.map(e => test(e.ref));
    const sections = es.map(e => e.extendText.trim()).filter(t => !holds(comments, t));
    let description = extendDescription(normalized(o.description), tests, sections, comments);
    if (description === null) {
      errors.push(`${key}: no "The manual test is here:" or "The manual tests are here:" line to add the links to`);
      continue;
    }
    // Already extended (a rebuild after the apply): nothing to write, whatever the summary.
    if (description === normalized(o.description) && !summaries[key]) continue;
    const proposed = [...new Set(es.map(e => e.extendSummary).filter(Boolean))];
    const summary = summaries[key] ?? (proposed.length === 1 && es.every(e => e.extendSummary) ? proposed[0] : null);
    if (!summary) {
      errors.push(`${key}: extended for ${es.map(e => e.ref).join(', ')}: set summaries["${key}"] in the overrides file to one summary covering the issue and every added test${proposed.length ? ` (proposed: ${proposed.map(s => `"${s}"`).join('; ')})` : ''}`);
      continue;
    }
    // Links pinned by hand (overrides.pins) first, the others re-pinned.
    const repin = text => {
      const r = repinLinks(Object.entries(pins).reduce((d, [from, to]) => d.split(from).join(to), text), shas, readLines);
      repinned.kept += r.kept;
      repinned.moved += r.moved;
      problems.push(...r.problems.map(p => `${key}: ${p}`));
      return r.text;
    };
    // Too long for JIRA: the description gets the links and a pointer, the added sections go to comments.
    let spilled = [];
    if (escapeMarkup(description).length > JIRA_TEXT_LIMIT) {
      const added = sections.filter(t => !holds([normalized(o.description)], t));
      spilled = spillComments(added);
      if (!spilled) {
        errors.push(`${key}: one added section of ${es.map(e => e.ref).join(', ')} is over JIRA's limit of ${JIRA_TEXT_LIMIT} characters on its own: shorten it`);
        continue;
      }
      description = extendDescription(normalized(o.description), tests, [], comments);
      if (!SPILL_POINTER.test(description)) description = `${description.replace(/\s*$/, '')}\n\n${spillPointer(spilled.length)}`;
      if (escapeMarkup(description).length > JIRA_TEXT_LIMIT) {
        errors.push(`${key}: over JIRA's limit of ${JIRA_TEXT_LIMIT} characters even without the added sections: create a new issue for ${es.map(e => e.ref).join(', ')}`);
        continue;
      }
    }
    const refs = es.map(e => e.ref);
    if (description !== normalized(o.description) || summary !== o.summary) {
      plan.jira.push({ id: `e${plan.jira.filter(x => x.action === 'rewrite').length + 1}`, action: 'rewrite', key,
        original: { summary: o.summary, description: o.description ?? '' }, summary, description: repin(description), refs });
    }
    for (const body of spilled) {
      plan.jira.push({ id: `c${plan.jira.filter(x => x.action === 'comment').length + 1}`, action: 'comment', key, body: repin(body), refs });
    }
  }

  // Comments, then closes.
  for (const e of entries.filter(x => x.action === 'extend' && x.extendKind === 'comment')) {
    const t = test(e.ref);
    const text = String(e.extendText ?? '').trim();
    const body = linksTest(text, e.ref) ? text : `This also covers the manual test [${cleanTitle(t.title)}|${t.url}].\n\n${text}`;
    if (escapeMarkup(body).length > JIRA_TEXT_LIMIT) errors.push(`${e.ref}: its comment on ${e.extendKey} is over JIRA's limit of ${JIRA_TEXT_LIMIT} characters: shorten it`);
    plan.jira.push({ id: `c${plan.jira.filter(x => x.action === 'comment').length + 1}`, action: 'comment', key: e.extendKey, body, refs: [e.ref] });
    issueOf[e.ref] = e.extendKey;
  }
  for (const e of entries.filter(x => x.action === 'extend' && !['rewrite', 'comment'].includes(x.extendKind))) {
    errors.push(`${e.ref}: extend needs extendKey and extendKind rewrite or comment`);
  }
  const extended = new Set(entries.filter(x => x.action === 'extend').map(x => x.extendKey));
  for (const e of entries.filter(x => x.action === 'close')) {
    const { v } = outcome.get(e.ref);
    if (extended.has(e.close?.key)) {
      errors.push(`${e.ref}: ${e.close.key} is to close, but the batch also extends it for another test: keep it open (re-check ${e.ref})`);
      continue;
    }
    if (!e.close?.key || !e.close.resolution) {
      errors.push(`${e.ref}: close needs close.key and close.resolution`);
      continue;
    }
    const t = test(e.ref);
    const proof = (e.proof ?? []).map(p => `* ${p.regression} -> [${p.method}|${p.url}]: ${p.assertion}`).join('\n');
    const body = `The manual test [${cleanTitle(t.title)}|${t.url}] is covered:\n${proof}${e.close.note ? `\n\n${e.close.note}` : ''}`;
    plan.jira.push({ id: `x${plan.jira.filter(x => x.action === 'close').length + 1}`, action: 'close', key: e.close.key,
      resolution: e.close.resolution, body, proof: e.proof, verifier: v && { verdict: v.verdict, reason: v.reason }, refs: [e.ref] });
  }

  // The status object of every test.
  for (const e of entries) {
    const { verdict, claim, v } = outcome.get(e.ref);
    const notes = e.staleExpected ? [`Expected result to update by the QA team: ${String(e.staleExpected).trim().replace(/\.?$/, '.')}`] : [];
    const verifier = v && { verdict: v.verdict, reason: v.reason };
    if (claim === 'covered' || claim === 'close') {
      plan.status.push({ ref: e.ref, status: 'Automated', tests: [...new Set((e.proof ?? []).map(p => p.url))], proof: e.proof,
        ...(claim === 'close' && e.close?.key ? { jira: [e.close.key] } : {}), verifier, notes });
    } else if (claim === 'not-automatable') {
      plan.status.push({ ref: e.ref, status: 'Not Automatable', notes: [e.notAutomatableReason, ...notes].filter(Boolean), verifier });
    } else if (claim === 'obsolete') {
      plan.status.push({ ref: e.ref, notes: [`Proposed as obsolete: ${e.obsolete?.feature} was removed by ${e.obsolete?.removedBy}; to be confirmed by the QA team, who then deprecate the test.`, ...notes], verifier });
    } else if (issueOf[e.ref]) {
      plan.status.push({ ref: e.ref, status: 'Needs Automated Test', jira: [issueOf[e.ref]], notes });
    } else if (e.action === 'create' || e.action === 'extend') {
      errors.push(`${e.ref}: no outcome (verdict ${verdict}, action ${e.action})`);
    }
  }
  return { plan, errors: [...new Set(errors)], problems, repinned };
}
