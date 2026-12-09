// The routine guard (xwiki/scripts/bot-guard.mjs): which Bash commands it refuses as a GitHub write
// made with the session's own access, and which reads and pushes it lets through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubMcpWrite, githubWrite } from '../../xwiki/scripts/bot-guard.mjs';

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
