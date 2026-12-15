// Headless-Claude helpers: one-shot JSON calls (judge, funnel) and a usage-limit wait.
import { spawn } from 'node:child_process';

/**
 * Runs `claude -p` isolated from the user's settings and MCP servers, and resolves with the parsed
 * `--output-format json` envelope. opts: { cwd, model, effort, tools, allowedTools, disallowedTools,
 * addDirs, jsonSchema, timeoutMs }.
 */
export function claudeJson(prompt, opts = {}) {
  const args = ['-p', prompt, '--output-format', 'json', '--no-session-persistence',
    '--setting-sources', '', '--strict-mcp-config', '--model', opts.model || 'opus'];
  if (opts.effort) args.push('--effort', opts.effort);
  if (opts.tools !== undefined) args.push('--tools', opts.tools);
  if (opts.allowedTools?.length) args.push('--allowedTools', ...opts.allowedTools);
  if (opts.disallowedTools?.length) args.push('--disallowedTools', ...opts.disallowedTools);
  if (opts.addDirs?.length) args.push('--add-dir', ...opts.addDirs);
  if (opts.jsonSchema) args.push('--json-schema', JSON.stringify(opts.jsonSchema));
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: opts.cwd || process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs || 30 * 60 * 1000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      clearTimeout(timer);
      try { resolve(JSON.parse(out)); } catch { reject(new Error(`claude exited ${code}: ${err.slice(0, 500)} ${out.slice(0, 500)}`)); }
    });
  });
}

/**
 * When `text` (a result or error message) reports a usage limit, the time it resets (+3 min), else
 * null. The CLI prints e.g. "You've hit your session limit · resets 3pm" or "resets 3:30pm".
 */
export function limitReset(text, now = new Date()) {
  if (!/hit your ([\w-]+ )?limit|usage limit reached/i.test(text || '')) return null;
  const m = String(text).match(/resets\s+(\d{1,2})(?::(\d{2}))?\s*([ap]m)/i);
  if (!m) return new Date(now.getTime() + 30 * 60 * 1000);
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'pm') h += 12;
  const t = new Date(now);
  t.setHours(h, Number(m[2] || 0), 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return new Date(t.getTime() + 3 * 60 * 1000);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * claudeJson with structured output, waiting out a usage limit and retrying other failures `tries`
 * times. Resolves with { out: structured_output, cost }.
 */
export async function claudeStructured(prompt, opts = {}, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await claudeJson(prompt, opts);
      if (r.structured_output) return { out: r.structured_output, cost: r.total_cost_usd || 0 };
      last = new Error(r.result || 'no structured output');
    } catch (e) { last = e; }
    const reset = limitReset(last.message);
    if (reset) {
      console.error(`usage limit; waiting until ${reset.toTimeString().slice(0, 5)}`);
      await sleep(Math.max(0, reset - Date.now()));
      i--; // a limit is not a failed try
    }
  }
  throw last;
}

/** Runs async tasks with bounded concurrency. */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i], i); }
  });
  await Promise.all(workers);
  return results;
}
