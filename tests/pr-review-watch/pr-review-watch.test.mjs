// The PR review watcher: which commands put a pull request on the session's watch list, and what a
// prompt is told about new comments on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubRepo, loadWatch, prompt, pushedBranches, record } from '../../xwiki/scripts/pr-review-watch.mjs';

// A fake `git -C dir …`: the origin remote and current branch of every directory.
const gitIn = (remotes, branch = 'my-fix') => (_dir, ...args) => {
  if (args[0] === 'remote') return remotes[args[2]] ?? null;
  if (args[0] === 'rev-parse') return branch;
  return null;
};
const upstream = gitIn({ origin: 'git@github.com:xwiki/xwiki-dev-llm.git' });

test('githubRepo reads SSH, HTTPS and bare owner/repo forms', () => {
  assert.equal(githubRepo('git@github.com:xwiki/xwiki-dev-llm.git'), 'xwiki/xwiki-dev-llm');
  assert.equal(githubRepo('https://github.com/xwiki/xwiki-dev-llm'), 'xwiki/xwiki-dev-llm');
  assert.equal(githubRepo('xwiki/xwiki-dev-llm'), 'xwiki/xwiki-dev-llm');
  assert.equal(githubRepo('https://gitlab.com/a/b.git'), null);
});

test('a push or a gh pr create to a reviewed repo is recorded, with its branch', () => {
  const pr = { repo: 'xwiki/xwiki-dev-llm', owner: 'xwiki', branch: 'my-fix' };
  assert.deepEqual(pushedBranches('git push -u origin my-fix', '/w', upstream), [pr]);
  assert.deepEqual(pushedBranches('git push origin HEAD', '/w', upstream), [pr]);
  assert.deepEqual(pushedBranches('git push -q origin +HEAD:refs/heads/other', '/w', upstream), [{ ...pr, branch: 'other' }]);
  assert.deepEqual(pushedBranches("git add -A && git commit -m x && git push origin my-fix", '/w', upstream), [pr]);
  assert.deepEqual(pushedBranches("gh pr create --base master --title T --body-file - <<'EOF'\nbody\nEOF", '/w', upstream), [pr]);
  assert.deepEqual(pushedBranches('gh pr create -R xwiki/xwiki-dev-llm --head me:fork-fix -t T -b B', '/w', upstream),
    [{ repo: 'xwiki/xwiki-dev-llm', owner: 'me', branch: 'fork-fix' }]);
});

test('other repos and other git or gh commands are not recorded', () => {
  const platform = gitIn({ origin: 'git@github.com:xwiki/xwiki-platform.git' });
  assert.deepEqual(pushedBranches('git push origin my-fix', '/w', platform), []);
  assert.deepEqual(pushedBranches('gh pr create -R xwiki/xwiki-platform -t T -b B', '/w', upstream), []);
  assert.deepEqual(pushedBranches('git status && git log -1 && gh pr view 12', '/w', upstream), []);
  assert.deepEqual(pushedBranches('git push origin my-fix', '/w', gitIn({ origin: 'git@github.com:me/xwiki-dev-llm.git' })), []);
});

// A fake GitHub API holding PR 564 as the review routine left it.
const api = (state = 'open', extra = {}) => async (path) => {
  const data = {
    'repos/xwiki/xwiki-dev-llm/pulls?state=open&head=xwiki%3Amy-fix': [{ number: 564 }],
    'repos/xwiki/xwiki-dev-llm/pulls/564': { state, html_url: 'https://github.com/xwiki/xwiki-dev-llm/pull/564', user: { login: 'vmassol' } },
    'repos/xwiki/xwiki-dev-llm/pulls/564/reviews?per_page=100': [
      { user: { login: 'xwikiorg-llm-bot' }, state: 'COMMENTED', body: 'This PR changes…', submitted_at: '2026-12-09T10:05:00Z' },
      { user: { login: 'vmassol' }, state: 'COMMENTED', body: '', submitted_at: '2026-12-09T10:20:00Z' },
      { user: { login: 'tmortagne' }, state: 'COMMENTED', body: '', submitted_at: '2026-12-09T10:21:00Z' },
      { user: { login: 'old' }, state: 'APPROVED', body: '', submitted_at: '2026-12-08T10:00:00Z' },
    ],
    ...extra,
  };
  if (path.includes('/issues/564/comments')) return extra.issueComments ?? [];
  if (path.includes('/pulls/564/comments')) return extra.inline ?? [
    { user: { login: 'xwikiorg-llm-bot' }, created_at: '2026-12-09T10:05:01Z' },
    { user: { login: 'xwikiorg-llm-bot' }, created_at: '2026-12-09T10:05:02Z' },
    { user: { login: 'vmassol' }, created_at: '2026-12-09T10:20:00Z' },
  ];
  if (!(path in data)) throw new Error(`unexpected ${path}`);
  return data[path];
};

const session = () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-review-watch-'));
  record({ session_id: 's1', cwd: '/w', tool_input: { command: 'git push origin my-fix' } },
    { dir, gitIn: upstream, now: new Date('2026-12-09T10:00:00Z') });
  return dir;
};

test('a prompt names the new review and inline comments once, not the author\'s own nor empty wrappers', async () => {
  const dir = session();
  const text = await prompt({ session_id: 's1' }, { dir, api: api() });
  assert.match(text, /pull\/564: 1 review \(xwikiorg-llm-bot\), 2 inline comments \(xwikiorg-llm-bot\) since your last check/);
  assert.doesNotMatch(text, /vmassol|tmortagne|old/);
  assert.equal(await prompt({ session_id: 's1' }, { dir, api: api() }), '', 'already reported');
});

test('a later comment is reported on the next prompt', async () => {
  const dir = session();
  await prompt({ session_id: 's1' }, { dir, api: api() });
  const issueComments = [{ user: { login: 'tmortagne' }, created_at: '2026-12-09T11:00:00Z' }];
  assert.match(await prompt({ session_id: 's1' }, { dir, api: api('open', { issueComments }) }), /1 comment \(tmortagne\)/);
});

test('a closed PR is forgotten, and a failing API is silence', async () => {
  const dir = session();
  assert.equal(await prompt({ session_id: 's1' }, { dir, api: async () => { throw new Error('offline'); } }), '');
  assert.equal(loadWatch('s1', dir).length, 1, 'kept on failure');
  assert.equal(await prompt({ session_id: 's1' }, { dir, api: api('closed') }), '');
  assert.equal(loadWatch('s1', dir).length, 0);
});

test('a branch without an open PR yet stays watched until one appears', async () => {
  const dir = session();
  const none = async (path) => (path.includes('state=open') ? [] : assert.fail(path));
  assert.equal(await prompt({ session_id: 's1' }, { dir, api: none }), '');
  assert.equal(loadWatch('s1', dir)[0].number, undefined);
  assert.match(await prompt({ session_id: 's1' }, { dir, api: api() }), /pull\/564/);
  assert.equal(loadWatch('s1', dir)[0].number, 564);
});
