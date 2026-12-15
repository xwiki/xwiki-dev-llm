// Blind checkouts: a standalone repo per case holding only the history up to the pre-review commit, with
// an origin that names the org (so the plugin's SessionStart hook injects its conventions) but cannot be
// fetched, and one worktree per arm.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * Creates repos/<id> from a local clone of the case's repo (`<src>/<repo name>`) when missing, and
 * writes repos/<id>.base (the parent of the range's first commit). Returns { repo, base }.
 */
export function ensureCaseRepo(repos, c, src) {
  const R = path.join(repos, c.id);
  if (!fs.existsSync(path.join(R, '.git'))) {
    if (!src) throw new Error(`${R} missing: pass --src <dir holding a clone of ${c.repo}>`);
    const S = path.join(path.resolve(src), c.repo.split('/')[1]);
    try { git(S, 'cat-file', '-e', `${c.pre}^{commit}`); } catch { git(S, 'fetch', '-q', 'origin', c.pre); }
    fs.mkdirSync(R, { recursive: true });
    git(R, 'init', '-q');
    git(R, 'fetch', '-q', '--upload-pack=git -c uploadpack.allowAnySHA1InWant=true upload-pack', S, c.pre);
    git(R, 'update-ref', 'refs/heads/review', c.pre);
    git(R, 'symbolic-ref', 'HEAD', 'refs/heads/review');
    git(R, 'remote', 'add', 'origin', `https://github.com/${c.repo}.git`);
    git(R, 'config', 'http.proxy', 'http://127.0.0.1:9');
    git(R, 'config', 'user.name', 'bench');
    git(R, 'config', 'user.email', 'bench@localhost');
  }
  const base = git(R, 'rev-parse', `${c.first}^1`);
  fs.writeFileSync(`${R}.base`, `${base}\n`);
  return { repo: R, base };
}

/** repos/<id>-wt-<name>, created at the pre-review commit when missing. */
export function ensureWorktree(repos, c, name) {
  const R = path.join(repos, c.id);
  const wt = `${R}-wt-${name}`;
  if (!fs.existsSync(wt)) git(R, 'worktree', 'add', '-q', '--detach', wt, c.pre);
  return wt;
}

/** Puts a worktree back at the pre-review commit, discarding anything a previous session left. */
export function resetWorktree(wt, sha) {
  git(wt, 'checkout', '-q', '--force', '--detach', sha);
  git(wt, 'clean', '-qfdx');
}

export const headOf = (repo) => git(repo, 'rev-parse', 'review');
