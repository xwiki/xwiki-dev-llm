// The routine guard (xwiki/scripts/bot-guard.mjs): which Bash commands it refuses as a GitHub write
// made with the session's own access or as a read of what anyone can comment, and which reads and pushes
// it lets through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubCommentRead, githubMcpWrite, githubWrite } from '../../xwiki/scripts/bot-guard.mjs';

const guard = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'xwiki', 'scripts', 'bot-guard.mjs');

test('gh and curl writes are refused', () => {
  for (const command of [
    'gh pr create --title x --body-file b.md',
    'gh pr comment 12 --body hi',
    'gh -R xwiki/xwiki-platform pr merge 3 --squash',
    'gh issue create -t x -b y',
    'gh api repos/o/r/issues/1/comments -f body=hi',
    'gh api -X PUT repos/o/r/issues/1/lock',
    'gh api --method=PATCH repos/o/r/pulls/1 -f title=x',
    'gh api repos/o/r/pulls --input body.json',
    'GH_TOKEN="$GH_TOKEN_BOT" gh pr create --fill',
    'cd repo && gh pr create --fill',
    'curl -s -X POST -H "Authorization: Bearer $T" https://api.github.com/repos/o/r/issues/1/comments -d @c.json',
    'curl https://api.github.com/repos/o/r/issues/1/lock --request PUT',
    "bash -c 'gh pr review 4 --approve'",
    "gh api graphql -f query='mutation{addComment(input:{subjectId:\"x\",body:\"y\"}){clientMutationId}}'",
    'cat <<EOF | gh api repos/o/r/pulls --input -\n{"title":"x"}\nEOF',
  ]) {
    assert.ok(githubWrite(command), command);
  }
});

test('reads, pushes and the bot tools are let through', () => {
  for (const command of [
    'gh pr list --state open',
    'gh pr view 12 --json files',
    'gh api repos/o/r/pulls/1/files --paginate',
    "gh api -X GET search/issues -f q='repo:o/r is:pr'",
    "gh api graphql -f query='query{viewer{login}}'",
    'curl -s https://api.github.com/repos/o/r/pulls/1',
    'curl -s -X POST https://sonarcloud.io/api/issues/do_transition -d x=1',
    'git push origin claude/fix',
    'node xwiki/scripts/bot-github.mjs pr --repo o/r --head h --base master --title t --file b.md --write',
    'echo "gh pr create is refused here"',
    '',
  ]) {
    assert.equal(githubWrite(command), null, command);
  }
});

test('as a hook: exit 2 with what to use instead, or exit 0 in silence', () => {
  const hook = command => spawnSync('node', [guard], { input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8' });
  const refused = hook('gh pr create --fill');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /routine owner's name/);
  assert.match(refused.stderr, /bot-github\.mjs/);
  const allowed = hook('gh pr list');
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stderr, '');
  assert.equal(spawnSync('node', [guard], { input: 'not json', encoding: 'utf8' }).status, 0);
});

test('a write behind a wrapper, a shell keyword, a combined flag or a variable is refused too', () => {
  for (const command of [
    'bash -lc "gh pr create --fill"',
    'sh -ec "gh pr comment 1 -b x"',
    'timeout 60 gh pr create --fill',
    'xargs -I{} gh pr comment {} -b x',
    '{ gh pr create --fill; }',
    'if true; then gh pr create --fill; fi',
    'for n in 1 2; do gh pr comment $n -b x; done',
    'while read n; do gh pr comment $n -b x; done < f',
    'curl -sSX POST https://api.github.com/repos/o/r/issues/1/comments',
    'curl -sXDELETE https://api.github.com/repos/o/r/issues/1/labels/x',
    'curl -sSd @b.json https://api.github.com/repos/o/r/issues/1/comments',
    'curl -X POST "$API/repos/o/r/issues/1/comments" -d @b.json',
    'wget --method=POST https://api.github.com/repos/o/r/issues/1/comments',
  ]) {
    assert.ok(githubWrite(command), command);
  }
  for (const command of ['curl -sS https://api.github.com/repos/o/r/pulls/1', 'curl -o out.json "$API/repos/o/r/pulls"',
    'for f in *.md; do grep -l gh "$f"; done', 'timeout 60 mvn -B verify']) {
    assert.equal(githubWrite(command), null, command);
  }
});

test('a GitHub MCP tool that writes is refused, its reads and other servers are not', () => {
  assert.ok(githubMcpWrite('mcp__github__create_pull_request'));
  assert.ok(githubMcpWrite('mcp__plugin_github_github__add_issue_comment'));
  assert.equal(githubMcpWrite('mcp__github__get_pull_request'), null);
  assert.equal(githubMcpWrite('mcp__github__list_commits'), null);
  assert.equal(githubMcpWrite('mcp__plugin_xwiki_discourse__discourse_create_post'), null);
  const hook = spawnSync('node', [guard], { encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'mcp__github__merge_pull_request', tool_input: {} }) });
  assert.equal(hook.status, 2);
});

test('reading what anyone can comment on a PR or an issue is refused', () => {
  for (const command of [
    'gh pr view 12 --comments',
    'gh -R o/r issue view 3 -c',
    'gh pr view 12 --json title,comments',
    'gh pr view 12 --json=reviews',
    'gh api repos/o/r/issues/12/comments --paginate',
    'gh api https://api.github.com/repos/o/r/pulls/12/comments',
    'gh api repos/o/r/pulls/12/reviews',
    'gh api repos/o/r/pulls/12/reviews/9/comments',
    'gh api repos/o/r/issues/comments/123',
    'gh api -X GET repos/o/r/issues/12/comments',
    'gh api --paginate repos/o/r/pulls/12/reviews',
    "gh api -H 'Accept: application/json' --method GET repos/o/r/pulls/12/comments",
    "gh api -X POST graphql -f query='query{repository(owner:\"o\",name:\"r\"){issue(number:1){comments(first:1){nodes{body}}}}}'",
    "gh api graphql -f query='query{repository(owner:\"o\",name:\"r\"){pullRequest(number:1){comments(first:9){nodes{body}}}}}'",
    'curl -s https://api.github.com/repos/o/r/issues/12/comments',
    "bash -c 'gh pr view 1 --comments'",
    'gh api repos/$REPO/pulls/$PR/comments',
    'gh api "repos/o/r/issues/${N}/comments"',
    'curl -s "$API/repos/o/r/issues/$N/comments"',
    'gh api repos/o/r/issues/12/timeline',
    'curl -s https://api.github.com/repos/o/r/issues/12/timeline',
    'for n in 1 2; do gh api repos/o/r/issues/$n/comments; done',
    'wget -qO- https://api.github.com/repos/o/r/issues/12/comments',
    "gh api graphql -F query=@q.graphql",
  ]) {
    assert.ok(githubCommentRead(command), command);
  }
});

test('other reads, a commit\'s comments and the bot\'s thread reader are let through', () => {
  for (const command of [
    'gh pr view 12',
    'gh pr view 12 --json files,title,body',
    'gh api repos/o/r/pulls/12',
    'gh api repos/o/r/pulls/12/files',
    'gh api repos/o/r/commits/abc/comments',
    "gh api -X GET -f q='repo:o/r is:pr' search/issues",
    "gh api -H 'Accept: application/vnd.github.diff' repos/o/r/pulls/12",
    'gh api repos/o/r/issues/12/labels',
    "gh api graphql -f query='query{viewer{login}}'",
    'node xwiki/scripts/bot-github.mjs thread --payload /tmp/p.json',
    '',
  ]) {
    assert.equal(githubCommentRead(command), null, command);
  }
});

test('as a hook, a comment read is refused unless the environment allows it', () => {
  const hook = (command, env = {}) => spawnSync('node', [guard], { input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8', env: { ...process.env, XWIKI_ROUTINE_COMMENT_READS: '', ...env } });
  const refused = hook('gh pr view 1 --comments');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /bot-github\.mjs thread/);
  assert.equal(hook('gh pr view 1 --comments', { XWIKI_ROUTINE_COMMENT_READS: 'allow' }).status, 0);
  assert.equal(hook('gh pr create --fill', { XWIKI_ROUTINE_COMMENT_READS: 'allow' }).status, 2);
});
