// Which posted comments the attribution guard refuses: an unattributed one, read from every way a
// comment is posted, and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkCommentAttribution } from '../../xwiki/scripts/check-comment-attribution.mjs';

const PS = 'PS: This post was co-written with Claude Code.';
const bash = (command, cwd) => checkCommentAttribution('Bash', { command }, { cwd });

test('gh pr/issue comment and gh pr review are refused without the PS, let through with it', () => {
  for (const cmd of ['gh pr comment 12 --body', 'gh issue comment 12 -b', 'gh pr review 12 --comment -b']) {
    assert.equal(bash(`${cmd} 'Fixed.'`), true, cmd);
    assert.equal(bash(`${cmd} 'Fixed.\n\n${PS}'`), false, cmd);
  }
});

test('gh api: a body field, a body file or --input to a comment endpoint', () => {
  const dir = mkdtempSync(join(tmpdir(), 'comment-attribution-'));
  writeFileSync(join(dir, 'plain.md'), 'I disagree.\n');
  writeFileSync(join(dir, 'signed.md'), `I disagree.\n\n${PS}\n`);
  const replies = 'gh api -X POST repos/xwiki/x/pulls/5/comments/7/replies';
  assert.equal(bash(`${replies} -f body='Fixed in abc.'`), true);
  assert.equal(bash(`${replies} -F body=@plain.md`, dir), true);
  assert.equal(bash(`${replies} -F body=@signed.md`, dir), false);
  assert.equal(bash(`gh api -X PATCH repos/xwiki/x/pulls/comments/9 --input plain.md`, dir), true);
  assert.equal(bash(`cat > c.md <<'EOF'\nOK\n\n${PS}\nEOF\ngh api repos/xwiki/x/issues/5/comments -F body=@c.md`, dir), false);
});

test('a gh api read, or a write to another endpoint, is not a comment', () => {
  assert.equal(bash('gh api repos/xwiki/x/pulls/5/comments --jq .[].body'), false);
  assert.equal(bash("gh api -X PATCH repos/xwiki/x/pulls/5 -f body='New PR description'"), false);
  assert.equal(bash('gh api -X POST repos/xwiki/x/pulls/5/reviews -f event=APPROVE'), false);
  assert.equal(bash("gh pr create --title T --body 'No PS needed here'"), false);
});

test('curl: a JIRA comment and a forum post', () => {
  const jira = 'https://jira.xwiki.org/rest/api/2/issue/XWIKI-1/comment';
  assert.equal(bash(`curl -s -X POST -H 'Content-Type: application/json' -d '{"body":"Done."}' "${jira}"`), true);
  assert.equal(bash(`curl -s -X POST -d '{"body":"Done.\\n\\n${PS}"}' "${jira}"`), false);
  assert.equal(bash(`curl -s -X POST --data-binary '{"raw":"Agreed."}' https://forum.xwiki.org/posts.json`), true);
  assert.equal(bash(`curl -s "${jira}"`), false);
  assert.equal(bash(`curl -s -X PUT -d '{"fields":{}}' https://jira.xwiki.org/rest/api/2/issue/XWIKI-1`), false);
});

test('the discourse MCP post tools are checked on their raw text', () => {
  const tool = 'mcp__plugin_xwiki_discourse__discourse_create_post';
  assert.equal(checkCommentAttribution(tool, { topic_id: 1, raw: '+1' }), true);
  assert.equal(checkCommentAttribution(tool, { topic_id: 1, raw: `+1\n\n${PS}` }), false);
  assert.equal(checkCommentAttribution('discourse_discourse_update_post', { post_id: 1, raw: 'Edited' }), true);
  assert.equal(checkCommentAttribution('mcp__plugin_xwiki_discourse__discourse_search', { query: 'x' }), false);
});

test('a body it cannot read is let through', () => {
  assert.equal(bash('gh pr comment 12 --body-file /no/such/file'), false);
  assert.equal(bash('gh pr comment 12 --body "$TEXT'), false);
});
