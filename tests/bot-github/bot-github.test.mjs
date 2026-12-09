// How a routine writes to GitHub as the bot (xwiki/scripts/bot-github.mjs), against a fake GitHub:
// the identity checked before and read back after, a reused PR, the brake a caller adds, a lock that
// fails, and a write refused without the bot token.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { BOT, LABEL, Refused, commentOnPullRequest, openPullRequest } from '../../xwiki/scripts/bot-github.mjs';

let calls;
let routes;
const realFetch = globalThis.fetch;
const realToken = process.env.GH_TOKEN_BOT;
const realLog = console.log;

/** A fake api.github.com: `routes` maps "METHOD /path" to a body, or to a function of the request body. */
beforeEach(() => {
  calls = [];
  routes = {};
  process.env.GH_TOKEN_BOT = 'bot-token';
  console.log = () => {};
  globalThis.fetch = async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${url.replace('https://api.github.com', '')}`;
    calls.push({ key, body: init.body && JSON.parse(init.body), auth: init.headers?.Authorization });
    const route = routes[key];
    if (route === undefined) return new Response('not found', { status: 404 });
    if (route instanceof Response) return route;
    const body = typeof route === 'function' ? route(init.body && JSON.parse(init.body)) : route;
    return body === null ? new Response(null, { status: 204 }) : Response.json(body);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = realLog;
  if (realToken === undefined) delete process.env.GH_TOKEN_BOT;
  else process.env.GH_TOKEN_BOT = realToken;
});

const writes = () => calls.filter(call => !call.key.startsWith('GET ')).map(call => call.key);
const PR = { number: 7, html_url: 'https://github.com/o/r/pull/7', user: { login: BOT } };
const options = { repo: 'o/r', head: 'claude/x', base: 'master', title: 'T', body: 'B', write: true };

function botGithub() {
  routes['GET /user'] = { login: BOT };
  routes['GET /repos/o/r/pulls?state=open&head=o:claude%2Fx'] = [];
  routes['POST /repos/o/r/pulls'] = PR;
  routes['POST /repos/o/r/issues/7/labels'] = [];
  routes['POST /repos/o/r/issues/7/assignees'] = {};
  routes['PUT /repos/o/r/issues/7/lock'] = null;
}

test('a PR is opened, labelled, assigned and locked as the bot, with the bot token', async () => {
  botGithub();
  const result = await openPullRequest({ ...options, assignees: ['someone'] });
  assert.equal(result.url, PR.html_url);
  assert.equal(result.locked, true);
  assert.deepEqual(writes(), ['POST /repos/o/r/pulls', 'POST /repos/o/r/issues/7/labels',
    'POST /repos/o/r/issues/7/assignees', 'PUT /repos/o/r/issues/7/lock']);
  assert.deepEqual(calls.find(call => call.key.endsWith('/labels')).body, { labels: [LABEL] });
  assert.ok(calls.every(call => call.auth === 'Bearer bot-token'));
});

test('a rehearsal writes nothing and asks GitHub nothing', async () => {
  const result = await openPullRequest({ ...options, write: false });
  assert.equal(result.url, null);
  assert.deepEqual(calls, []);
  assert.ok(result.steps.every(step => step.startsWith('would ')));
});

test('a token that is not the bot writes nothing', async () => {
  botGithub();
  routes['GET /user'] = { login: 'a-person' };
  await assert.rejects(openPullRequest(options), error => error instanceof Refused && /a-person/.test(error.message));
  assert.deepEqual(writes(), []);
});

test('no bot token: no write, and no fallback to another token', async () => {
  delete process.env.GH_TOKEN_BOT;
  process.env.GH_TOKEN = 'personal';
  try {
    await assert.rejects(openPullRequest(options), Refused);
  } finally {
    delete process.env.GH_TOKEN;
  }
  assert.deepEqual(writes(), []);
});

test('an open PR for the same head is completed, never opened twice, and the brake is not asked', async () => {
  botGithub();
  routes['GET /repos/o/r/pulls?state=open&head=o:claude%2Fx'] = [PR];
  let asked = false;
  const result = await openPullRequest({ ...options, beforeOpen: async () => { asked = true; return 'no'; } });
  assert.equal(asked, false);
  assert.match(result.steps[0], /reused open PR #7/);
  assert.ok(!writes().includes('POST /repos/o/r/pulls'));
});

test('the caller\'s brake refuses a new PR before anything is written', async () => {
  botGithub();
  const result = await openPullRequest({ ...options, beforeOpen: async () => 'two already' });
  assert.equal(result.refused, 'two already');
  assert.deepEqual(writes(), []);
});

test('a PR that came back under another name is reported, and nothing more is done on it', async () => {
  botGithub();
  routes['POST /repos/o/r/pulls'] = { ...PR, user: { login: 'a-person' } };
  const result = await openPullRequest(options);
  assert.match(result.refused, /a-person/);
  assert.deepEqual(writes(), ['POST /repos/o/r/pulls']);
});

test('a label or lock the bot\'s role does not allow is reported, not thrown, and the rest goes on', async () => {
  botGithub();
  routes['POST /repos/o/r/issues/7/labels'] = new Response('forbidden', { status: 403 });
  routes['PUT /repos/o/r/issues/7/lock'] = new Response('forbidden', { status: 403 });
  const result = await openPullRequest(options);
  assert.equal(result.url, PR.html_url);
  assert.equal(result.locked, false);
  assert.match(result.steps.join('\n'), /NOT labelled llm-agent[\s\S]*NOT locked/);
});

test('the bot comments only on its own PRs, and checks the comment came back as the bot', async () => {
  routes['GET /user'] = { login: BOT };
  routes['GET /repos/o/r/pulls/7'] = PR;
  routes['POST /repos/o/r/issues/7/comments'] = { html_url: 'c', user: { login: BOT } };
  assert.deepEqual(await commentOnPullRequest({ repo: 'o/r', number: 7, body: 'hi', write: true }), { url: 'c' });

  routes['GET /repos/o/r/pulls/8'] = { ...PR, number: 8, user: { login: 'a-person' } };
  const refused = await commentOnPullRequest({ repo: 'o/r', number: 8, body: 'hi', write: true });
  assert.match(refused.refused, /opened by a-person/);
  assert.equal(writes().length, 1);
});
