// Blind checkout of each case and one worktree per named arm.
// usage: node setup.mjs <cases.json[,more.json]> [--only id,id] [--arms plain2,judge] [--src <dir of clones>] [--bench <dir>]
import { ensureCaseRepo, ensureWorktree } from './lib/checkout.mjs';
import { loadCases, parseArgs, reposDir } from './lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args._[0]) { console.error('usage: node setup.mjs <cases.json> [--only ids] [--arms a,b] [--src dir]'); process.exit(2); }
const only = args.only ? new Set(String(args.only).split(',')) : null;
const arms = args.arms ? String(args.arms).split(',') : [];
for (const c of loadCases(args._[0]).filter((x) => !only || only.has(x.id))) {
  const { base } = ensureCaseRepo(reposDir(args), c, args.src);
  for (const a of arms) ensureWorktree(reposDir(args), c, a);
  console.log(`${c.id} base=${base} pre=${c.pre}${arms.length ? ` worktrees: ${arms.join(', ')}` : ''}`);
}
