// Candidate cases: merged PRs (15–2000 changed lines, ≤ 40 files, not by a bot) whose first human review
// comment (> 40 chars, not the author's) was followed by new commits, with the last commit before it
// (`preReviewSha`). Also "LGTM-only" control candidates: approved, no human comment > 40 chars from a
// non-author, no commit after the first review event. Caches each PR's raw review data (inline, reviews,
// issue comments, commits) under <bench>/mine-cache/, which writing the answer key re-reads in full
// (cases/GT-METHOD.md). Needs an authenticated `gh`.
// usage: node mine.mjs <owner/repo> <since YYYY-MM-DD[ more search terms]> <out-prefix> [--bench dir]
//   → <out-prefix>-cand.json, <out-prefix>-controls.json
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { benchRoot, parseArgs } from './lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const [repo, since, outPrefix] = args._;
if (!outPrefix) { console.error('usage: node mine.mjs <owner/repo> <since> <out-prefix>'); process.exit(2); }
const gh = (args) => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 28 }));
const api = (path) => gh(['api', '--paginate', '--slurp', path]).flat();
const BOT = /\[bot\]$|^(renovate|dependabot|xwikiorg|github-actions|sonarqubecloud)/i;
const dir = path.join(benchRoot(args), 'mine-cache', repo.replace('/', '_')) + path.sep;
mkdirSync(dir, { recursive: true });

const prs = gh(['pr', 'list', '-R', repo, '--state', 'merged', '--limit', '400', '--search', `merged:>=${since}`,
  '--json', 'number,title,author,mergedAt,additions,deletions,changedFiles,baseRefName']);
process.stderr.write(`${prs.length} PRs\n`);
const out = [], controls = [];
for (const pr of prs) {
  const size = pr.additions + pr.deletions;
  if (BOT.test(pr.author.login) || size < 15 || size > 2000 || pr.changedFiles > 40) continue;
  const author = pr.author.login;
  const f = `${dir}${pr.number}.json`;
  let raw;
  if (existsSync(f)) raw = JSON.parse(readFileSync(f, 'utf8'));
  else {
    raw = { pr, inline: api(`repos/${repo}/pulls/${pr.number}/comments`), reviews: api(`repos/${repo}/pulls/${pr.number}/reviews`),
      issue: api(`repos/${repo}/issues/${pr.number}/comments`) };
    raw.commits = api(`repos/${repo}/pulls/${pr.number}/commits`)
      .map((c) => ({ sha: c.sha, at: c.commit.committer.date, msg: c.commit.message.split('\n')[0], parents: c.parents.length }));
    writeFileSync(f, JSON.stringify(raw));
  }
  const { inline, reviews, issue, commits } = raw;
  const all = [
    ...inline.map((c) => ({ kind: 'inline', who: c.user.login, at: c.created_at, body: c.body, path: c.path,
      line: c.original_line, reply: !!c.in_reply_to_id, commit: c.original_commit_id })),
    ...reviews.filter((r) => r.body).map((r) => ({ kind: 'review', who: r.user.login, at: r.submitted_at,
      body: r.body, commit: r.commit_id })),
    ...issue.map((c) => ({ kind: 'issue', who: c.user.login, at: c.created_at, body: c.body })),
  ].filter((c) => c.who !== author && !BOT.test(c.who));
  const human = all.filter((c) => c.body.length > 40);
  const approvals = reviews.filter((r) => r.state === 'APPROVED' && r.user.login !== author && !BOT.test(r.user.login));
  if (!human.length) {
    const firstEv = [...approvals.map((r) => r.submitted_at), ...all.map((c) => c.at)].sort()[0];
    if (approvals.length && firstEv && !commits.some((c) => c.at > firstEv))
      controls.push({ repo, number: pr.number, title: pr.title, author, base: pr.baseRefName, size, files: pr.changedFiles,
        mergedAt: pr.mergedAt, approvers: [...new Set(approvals.map((r) => r.user.login))], shortComments: all,
        headSha: commits.at(-1).sha, firstCommitSha: commits[0].sha, merges: commits.filter((c) => c.parents > 1).length });
    continue;
  }
  const first = human.map((c) => c.at).sort()[0];
  const after = commits.filter((c) => c.at > first);
  if (!after.length) continue;
  const pre = commits.filter((c) => c.at <= first);
  if (!pre.length) continue;
  out.push({ repo, number: pr.number, title: pr.title, author, base: pr.baseRefName, size, files: pr.changedFiles,
    mergedAt: pr.mergedAt, preReviewSha: pre.at(-1).sha, firstCommitSha: pre[0].sha, nHuman: human.length,
    reviewers: [...new Set(human.map((c) => c.who))], commitsAfter: after, comments: human });
  process.stderr.write(`#${pr.number} ${human.length} comments, ${after.length} commits after\n`);
}
writeFileSync(`${outPrefix}-cand.json`, JSON.stringify(out, null, 1));
writeFileSync(`${outPrefix}-controls.json`, JSON.stringify(controls, null, 1));
process.stderr.write(`done: ${out.length} candidates, ${controls.length} controls\n`);
