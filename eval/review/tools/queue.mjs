// Runs a queue of run.mjs jobs, a few at a time. A line is `<cases.json> <id> <arm> [run.mjs options…]`
// (# comments allowed). A job whose runs/<id>/<arm>/meta.json says ok is skipped, so the queue resumes;
// on a usage limit it waits for the reset the CLI printed, then retries.
// usage: node queue.mjs <queue-file> [--concurrency 2] [--bench dir] [--out dir]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { limitReset, pool, sleep } from './lib/claude.mjs';
import { parseArgs, readJson, runDir, toolsDir } from './lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const jobs = fs.readFileSync(args._[0], 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split(/\s+/));
const common = ['bench', 'out', 'repos'].flatMap((k) => (args[k] ? [`--${k}`, args[k]] : []));
const done = ([, id, arm]) => readJson(path.join(runDir(args, id, arm), 'meta.json'), {}).ok === true;

const runOne = (job) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(toolsDir, 'run.mjs'), ...job, ...common], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('close', () => { console.log(`${new Date().toTimeString().slice(0, 5)} ${out.trim()}`); resolve(); });
});

const tries = new Map(); // failures other than a usage limit, per job: three and it is given up
for (;;) {
  const todo = jobs.filter((j) => !done(j) && (tries.get(j) || 0) < 3);
  if (!todo.length) break;
  let waitUntil = null;
  await pool(todo, Number(args.concurrency || 2), async (job) => {
    if (waitUntil) return; // a limit was hit: leave the rest for after the reset
    const started = Date.now();
    await runOne(job);
    const metaFile = path.join(runDir(args, job[1], job[2]), 'meta.json');
    // No meta.json written by this run: run.mjs refused the job (no --plugin, unknown id, no case repo),
    // which a retry will not fix. Count it as a failed try.
    if (!fs.existsSync(metaFile) || fs.statSync(metaFile).mtimeMs < started) { tries.set(job, (tries.get(job) || 0) + 1); return; }
    const meta = readJson(metaFile, {});
    // A run that failed at once and cost nothing never started: a usage limit whose wording the CLI
    // changed, or a session refused before its first turn. Wait it out like a limit (30 min when no
    // reset time was printed) instead of spending one of the job's three tries.
    const stillborn = !meta.ok && !meta.cost && (meta.wall ?? 0) < 30;
    const resultFile = path.join(runDir(args, job[1], job[2]), 'result.md');
    const reset = meta.limitHit || stillborn
      ? (fs.existsSync(resultFile) && limitReset(fs.readFileSync(resultFile, 'utf8'))) || (stillborn ? new Date(Date.now() + 30 * 60 * 1000) : null)
      : null;
    if (reset) waitUntil = reset;
    else if (!meta.ok) tries.set(job, (tries.get(job) || 0) + 1);
  });
  if (waitUntil) {
    console.log(`${new Date().toTimeString().slice(0, 5)} limit hit, waiting until ${waitUntil.toTimeString().slice(0, 5)}`);
    await sleep(Math.max(0, waitUntil - Date.now()));
  }
}
for (const j of jobs.filter((x) => !done(x))) console.log(`FAILED: ${j.slice(0, 3).join(' ')}`);
console.log('queue done');
