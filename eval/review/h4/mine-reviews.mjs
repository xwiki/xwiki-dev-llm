// H4: fetch committer review comments (inline + review bodies) on merged PRs, via GraphQL.
// usage: node mine-reviews.mjs <owner/repo> <since YYYY-MM-DD> <outdir>
// Writes <outdir>/raw/<repo>.json (cached PR pages) and <outdir>/comments-<repo>.jsonl (filtered comments).
// Keeps comments whose author is a MEMBER/OWNER/COLLABORATOR, not a bot, not the PR author.
// Excludes the benchmark PRs listed in <outdir>/excluded.txt ("owner/repo number" per line).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [repo, since, outdir] = process.argv.slice(2);
const [owner, name] = repo.split('/');
const rawFile = path.join(outdir, 'raw', `${name}.json`);
const BOT = /\[bot\]$|^(renovate|dependabot|xwikiorg|github-actions|sonarqubecloud|copilot)/i;
const COMMITTER = new Set(['MEMBER', 'OWNER', 'COLLABORATOR']);

const Q = `query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){
 pullRequests(states:MERGED,first:25,after:$cursor,orderBy:{field:CREATED_AT,direction:DESC}){
  pageInfo{hasNextPage endCursor}
  nodes{number title createdAt mergedAt baseRefName author{login}
   reviews(first:40){nodes{author{login} authorAssociation body submittedAt url state
    comments(first:60){nodes{author{login} authorAssociation body createdAt path url replyTo{id}}}}}}}}}`;

let pages = fs.existsSync(rawFile) ? JSON.parse(fs.readFileSync(rawFile, 'utf8')) : [];
let cursor = pages.length ? pages.at(-1).pageInfo.endCursor : null;
let done = pages.length && (!pages.at(-1).pageInfo.hasNextPage
  || pages.at(-1).nodes.at(-1)?.createdAt < since);
while (!done) {
  const args = ['api', 'graphql', '-f', `query=${Q}`, '-F', `owner=${owner}`, '-F', `name=${name}`];
  if (cursor) args.push('-F', `cursor=${cursor}`);
  let res;
  for (let attempt = 0; ; attempt++) {
    try { res = JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 28 })); break; }
    catch (e) { if (attempt > 4) throw e; execFileSync('sleep', [String(10 * (attempt + 1))]); }
  }
  const prs = res.data.repository.pullRequests;
  pages.push(prs);
  fs.writeFileSync(rawFile, JSON.stringify(pages));
  cursor = prs.pageInfo.endCursor;
  const last = prs.nodes.at(-1)?.createdAt;
  process.stderr.write(`${repo}: page ${pages.length}, last created ${last}\n`);
  done = !prs.pageInfo.hasNextPage || last < since;
}

const excluded = new Set(fs.readFileSync(path.join(outdir, 'excluded.txt'), 'utf8').trim().split('\n'));
const out = [];
for (const pr of pages.flatMap((p) => p.nodes)) {
  if (pr.createdAt < since || excluded.has(`${repo} ${pr.number}`)) continue;
  const prAuthor = pr.author?.login;
  if (!prAuthor || BOT.test(prAuthor)) continue;
  const keep = (who, assoc) => who && who !== prAuthor && !BOT.test(who) && COMMITTER.has(assoc);
  for (const r of pr.reviews.nodes) {
    if (r.body?.trim() && keep(r.author?.login, r.authorAssociation))
      out.push({ repo, pr: pr.number, kind: 'review', who: r.author.login, at: r.submittedAt, url: r.url, body: r.body });
    for (const c of r.comments.nodes) {
      if (keep(c.author?.login, c.authorAssociation))
        out.push({ repo, pr: pr.number, kind: c.replyTo ? 'reply' : 'inline', who: c.author.login, at: c.createdAt,
          path: c.path, url: c.url, body: c.body });
    }
  }
}
fs.writeFileSync(path.join(outdir, `comments-${name}.jsonl`), out.map((c) => JSON.stringify(c)).join('\n') + '\n');
process.stderr.write(`${repo}: ${out.length} committer comments kept\n`);
