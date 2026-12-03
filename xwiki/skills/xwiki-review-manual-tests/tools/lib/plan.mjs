/*
 * The plan of one review batch: every JIRA and test.xwiki.org write, as previewed and approved.
 * Its format is in references/drafting.md. The apply step writes exactly the approved bytes: the
 * preview prints the plan's hash, and apply refuses a plan whose hash differs.
 */

import { createHash } from 'node:crypto';
import { markerLine } from './selection.mjs';

export const JIRA_BROWSE = 'https://jira.xwiki.org/browse/';
export const STATUSES = ['Automated', 'Needs Automated Test', 'Not Automatable'];
/** The most characters JIRA accepts in a description or a comment (HTTP 400 beyond). */
export const JIRA_TEXT_LIMIT = 32767;
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const PINNED_TEST = /^https:\/\/github\.com\/xwiki(-contrib)?\/[\w.-]+\/blob\/[0-9a-f]{40}\/\S+#L\d+(-L\d+)?$/;

export const planHash = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

/** A digest of one plan item: the apply log skips an item only when this digest is the one it applied. */
export const itemDigest = item => planHash(JSON.stringify(item));

const GITHUB_LINK = /https:\/\/github\.com\/(xwiki|xwiki-contrib)\/([\w.-]+)\/blob\/([^/\s|\]]+)\//g;

/** The GitHub links of a text not pinned to the batch's recorded commit of their repository. */
export function unpinnedLinks(text, shas) {
  return [...String(text ?? '').matchAll(GITHUB_LINK)].filter(m => shas[m[2]] !== m[3]).map(m => m[0]);
}

function checkProof(at, item, errors) {
  if (!item.proof?.length || item.proof.some(p => !p.regression || !p.method || !p.assertion || !p.url)) {
    errors.push(`${at}: needs its proof, one {regression, method, assertion, url} per regression the manual test guards against`);
  }
}

// A claim that stops or retires a manual test is applied only once a blind verifier agreed with it.
function checkVerified(at, item, errors) {
  if (item.verifier?.verdict !== 'agree' || !item.verifier.reason) {
    errors.push(`${at}: needs verifier {verdict: "agree", reason}; a disagreement turns the outcome into the gap the verifier names`);
  }
}

/** The full marker line of the plan's review. */
export const planMarker = plan => markerLine(plan.review.date, plan.review.platformSha);

/** The plan's errors, [] when it can be previewed and applied. */
export function validatePlan(plan) {
  const errors = [];
  const r = plan.review ?? {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date ?? '')) errors.push('review.date: YYYY-MM-DD expected');
  if (!/^[0-9a-f]{40}$/.test(r.platformSha ?? '')) errors.push('review.platformSha: the full SHA expected');
  const shas = r.shas ?? {};
  if (shas['xwiki-platform'] !== r.platformSha) errors.push('review.shas: the recorded commit of each checkout (code-shas.txt), xwiki-platform\'s equal to platformSha');
  const pinned = (at, ...texts) => {
    for (const link of texts.flatMap(t => unpinnedLinks(t, shas))) errors.push(`${at}: link not pinned to the recorded commit: ${link}`);
  };
  const ids = new Set();
  const filed = new Map();
  for (const [i, x] of (plan.jira ?? []).entries()) {
    const at = `jira[${i}] ${x.id ?? ''}`;
    if (!x.id || ids.has(x.id)) errors.push(`${at}: a unique id is required`);
    ids.add(x.id);
    if (x.action === 'create') {
      if (!x.project || !x.summary || !x.description || !x.affects) errors.push(`${at}: create needs project, summary, description, affects`);
      if (!x.refs?.length) errors.push(`${at}: create needs the refs of the manual tests it is for`);
      for (const ref of x.refs ?? []) {
        if (filed.has(ref)) errors.push(`${at}: ${ref} is already filed by ${filed.get(ref)}: one issue per test (merge them)`);
        filed.set(ref, x.id);
      }
    } else if (x.action === 'rewrite') {
      if (!KEY.test(x.key ?? '') || !x.summary || !x.description || !x.original?.description) errors.push(`${at}: rewrite needs key, summary, description and the original`);
    } else if (x.action === 'comment') {
      if (!KEY.test(x.key ?? '') || !x.body) errors.push(`${at}: comment needs key and body`);
    } else if (x.action === 'close') {
      if (!KEY.test(x.key ?? '') || !x.resolution || !x.body) errors.push(`${at}: close needs key, resolution and the explaining body`);
      if (x.resolution === 'Won\'t Fix') {
        if (!x.qaConfirmed) errors.push(`${at}: closing the issue of an obsolete test waits for the QA team's confirmation (qaConfirmed: true)`);
      } else {
        checkProof(at, x, errors);
      }
      checkVerified(at, x, errors);
    } else {
      errors.push(`${at}: unknown action '${x.action}'`);
    }
    if ((x.summary ?? '').length > 255) errors.push(`${at}: summary over 255 characters`);
    pinned(at, x.description, x.body);
    for (const text of [x.description, x.body]) {
      if ((text ?? '').length > JIRA_TEXT_LIMIT) {
        errors.push(`${at}: ${text.length} characters, over JIRA's limit of ${JIRA_TEXT_LIMIT}: a rewrite moves its added sections to comments (build-plan.mjs does it), a new issue splits its merge group`);
      }
    }
  }
  for (const [i, s] of (plan.status ?? []).entries()) {
    const at = `status[${i}] ${s.ref ?? ''}`;
    if (!s.ref) errors.push(`${at}: ref required`);
    // No status keeps the current one: an obsolete proposal or a stale expected result only adds notes.
    if (s.status === undefined ? !s.notes?.length : !STATUSES.includes(s.status)) errors.push(`${at}: status must be one of ${STATUSES.join(', ')}, or omitted with notes`);
    for (const j of s.jira ?? []) {
      if (j.startsWith('@') ? !ids.has(j.slice(1)) : !KEY.test(j)) errors.push(`${at}: jira '${j}' is neither a key nor @<id of a jira item>`);
    }
    if (s.status === 'Automated' && !s.tests?.length) errors.push(`${at}: Automated needs the covering tests`);
    for (const t of s.tests ?? []) if (!PINNED_TEST.test(t)) errors.push(`${at}: test link not pinned to a commit with #L: ${t}`);
    pinned(at, ...(s.tests ?? []), ...(s.proof ?? []).map(p => p.url));
    if (s.status === 'Automated') checkProof(at, s, errors);
    const obsolete = (s.notes ?? []).some(n => n.startsWith('Proposed as obsolete'));
    if (s.status === 'Automated' || s.status === 'Not Automatable' || obsolete) checkVerified(at, s, errors);
    if (s.status === 'Needs Automated Test' && !s.jira?.length) errors.push(`${at}: Needs Automated Test needs its issue`);
    if (s.status === 'Not Automatable' && !s.notes?.length) errors.push(`${at}: Not Automatable needs the reason in notes`);
    if (s.deprecate && (!obsolete || !s.qaConfirmed)) errors.push(`${at}: deprecate needs the "Proposed as obsolete" notes line naming the removed feature, and qaConfirmed: true`);
  }
  return errors;
}

/** Each status item's jira entries as full issue URLs, `@id` resolved through the keys created so far. */
export function jiraUrls(item, createdKeys) {
  return (item.jira ?? []).map(j => {
    const key = j.startsWith('@') ? createdKeys[j.slice(1)] : j;
    if (!key) throw new Error(`${item.ref}: ${j} has no created issue yet`);
    return JIRA_BROWSE + key;
  });
}

/**
 * The status object's new properties from its current ones (or {} when it has none): the plan's status,
 * issues and tests replace the old values when given; notes keep every old line, add the new ones not
 * already there, and end with the marker.
 */
export function statusProps(current, item, urls, marker) {
  const old = String(current.notes ?? '').split('\n').filter(l => l.trim());
  const add = [...(item.notes ?? []), marker].filter(l => !old.includes(l));
  return {
    status: item.status ?? current.status ?? '',
    jira: urls.length ? urls.join(' ') : current.jira ?? '',
    tests: item.tests?.length ? item.tests.join('\n') : current.tests ?? '',
    notes: [...old, ...add].join('\n'),
  };
}

/**
 * The value sent over REST: the status StaticList splits on spaces, so they are escaped
 * (kb/testing/manual-tests.md).
 */
export const restValue = (name, value) => (name === 'status' ? value.replace(/ /g, '\\ ') : value);
