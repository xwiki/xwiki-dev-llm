// docpages.py preview and the session xwikidoc.py opens before a write, against a fake wiki: a server of the
// farm on which the username is locked answers as Guest, with a 200, even with the right password.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '../../xwiki/skills/xwiki-doc-writing/tools');

// Runs `python3 <args>` against a wiki whose first `guests` sessions ignore the credentials.
async function run(args, { pages = [], guests = 0, html = '', refuse = 0 } = {}) {
  const requests = [];
  let sessions = 0;
  let refusals = refuse;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const known = /JSESSIONID=(\d+)/.exec(req.headers.cookie ?? '');
      const session = known ? Number(known[1]) : ++sessions;
      const guest = session <= guests;
      requests.push({ method: req.method, url: req.url, session, token: req.headers['xwiki-form-token'],
        form: new URLSearchParams(body) });
      if (!known) res.setHeader('Set-Cookie', `JSESSIONID=${session}; Path=/`);
      res.setHeader('XWiki-Form-Token', `token${session}`);
      if (!guest) res.setHeader('XWiki-User', 'xwiki:XWiki.Writer');
      if (req.method === 'PUT') res.statusCode = guest || refusals-- > 0 ? 401 : 202;
      res.end(`<div id="xwikicontent">${html}</div>`);
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const dir = mkdtempSync(join(tmpdir(), 'docpages-'));
  writeFileSync(join(dir, 'pages.py'), `ALL = ${JSON.stringify(pages)}\n`);
  const child = spawn('python3', args, { cwd: dir, env: { ...process.env, PYTHONPATH: TOOLS, XWIKI_USER: 'Writer',
    XWIKI_PASSWORD: 'secret', XWIKI_BASE: `http://127.0.0.1:${server.address().port}/xwiki/rest/wikis/xwiki` } });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stderr.on('data', (chunk) => { out += chunk; });
  const code = await new Promise((resolve) => { child.on('close', resolve); });
  server.close();
  return { code, out, requests, problems: out.split('\n').filter((l) => l.startsWith(' - ')).map((l) => l.slice(3)) };
}

const PUT = ['-c', "import xwikidoc as x; print(x.put_page(x.WWW, 'A.WebHome', content='c')[0])"];
const puts = (requests) => requests.filter((r) => r.method === 'PUT');

test('a write uses a second session when the first one is answered as Guest', async () => {
  const { out, requests } = await run(PUT, { guests: 1 });
  assert.equal(out.trim(), '202');
  assert.deepEqual(puts(requests).map((r) => [r.session, r.token]), [[2, 'token2']]);
});

test('no write is sent and the login stops before the lock when the account is not recognised', async () => {
  const { code, out, requests } = await run(PUT, { guests: 99 });
  assert.notEqual(code, 0);
  assert.match(out, /answered as Guest/);
  assert.equal(requests.length, 2);
  assert.deepEqual(puts(requests), []);
});

test('a write refused for a missing right is not retried, one refused for its token is, once', async () => {
  const denied = await run(PUT, { refuse: 9, html: 'Access denied' });
  assert.equal(denied.out.trim(), '401');
  assert.equal(puts(denied.requests).length, 1);
  const stale = await run(PUT, { refuse: 1, html: 'Invalid or missing form token.' });
  assert.equal(stale.out.trim(), '202');
  assert.deepEqual(puts(stale.requests).map((r) => r.session), [1, 2]);
});

const page = (name, fields = {}) => ({ space: ['documentation', name], page: 'WebHome', title: 'Foo', type: 'reference',
  target: 'user', summary: 'A foo.', content: 'x', ext: '', ...fields });
const link = (cls, href, label) => `<span class="${cls}"><a href="${href}">${label}</a></span>`;
const PREVIEW = [join(TOOLS, 'docpages.py'), 'preview'];

test('preview posts the draft and its fields to the preview action, and writes nothing', async () => {
  const { code, requests } = await run(PREVIEW, { pages: [page('foo', { faq: '== Q? ==' })], guests: 1 });
  assert.equal(code, 0);
  const posts = requests.filter((r) => r.method !== 'GET');
  assert.deepEqual(posts.map((r) => [r.method, r.url]), [['POST', '/xwiki/bin/preview/documentation/foo/WebHome']]);
  assert.equal(posts[0].form.get('form_token'), 'token2');
  assert.equal(posts[0].form.get('objectPolicy'), 'updateOrCreate');
  assert.equal(posts[0].form.get('DocApp.Code.DocumentationClass_0_faq'), '== Q? ==');
});

test('preview reports a failing macro with its message', async () => {
  const html = '<div class="box errormessage xwikirenderingerror"><span>Unknown macro: foo.</span></div>';
  const { code, problems } = await run(PREVIEW, { pages: [page('foo')], html });
  assert.equal(code, 1);
  assert.deepEqual(problems, ['documentation.foo.WebHome: RENDER error: Unknown macro: foo.']);
});

test('preview reports a link to a missing page, but not one to another page of the set', async () => {
  const html = link('wikilink', '/xwiki/bin/view/A/', 'ok')
    + link('wikicreatelink', '/xwiki/bin/create/documentation/bar/WebHome?parent=x', 'sibling')
    + link('wikicreatelink', 'https://e.org/xwiki/bin/create/Extension/HTML%20Macro?parent=x', 'gone');
  const { problems } = await run([...PREVIEW, 'documentation.foo.WebHome'],
    { pages: [page('foo'), page('bar')], html });
  assert.deepEqual(problems,
    ["documentation.foo.WebHome: link to a page that does not exist: 'gone' (Extension/HTML Macro)"]);
});
