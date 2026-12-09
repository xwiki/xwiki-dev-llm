// The routine guard (xwiki/scripts/bot-guard.mjs): which Bash commands it refuses as a GitHub write
// made with the session's own access, and which reads and pushes it lets through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubWrite } from '../../xwiki/scripts/bot-guard.mjs';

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
