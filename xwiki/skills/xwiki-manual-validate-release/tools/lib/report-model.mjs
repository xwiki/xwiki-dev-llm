// What report.mjs shows, kept apart from the page so that it can be tested: the verdict derived from
// the issues, their grouping, and the escaping of report.md.

// The skill writes "X" for the version under validation; the report names the version instead. Only
// the run's own wording is changed: `affects` entirely, the reasons where "X" stands for a version.
export function nameVersion(r) {
  const named = (t, all) => String(t ?? '')
    .replace(all ? /(?<![\w.-])X(?![\w.-])/g
      : /(?<=\b(?:[Ii]n|[Aa]ffects?|[Oo]f|[Oo]n|[Tt]han|[Bb]efore|[Aa]fter|[Ff]or) )X\b|\bX(?='s\b)/g, r.version);
  for (const i of r.issues || []) {
    i.affects = named(i.affects, true);
    i.reason = named(i.reason, false);
  }
  return r;
}

// Markdown text inside a line: one line, every inline marker escaped.
export function mdInline(s) {
  return String(s ?? '').replace(/\s*\n\s*/g, ' ').replace(/([\\`*_[\]<>|#~])/g, '\\$1');
}

// Markdown text that may start a line: also nothing at its start that would make it a list item, a
// heading, a quote or a code block. A backslash before ASCII punctuation is always a literal.
export function mdEscape(s) {
  return mdInline(String(s ?? '').trim())
    .replace(/^([-+=])(?=\s|$|[-+=])/, '\\$1')
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2');
}

// What the page and report.md both show, computed once: this function runs in report.mjs for
// report.md and in the page, which is given its source, so it uses no template literal and nothing
// of this module. `esc` makes a text safe for the output format and `link(key, title)` links an issue.
export function derive(R, esc, link) {
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const plural = (n, one, many) => fmt(n) + ' ' + (Number(n) === 1 ? one : (many || one + 's'));
  // The user's decision stands over the model's verdict.
  const final = (i) => (i.decision && i.decision.verdict) || i.verdict;
  // blocks, out (ruled out) or doubt: everything not decided either way, a "possibly" never read in
  // full and an unknown verdict included, so that no issue is left out of the report.
  const group = (i) => {
    const v = final(i);
    return v === 'blocks' ? 'blocks' : (v === 'does-not-block' || v === 'no') ? 'out' : 'doubt';
  };
  const label = (i) => (final(i) === 'blocks' ? 'Blocks' : final(i) === 'possibly' ? 'Not read in full' : 'Doubt');
  const decided = (i) => (i.decision && i.decision.verdict
    ? 'Decided: ' + esc(i.decision.verdict) + (i.decision.by ? ' by ' + esc(i.decision.by) : '')
      + (i.verdict && i.verdict !== i.decision.verdict ? ' (model: ' + esc(i.verdict) + ')' : '')
    : '');
  const issues = R.issues || [];
  const blocks = issues.filter((i) => group(i) === 'blocks');
  const doubts = issues.filter((i) => group(i) === 'doubt');
  const possibles = doubts.filter((i) => final(i) === 'possibly');
  const outs = issues.filter((i) => group(i) === 'out');
  const deepOut = outs.filter((i) => i.stage === 'deep').length;
  // Not validated as soon as one issue blocks, once the user's decisions are applied.
  const ver = !blocks.length;
  const rawVerdict = R.verdict === 'validated' || R.verdict === 'notValidated' ? R.verdict : null;
  const verdictMismatch = !!rawVerdict && (rawVerdict === 'validated') !== ver;
  // The LTS signal holds only for a Validated N.10.x.
  const showLts = !!R.lts && ver && /^\d+\.10\.\d+$/.test(String(R.version));
  // Only an https link to the release note is linked.
  const rnUrl = (() => {
    const u = R.releaseNote && R.releaseNote.url;
    if (!u) return null;
    try { const p = new URL(String(u)); return p.protocol === 'https:' ? p.href : null; } catch (e) { return null; }
  })();
  const ask = 'Proposed on ' + R.date + '. ' + (blocks.length
    ? (blocks.length > 1 ? plural(blocks.length, 'issue') + ' block' : '1 issue blocks') + ' and ' + doubts.length + ' ' + (doubts.length === 1 ? 'is' : 'are') + ' in doubt: you decide each one before anything is recorded.'
    : doubts.length ? 'Nothing blocks; ' + plural(doubts.length, 'issue is', 'issues are') + ' in doubt: you decide each one before anything is recorded.' : 'Nothing blocks and nothing is in doubt.')
    + (possibles.length ? ' Of those in doubt, ' + fmt(possibles.length) + ' ' + (possibles.length === 1 ? 'was' : 'were') + ' never read in full.' : '');
  const keysOf = (list) => list.map((i) => i.key);
  const pr = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial'];
  // A priority outside JIRA's five (or none) counts as "Other", listed and sorted last.
  const prio = (i) => (pr.indexOf(i.priority) >= 0 ? i.priority : 'Other');
  const rank = (i) => { const k = pr.indexOf(i.priority); return k >= 0 ? k : pr.length; };
  const prios = pr.concat(['Other']);
  const order = (a, b) => (group(a) === 'blocks' ? 0 : 1) - (group(b) === 'blocks' ? 0 : 1) || rank(a) - rank(b);
  const dec = blocks.concat(doubts).sort(order);
  const read = issues.filter((i) => i.stage === 'deep' || (group(i) !== 'out' && final(i) !== 'possibly'));
  const stages = (R.stages || []).map((s) => Object.assign({}, s)).concat(
    [{ label: 'Read in full (deep read)', n: read.length, c: 'mid', keys: keysOf(read) }],
    possibles.length ? [{ label: 'Possibly, never read in full', n: possibles.length, c: 'd', keys: keysOf(possibles) }] : [],
    [{ label: 'In doubt', n: doubts.length, c: 'd', keys: keysOf(doubts) },
      { label: 'Block', n: blocks.length, c: 'b', keys: keysOf(blocks) }]);
  // Per priority: the keys of its candidates, then of those ruled out at triage, ruled out after a
  // deep read, in doubt and blocking.
  const pri = prios.map((p) => {
    const of = issues.filter((i) => prio(i) === p);
    const c = (f) => keysOf(of.filter(f));
    return [p, keysOf(of), c((i) => final(i) === 'no'), c((i) => final(i) === 'does-not-block'), c((i) => group(i) === 'doubt'), c((i) => group(i) === 'blocks')];
  }).filter((x) => x[1].length);
  // The user's decisions first, then the deep reads, then by priority.
  const outSorted = outs.slice().sort((a, b) => (a.decision ? 0 : 1) - (b.decision ? 0 : 1)
    || (a.stage === 'deep' ? 0 : 1) - (b.stage === 'deep' ? 0 : 1) || rank(a) - rank(b));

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
  const tokens = (R.tokens || []).reduce((s, t) => s + (Number(t && t.n) || 0), 0);
  return { fmt, plural, final, group, label, decided, issues, blocks, doubts, possibles, outs, deepOut, ver, verdictMismatch, showLts, rnUrl, ask, keysOf, pr, prio, prios, rank, order, dec, stages, pri, outSorted, jurl, jlists, where, reused, tokens };
}
