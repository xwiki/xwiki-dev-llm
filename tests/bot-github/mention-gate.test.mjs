// The gate between a PR's conversation and the routine answering a mention of the bot
// (xwiki/scripts/mention-gate.mjs): who starts it, what it is given, and that nobody else does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fire, gate, mentions } from '../../xwiki/scripts/mention-gate.mjs';

const BOT = 'xwikiorg-llm-bot';
const person = login => ({ login, type: 'User' });

/** A fake api.github.com holding the permissions and the conversation of PR #7 of o/r. */
function github({ permissions = { committer: 'write', admin: 'admin' }, comments = [], reviews = [], inline = [] } = {}) {
  const calls = [];
  const fetchImpl = async url => {
    const path = url.replace('https://api.github.com', '');
    calls.push(path);
    const login = /\/collaborators\/([^/]+)\/permission$/.exec(path)?.[1];
    if (login) {
      return permissions[login] ? Response.json({ permission: permissions[login] }) : new Response('', { status: 404 });
    }
    const lists = { '/repos/o/r/issues/7/comments': comments, '/repos/o/r/pulls/7/reviews': reviews,
      '/repos/o/r/pulls/7/comments': inline, '/repos/o/r/pulls/7/reviews/8/comments': inline.filter(c => c.review === 8) };
    const list = lists[path.replace(/\?.*$/, '')];
    return list ? Response.json(list) : new Response('', { status: 404 });
  };
  return { fetchImpl, calls };
}

const comment = (by, body, id = 100) => ({
  action: 'created', issue: { number: 7, pull_request: {}, user: person(BOT) },
  comment: { id, user: person(by), body, html_url: `https://github.com/o/r/pull/7#issuecomment-${id}` } });

const run = (event, fake, eventName = 'issue_comment') =>
  gate({ eventName, event, repo: 'o/r', token: 't', fetchImpl: fake.fetchImpl });

test('a mention is the handle as a whole word, in any case', () => {
  assert.ok(mentions('@xwikiorg-llm-bot please rebase', BOT));
  assert.ok(mentions('Thanks.\n\n@XWikiOrg-LLM-Bot: why?', BOT));
  assert.ok(!mentions('xwikiorg-llm-bot please', BOT));
  assert.ok(!mentions('@xwikiorg-llm-bot-2 please', BOT));
  assert.ok(!mentions('mail@xwikiorg-llm-bot', BOT));
  assert.ok(!mentions(null, BOT));
  assert.ok(!mentions('> @xwikiorg-llm-bot do it\n\nagreed', BOT), 'a quoted mention');
  assert.ok(!mentions('the handle is `@xwikiorg-llm-bot`', BOT), 'inline code');
  assert.ok(!mentions('```\n@xwikiorg-llm-bot\n```', BOT), 'a code block');
  assert.ok(mentions('> their words\n\n@xwikiorg-llm-bot is that right?', BOT));
});

test('a committer mentioning the bot on its PR starts the routine with the trusted items only', async () => {
  const fake = github({
    comments: [{ id: 1, user: person('stranger') }, { id: 2, user: person(BOT) }, { id: 100, user: person('committer') }],
    reviews: [{ id: 3, user: person('admin') }, { id: 6, user: person(BOT) }],
    inline: [{ id: 4, user: { login: 'some-app', type: 'Bot' } }, { id: 5, user: person('committer') }] });
  const result = await run(comment('committer', '@xwikiorg-llm-bot please fix the typo'), fake);
  // The bot's plain comment is trusted, its review (the PR review routine's) is not.
  assert.deepEqual(result.payload.trusted, { issue_comment: [2, 100], review: [3], review_comment: [5] });
  assert.deepEqual(result.payload.trigger, { kind: 'issue_comment', id: 100, by: 'committer',
    url: 'https://github.com/o/r/pull/7#issuecomment-100', permission: 'write' });
  assert.equal(result.payload.repository, 'o/r');
  assert.equal(result.payload.pull_request, 7);
  assert.ok(!JSON.stringify(result.payload).includes('please fix'), 'the text is never passed on');
  assert.equal(fake.calls.filter(path => path.endsWith('/committer/permission')).length, 1, 'one lookup per person');
});

test('nobody but a person with write access, mentioning the bot, on the bot\'s PR, starts anything', async () => {
  const cases = [
    [comment('stranger', '@xwikiorg-llm-bot do it'), /stranger holds none/],
    [comment('reader', '@xwikiorg-llm-bot do it'), /reader holds read/],
    [comment('committer', 'looks good'), /did not mention/],
    [comment(BOT, '@xwikiorg-llm-bot loop'), /own words/],
    [{ ...comment('committer', '@xwikiorg-llm-bot do it'), action: 'edited' }, /edited/],
    [{ ...comment('committer', '@xwikiorg-llm-bot do it'), issue: { number: 7, user: person(BOT) } }, /issue/],
    [{ ...comment('committer', '@xwikiorg-llm-bot do it'), issue: { number: 7, pull_request: {}, user: person('dev') } },
      /opened by dev/],
  ];
  const app = comment('committer', '@xwikiorg-llm-bot do it');
  app.comment.user = { login: 'some-app[bot]', type: 'Bot' };
  cases.push([app, /a Bot, not a person/]);
  for (const [event, reason] of cases) {
    const result = await run(event, github({ permissions: { committer: 'write', reader: 'read' } }));
    assert.match(result.skip ?? 'started', reason);
  }
});

test('a review starts it once, whether the mention is in its body or in one of its inline comments', async () => {
  const pr = { number: 7, user: person(BOT) };
  const review = (body, inline) => run({ action: 'submitted', pull_request: pr,
    review: { id: 8, user: person('committer'), body, html_url: 'u' } },
  github({ inline }), 'pull_request_review');
  assert.deepEqual((await review('@xwikiorg-llm-bot see inline', [])).payload.trusted.review, [8]);
  const inline = await review('', [{ id: 9, review: 8, user: person('committer'), body: '@xwikiorg-llm-bot here' }]);
  assert.equal(inline.payload.trigger.kind, 'review');
  assert.deepEqual(inline.payload.trusted.review_comment, [9]);
  assert.match((await review('', [{ id: 9, review: 8, user: person('committer'), body: 'nit' }])).skip, /did not mention/);
  const lone = await run({ action: 'created', pull_request: pr, comment: { id: 9, user: person('committer'),
    body: '@xwikiorg-llm-bot here' } }, github(), 'pull_request_review_comment');
  assert.match(lone.skip, /pull_request_review_comment event/, 'its review event is the trigger');
});

test('the routine is fired with the payload as text, and a refusal is an error', async () => {
  const sent = [];
  const ok = async (url, init) => {
    sent.push({ url, init });
    return Response.json({ claude_code_session_url: 'https://claude.ai/code/session_1' });
  };
  const url = await fire({ routineId: 'trig_01abc', routineToken: 'tok', payload: { pull_request: 7 }, fetchImpl: ok });
  assert.equal(url, 'https://claude.ai/code/session_1');
  assert.equal(sent[0].url, 'https://api.anthropic.com/v1/claude_code/routines/trig_01abc/fire');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(JSON.parse(sent[0].init.body).text), { pull_request: 7 });

  const refused = async () => Response.json({ error: { message: 'bad token' } }, { status: 401 });
  await assert.rejects(fire({ routineId: 'trig_01abc', routineToken: 'tok', payload: {}, fetchImpl: refused }), /401 bad token/);
  await assert.rejects(fire({ routineId: 'x', routineToken: 'tok', payload: {}, fetchImpl: ok }), /routine id/);
  await assert.rejects(fire({ routineId: 'trig_01abc', routineToken: '', payload: {}, fetchImpl: ok }), /ROUTINE_TOKEN/);
});
