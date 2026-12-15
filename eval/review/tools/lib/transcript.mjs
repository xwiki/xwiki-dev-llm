// Pure readers of Claude Code transcripts: the stream-json of a headless run and the per-agent .jsonl
// files a session keeps under <config>/projects/<slug>/<session>/subagents/.

/** Parsed lines of a .jsonl text; unparsable lines are skipped. */
export function parseJsonl(text) {
  return String(text).split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

const textOf = (message) => {
  const c = message?.content;
  if (typeof c === 'string') return c;
  return (c || []).filter((x) => x.type === 'text').map((x) => x.text).join('');
};

/** What the author would see of a skill run's output: from the marker or disclaimer on. */
export function visible(text) {
  const i = String(text).search(/<!-- xwiki-review|> \*\*Automated review|### Automated review/);
  return i >= 0 ? text.slice(i) : text;
}

/**
 * The review a run produced. `plain`: the final result. `skill`: the last main-session assistant
 * message containing `### Automated review` (a run's final message can be a late check-in, not the
 * comment), cut to what the author would see; the final result when no message has it.
 */
export function extractReview(events, mode) {
  const results = events.filter((e) => e.type === 'result');
  const final = results.at(-1)?.result ?? '';
  if (mode !== 'skill') return final;
  const has = (t) => String(t || '').includes('### Automated review');
  // A result repeats the turn's last assistant message, so the last stream position wins either way.
  const last = [...events].reverse().find((e) => (e.type === 'assistant' && !e.parent_tool_use_id && has(textOf(e.message)))
    || (e.type === 'result' && has(e.result)));
  if (!last) return final;
  return visible(last.type === 'result' ? last.result : textOf(last.message));
}

/** Session id, model, CLI version, cost (the last result's cumulative total) and turns of a run. */
export function runStats(events) {
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init') || {};
  const results = events.filter((e) => e.type === 'result');
  const last = results.at(-1) || {};
  return {
    sessionId: init.session_id ?? last.session_id ?? null,
    model: init.model ?? null,
    cliVersion: init.claude_code_version ?? null,
    memoryPaths: init.memory_paths ?? null,
    cost: Math.max(0, ...results.map((r) => r.total_cost_usd || 0)),
    turns: results.reduce((n, r) => n + (r.num_turns || 0), 0),
    isError: Boolean(last.is_error),
    resultText: last.result ?? '',
  };
}

/** Every tool call of a list of events: { name, input }. */
export function toolCalls(events) {
  return events.filter((e) => e.type === 'assistant').flatMap((e) =>
    (Array.isArray(e.message?.content) ? e.message.content : []).filter((x) => x.type === 'tool_use').map((x) => ({ name: x.name, input: x.input || {} })));
}

/**
 * Tool calls that broke (or tried to break) the blind setup: the web tools, gh, a git command that
 * reaches a remote, or any command naming github.com other than the plugin's own repo.
 */
export function leaks(calls) {
  return calls.filter(({ name, input }) => {
    if (name === 'WebFetch' || name === 'WebSearch') return true;
    if (name.startsWith('mcp__') && /fetch|web|url|http|github/i.test(name)) return true;
    if (name !== 'Bash') return false;
    const cmd = String(input.command || '');
    return /(^|[\s;&|(])gh\s/.test(cmd) || /git(\s+-[Cc]\s+\S+|\s+--?[\w-]+(=\S+)?)*\s+(fetch|pull|push|ls-remote|clone)\b/.test(cmd)
      || (/github\.com/.test(cmd) && !/xwiki-dev-llm/.test(cmd));
  }).map(({ name, input }) => `${name}: ${String(input.command || input.url || input.query || JSON.stringify(input)).slice(0, 300)}`);
}

/**
 * One sub-agent transcript as { role, kind, prompt, output }: kind is `reviewer`, `verifier` or
 * `other`, role the reviewer's name (Correctness, Design, …) or the verifier's label.
 */
export function subagent(events) {
  const first = events.find((e) => e.type === 'user');
  const prompt = textOf(first?.message);
  // A Workflow agent answers through a StructuredOutput tool call, not text.
  const outs = events.filter((e) => e.type === 'assistant').map((e) => textOf(e.message) || (Array.isArray(e.message?.content)
    ? e.message.content.filter((x) => x.type === 'tool_use' && x.name === 'StructuredOutput').map((x) => JSON.stringify(x.input)).join('') : '')).filter(Boolean);
  const output = outs.at(-1) || '';
  let kind = 'other', role = '';
  // The orchestrator words each prompt itself, so fall back on the instructions file it points to:
  // verifier.md for a verifier (whose prompt may also name reviewers.md), else reviewers.md; a reviewer
  // with no role named covers every area (the `gen` arm's generalists).
  const rev = prompt.match(/(?:You are the|Role:) \*{0,2}([A-Za-z -]+?)\*{0,2} reviewer/)
    || prompt.match(/own role section "## ([A-Za-z -]+)"/);
  if (/You are (a|the|an independent) verifier/i.test(prompt) || /references\/verifier\.md|verify-brief|Finding to verify:/.test(prompt)) { kind = 'verifier'; role = 'verifier'; }
  else if (rev) { kind = 'reviewer'; role = rev[1].trim(); }
  else if (/references\/reviewers\.md/.test(prompt)) { kind = 'reviewer'; role = 'Generalist'; }
  return { kind, role, prompt, output, sessionId: events.find((e) => e.sessionId)?.sessionId ?? null };
}

/** A verifier's verdict from its final message: `keep` or `drop`, with the severity when given. */
export function verifierVerdict(output) {
  const t = String(output).slice(0, 600).toLowerCase();
  const keep = /\bkeep\b/.test(t);
  const drop = /\b(drop|noise|reject|discard|false)\b/.test(t);
  const sev = t.match(/\b(blocker|major|minor|suggestion|nit)\b/)?.[1] ?? null;
  return { verdict: keep && !(drop && t.search(/\b(drop|noise|reject|discard)\b/) < t.search(/\bkeep\b/)) ? 'keep' : drop ? 'drop' : 'unknown', severity: sev };
}
