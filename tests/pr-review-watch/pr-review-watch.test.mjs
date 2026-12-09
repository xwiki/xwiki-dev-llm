// The PR review watch: which commands start the wait for a review, and when the wait ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createdContext, poll, reviewedPr } from '../../xwiki/scripts/pr-review-watch.mjs';

const URL = 'https://github.com/xwiki/xwiki-dev-llm/pull/566';

test('gh pr create and gh pr ready on a reviewed repo name the PR', () => {
  assert.equal(reviewedPr("gh pr create --base master --title T --body-file - <<'EOF'\nb\nEOF", `${URL}\n`), URL);
  assert.equal(reviewedPr('gh pr ready 566', '✓ Pull request xwiki/xwiki-dev-llm#566 is marked as "ready for review"'), URL);
});

test('a draft, an undo, another repo or another command start nothing', () => {
  assert.equal(reviewedPr('gh pr create --draft -t T -b B', URL), null);
  assert.equal(reviewedPr('gh pr create -d -t T -b B', URL), null);
  assert.equal(reviewedPr('gh pr ready 566 --undo', URL), null);
  assert.equal(reviewedPr('gh pr create -t T -b B', 'https://github.com/xwiki/xwiki-platform/pull/12'), null);
  assert.equal(reviewedPr('gh pr view 566', URL), null);
  assert.equal(reviewedPr('git push origin x', URL), null);
});

test('the hook tells the agent to wait in the background, reading Bash stdout', () => {
  const text = createdContext({ tool_input: { command: 'gh pr create -t T -b B' }, tool_response: { stdout: `${URL}\n` } });
  assert.match(text, /pr-review-watch\.mjs" wait https:\/\/github\.com\/xwiki\/xwiki-dev-llm\/pull\/566/);
  assert.match(text, /in the background/);
  assert.match(text, /Never merge/);
  assert.equal(createdContext({ tool_input: { command: 'gh pr view 1' }, tool_response: { stdout: URL } }), '');
});

// A fake API holding PR 566 at three moments: before its review, reviewed, and merged unreviewed.
const api = ({ reviews = [], state = 'open' }) => async (path) => (path.includes('/reviews') ? reviews : { state });

test('the wait ends on the routine review only, or on a closed PR', async () => {
  const human = { body: 'LGTM', html_url: 'h' };
  const routine = { body: 'Review…\n<!-- pr-review-routine 0c19d07 -->', html_url: `${URL}#pullrequestreview-1` };
  assert.equal(await poll(URL, api({ reviews: [human] })), null);
  assert.equal(await poll(URL, api({ reviews: [human, routine] })), `review ${URL}#pullrequestreview-1`);
  assert.equal(await poll(URL, api({ state: 'closed' })), 'closed');
  assert.equal(await poll(URL, async () => { throw new Error('offline'); }), null, 'a failed call waits on');
});
