// One arm on one case, headless and blind: no gh, no web fetch/search, no git fetch/pull/push, a
// checkout whose history stops at the pre-review commit; every tool call (the sub-agents' included) is
// audited afterwards.
// usage: node run.mjs <cases.json> <case-id> <arm> --plugin <plugin's xwiki/ dir>
//          [--mode plain|skill] [--model opus] [--worktree <name>] [--timeout-min 50] [--prior-run <arm>] [--bench dir] [--out dir]
// mode defaults to `plain` for an arm named plain*, else `skill`; the worktree to repos/<id>-wt-<arm>.
// Writes runs/<id>/<arm>/: transcript.jsonl, stderr.txt, result.md (the final result), review.md (what is
// judged), meta.json, status.txt, leak-audit.txt, subagents/*.jsonl (copied from the session's directory).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { limitReset } from './lib/claude.mjs';
import { ensureCaseRepo, ensureWorktree, headOf, resetWorktree } from './lib/checkout.mjs';
import { claudeConfigDir, isMain, loadCases, outRoot, parseArgs, reposDir, runDir, writeJson } from './lib/common.mjs';
import { extractReview, leaks, parseJsonl, runStats, toolCalls } from './lib/transcript.mjs';

const BLIND = 'Do not post anything anywhere; print the review to stdout. Do not look up the pull request or its comments, do not use gh, and do not fetch anything from github.com. For a JIRA issue use only its title, description and fix versions, never its comments.';

/** The prompt of an arm (pure). */
export function armPrompt(mode, { repo, base, head, cutoff, pr }) {
  if (mode === 'plain') {
    return `Review the changes in commit range ${base}..${head} of this repo (REPO is ${repo}), as a committer reviewing a pull request. ${BLIND}`;
  }
  return `/xwiki:xwiki-review Input: COMMITS ${base}..${head} (the worktree HEAD is ${head}; REPO is ${repo}). Security depth: quick — decided, do not ask. `
    + `This is an unattended dry run: never ask a question; run pack.mjs with the extra options --cutoff ${cutoff} --exclude-pr ${pr} `
    + '(the pack tool itself may call GitHub; you may not), ignore a marker-based stop, and do not stop at the trivial-change judgement — '
    + `this change is to be reviewed. At the posting step, print the final comment to stdout instead of posting it, then end your answer with that comment. ${BLIND}`;
}

/** The sub-agent transcripts of a session, found by its id under the Claude config dir's projects/. */
export function sessionSubagentsDir(sessionId, config = claudeConfigDir()) {
  const projects = path.join(config, 'projects');
  if (!sessionId || !fs.existsSync(projects)) return null;
  for (const p of fs.readdirSync(projects)) {
    const d = path.join(projects, p, sessionId, 'subagents');
    if (fs.existsSync(d)) return d;
  }
  return null;
}

/** The transcript dirs a session's Workflow calls printed ("Transcript dir: …" in their tool results). */
export function workflowTranscriptDirs(events) {
  const dirs = new Set();
  for (const e of events) {
    if (e.type !== 'user' || !Array.isArray(e.message?.content)) continue;
    for (const c of e.message.content) {
      if (c.type !== 'tool_result') continue;
      const text = typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('\n');
      for (const m of text.matchAll(/Transcript dir: (.+)/g)) dirs.add(m[1].trim());
    }
  }
  return [...dirs];
}

/** Agents a workflow journal says started but whose transcript is not in `dir` (recursive). */
export function missingWorkflowAgents(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir, { recursive: true });
  const have = new Set(files.map((f) => path.basename(f).match(/^agent-(.+)\.jsonl$/)?.[1]).filter(Boolean));
  const missing = [];
  for (const j of files.filter((f) => path.basename(f) === 'journal.jsonl')) {
    for (const l of fs.readFileSync(path.join(dir, j), 'utf8').split('\n')) {
      try { const e = JSON.parse(l); if (e.type === 'started' && e.agentId && !have.has(e.agentId)) missing.push(e.agentId); } catch { /* partial line */ }
    }
  }
  return missing;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [casesPath, id, arm] = args._;
  if (!arm || !args.plugin) {
    console.error('usage: node run.mjs <cases.json> <case-id> <arm> --plugin <xwiki plugin dir> [--mode plain|skill] [--model opus]');
    process.exit(2);
  }
  const c = loadCases(casesPath).find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id} in ${casesPath}`);
  const mode = args.mode || (arm.startsWith('plain') ? 'plain' : 'skill');
  const plugin = path.resolve(args.plugin);
  const repos = reposDir(args);
  const { repo, base } = ensureCaseRepo(repos, c, args.src);
  const head = headOf(repo);
  const wt = ensureWorktree(repos, c, args.worktree || arm);
  resetWorktree(wt, head);
  const out = runDir(args, id, arm);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  // --prior-run <arm>: a skill variant that verifies another arm's review instead of writing its own is
  // given that arm's review.md of the same case (copied to prior/, away from runs/, which holds the other
  // arms' reviews).
  let prompt = armPrompt(mode, { repo: c.repo, base, head, cutoff: c.cutoff, pr: c.pr });
  if (args['prior-run']) {
    const prior = path.join(outRoot(args), 'prior', `${id}-${arm}.md`);
    fs.mkdirSync(path.dirname(prior), { recursive: true });
    fs.copyFileSync(path.join(runDir(args, id, String(args['prior-run'])), 'review.md'), prior);
    prompt += ` PRIOR REVIEW: ${prior}`;
  }
  const model = args.model || 'opus';
  const cli = ['-p', prompt, '--model', model, '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'bypassPermissions', '--setting-sources', '', '--strict-mcp-config',
    '--plugin-dir', plugin, '--settings', '{"enabledPlugins":{"xwiki@xwiki-dev-llm":false}}',
    '--disallowedTools', 'Bash(gh:*)', 'Bash(git push:*)', 'Bash(git fetch:*)', 'Bash(git pull:*)', 'WebFetch', 'WebSearch'];
  const start = Date.now();
  const fd = fs.openSync(path.join(out, 'transcript.jsonl'), 'w');
  const efd = fs.openSync(path.join(out, 'stderr.txt'), 'w');
  const rc = await new Promise((resolve) => {
    const child = spawn('claude', cli, { cwd: wt, stdio: ['ignore', fd, efd] });
    const timer = setTimeout(() => child.kill('SIGTERM'), Number(args['timeout-min'] || 50) * 60 * 1000);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve(code ?? (signal ? 143 : 1)); });
  });
  fs.closeSync(fd); fs.closeSync(efd);
  const wall = Math.round((Date.now() - start) / 1000);

  const events = parseJsonl(fs.readFileSync(path.join(out, 'transcript.jsonl'), 'utf8'));
  const stats = runStats(events);
  fs.writeFileSync(path.join(out, 'result.md'), stats.resultText || '(no result)');
  fs.writeFileSync(path.join(out, 'review.md'), extractReview(events, mode) || '(no output)');

  // Sub-agent transcripts are not in the stream in full; the session's directory keeps them. A Workflow
  // prints its transcript dir in its tool result: copy any that is not under the session's subagents/,
  // and the session's workflows/ (scripts, run state) too.
  let sub = sessionSubagentsDir(stats.sessionId);
  const dst = path.join(out, 'subagents');
  for (const d of workflowTranscriptDirs(events)) {
    if (sub && path.resolve(d).startsWith(path.resolve(sub) + path.sep)) continue;
    if (fs.existsSync(d)) { fs.cpSync(d, path.join(dst, 'workflows', path.basename(d)), { recursive: true }); sub ??= dst; }
  }
  if (sub && sub !== dst && fs.existsSync(path.join(sub, '..', 'workflows'))) fs.cpSync(path.join(sub, '..', 'workflows'), path.join(out, 'workflows'), { recursive: true });
  let subCalls = [];
  if (sub) {
    if (sub !== dst) fs.cpSync(sub, dst, { recursive: true });
    // Recursive: agents run from a Workflow land under workflows/<run>/.
    for (const f of fs.readdirSync(dst, { recursive: true }).filter((x) => /(^|\/)agent-[^/]*\.jsonl$/.test(x))) {
      subCalls = subCalls.concat(toolCalls(parseJsonl(fs.readFileSync(path.join(dst, f), 'utf8'))));
    }
  }
  const leak = leaks(toolCalls(events).concat(subCalls));
  fs.writeFileSync(path.join(out, 'leak-audit.txt'), leak.join('\n'));
  const reset = limitReset(stats.resultText);
  const meta = { id, arm, mode, model, actualModel: stats.model, cliVersion: stats.cliVersion, plugin,
    pluginSha: fs.existsSync(path.join(plugin, '..', '.source-sha')) ? fs.readFileSync(path.join(plugin, '..', '.source-sha'), 'utf8').trim() : null,
    base, head, rc, wall, cost: stats.cost, turns: stats.turns, sessionId: stats.sessionId, memoryPaths: stats.memoryPaths,
    subagents: sub ? fs.readdirSync(path.join(out, 'subagents'), { recursive: true }).filter((x) => /(^|\/)agent-[^/]*\.jsonl$/.test(x)).length : 0,
    missingSubagents: missingWorkflowAgents(path.join(out, 'subagents')),
    leaks: leak.length, limitHit: Boolean(reset), ok: rc === 0 && !reset && !stats.isError, prompt };
  writeJson(path.join(out, 'meta.json'), meta);
  const status = `rc=${meta.ok ? 0 : rc || 1} wall=${wall}s\n${JSON.stringify({ cost: stats.cost, turns: stats.turns, ms: wall * 1000 })}\n`;
  fs.writeFileSync(path.join(out, 'status.txt'), status);
  console.log(`${id} ${arm} ${status.split('\n')[0]} $${stats.cost.toFixed(2)} leaks=${leak.length}${reset ? ` LIMIT until ${reset.toTimeString().slice(0, 5)}` : ''}`);
}

if (isMain(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
