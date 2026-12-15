// Locations, arguments and case files shared by the review-benchmark tools. Every location is an option
// or derived from the tools' own directory: nothing here names a machine path.
//
// Layout under the bench root (`--bench`, default: xwiki-dev-llm/eval-review in the plugin's work root,
// outside the repo):
//   repos/<id>            blind checkout of a case (history up to the pre-review commit only)
//   repos/<id>-wt-<arm>   one worktree per arm (a run checks out the pre-review commit there)
//   repos/<id>.base       the reviewed range's base
// Runs go under `--out` (default: the bench root): runs/<id>/<arm>/. The judge's verdicts go to `--pool`
// (default: eval/review/pool, committed: the cached answer key every later arm is scored against).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workRoot } from '../../../../xwiki/scripts/state-dir.mjs';

export const toolsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Positional arguments and `--name value` pairs; a flag with no value is `true`. */
export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { args._.push(argv[i]); continue; }
    const next = argv[i + 1];
    args[argv[i].slice(2)] = next === undefined || next.startsWith('--') ? true : (i++, next);
  }
  return args;
}

export const benchRoot = (args) => path.resolve(args.bench || path.join(workRoot(), 'xwiki-dev-llm', 'eval-review'));
export const outRoot = (args) => path.resolve(args.out || benchRoot(args));
export const reposDir = (args) => path.resolve(args.repos || path.join(benchRoot(args), 'repos'));
export const runDir = (args, id, arm) => path.join(outRoot(args), 'runs', id, arm);
export const poolDir = (args) => path.resolve(args.pool || path.join(toolsDir, '..', 'pool'));
export const poolFile = (args, id) => path.join(poolDir(args), `${id}.json`);

/** The cases of one or more case files (comma-separated paths); ids are unique across them. */
export function loadCases(spec) {
  return String(spec).split(',').filter(Boolean).flatMap((f) => {
    const file = path.resolve(f);
    return JSON.parse(fs.readFileSync(file, 'utf8')).map((c) => ({ ...c, casesFile: file }));
  });
}

/** Where Claude Code keeps sessions: `$CLAUDE_CONFIG_DIR`, else `~/.claude`. */
export const claudeConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

export const readJson = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);
export function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
  fs.renameSync(tmp, f);
}

/** Whether this module is the script being run (for files that are both a CLI and a library). */
export const isMain = (url) => process.argv[1] && fileURLToPath(url) === path.resolve(process.argv[1]);
