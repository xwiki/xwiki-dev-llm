// The opencode plugins import the hook scripts for their exported checks. opencode runs them in its
// compiled Bun binary, whose argv[1] is a virtual path realpath cannot resolve: a script that throws on
// it at import time leaves its plugin with no hooks, and the guard silently does nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { invokedDirectly } from '../../xwiki/scripts/cli-entry.mjs';

const HOME = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BUNFS_ARGV1 = '/$bunfs/root/src/index.js';
const events = async () => import(pathToFileURL(join(HOME, 'xwiki', 'scripts', 'opencode-events.mjs')).href);

test('a virtual argv[1] reads as imported, not as a throw', () => {
  assert.equal(invokedDirectly(import.meta.url, BUNFS_ARGV1), false);
  assert.equal(invokedDirectly(import.meta.url, fileURLToPath(import.meta.url)), true);
});

test('every opencode plugin registers its hooks under the opencode binary argv', async () => {
  process.argv[1] = BUNFS_ARGV1;
  process.env.XWIKI_LLM_HOME = HOME;
  const expected = {
    'xwiki-commit-text.js': ['tool.execute.before'],
    'xwiki-commit-gates.js': ['tool.execute.before', 'tool.execute.after'],
    'xwiki-line-endings.js': ['tool.execute.after'],
    'xwiki-kb-pointers.js': ['chat.message', 'tool.execute.after'],
  };
  for (const [file, hooks] of Object.entries(expected)) {
    const plugin = (await import(pathToFileURL(join(HOME, 'xwiki', 'opencode', 'plugins', file)).href)).default;
    const registered = await plugin.server({ directory: HOME });
    assert.deepEqual(Object.keys(registered).sort(), hooks.sort(), file);
  }
});

test('the line-ending guard reads the file from the args opencode 1.x passes after the call', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oc-eol-'));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  writeFileSync(join(dir, '.gitattributes'), '* text=auto eol=lf\n');
  writeFileSync(join(dir, 'notes.txt'), 'alpha\r\nbeta\r\n');
  process.env.XWIKI_LLM_HOME = HOME;
  const plugin = (await import(pathToFileURL(join(HOME, 'xwiki', 'opencode', 'plugins', 'xwiki-line-endings.js')).href)).default;
  const hooks = await plugin.server({ directory: dir });
  const filePath = join(dir, 'notes.txt');
  // The shape opencode 1.18 hands tool.execute.after: args on input, the tool result as output.
  await assert.rejects(
    hooks['tool.execute.after']({ tool: 'edit', sessionID: 's', callID: 'c', args: { filePath } },
      { title: 'notes.txt', metadata: {}, output: 'Edit applied successfully.' }),
    /Line-ending mismatch/);
});

test('a 2.x result whose content is empty gets its output, then the advice, as the model would read it', async () => {
  const { appendToResult } = await events();
  const shell = { output: { exitCode: 0, output: 'ok' }, content: [] };
  appendToResult(shell, 'advice');
  assert.deepEqual(shell.content,
    [{ type: 'text', text: '{"exitCode":0,"output":"ok"}' }, { type: 'text', text: 'advice' }]);
  const text = { output: 'done', content: 'done' };
  appendToResult(text, '');
  appendToResult(text, 'advice');
  assert.deepEqual(text,
    { output: 'done', content: [{ type: 'text', text: 'done' }, { type: 'text', text: 'advice' }] });
});

test('a 2.x event read without a session directory resolves its paths against the process\'s', async () => {
  const { toolCall } = await events();
  const edit = { tool: 'edit', id: 'c', sessionID: 's', input: { path: 'a.txt', workdir: 'w' } };
  for (const directory of [undefined, null]) {
    assert.deepEqual(toolCall(edit, directory),
      { tool: 'edit', id: 'c', sessionID: 's',
        args: { path: 'a.txt', workdir: join(process.cwd(), 'w'), filePath: join(process.cwd(), 'a.txt') } });
  }
});

test('a patch names the files it writes, with the text it adds, and a malformed one none', async () => {
  const { patchFiles } = await events();
  const patch = ['*** Begin Patch', '*** Environment ID: env-1', '*** Add File: docs/new.md', '+# New', '+', '+text',
    '*** Update File: src/a.js', '*** Move to: src/b.js', '@@ function a()', ' keep', '-old', '+new', '+more',
    '*** End of File', '*** Delete File: gone.txt', '*** Update File: /abs/c.txt', '@@', '-x', '+y', '*** End Patch'];
  const expected = [{ filePath: join('/repo', 'docs/new.md'), added: '# New\n\ntext' },
    { filePath: join('/repo', 'src/b.js'), added: 'new\nmore' }, { filePath: '/abs/c.txt', added: 'y' }];
  assert.deepEqual(patchFiles(patch.join('\n'), '/repo'), expected);
  assert.deepEqual(patchFiles(patch.join('\r\n'), '/repo'), expected);
  for (const malformed of [undefined, null, 42, '', 'no patch here', '*** Add File: x\n+y', { patchText: 'x' }]) {
    assert.deepEqual(patchFiles(malformed, '/repo'), [], String(malformed));
  }
});

test('a patch ends at its last line, as opencode reads it, not at a context line quoting the end marker', async () => {
  const { patchFiles } = await events();
  const patch = ['*** Begin Patch', '*** Update File: docs/patch.md', '@@', ' *** End Patch', '+quoted',
    '*** Add File: later.txt', '+after', '*** End Patch'];
  assert.deepEqual(patchFiles(patch.join('\n'), '/repo'),
    [{ filePath: join('/repo', 'docs/patch.md'), added: 'quoted' },
      { filePath: join('/repo', 'later.txt'), added: 'after' }]);
  assert.deepEqual(patchFiles(patch.slice(0, -1).join('\n'), '/repo'), [], 'no end marker: opencode applies nothing');
});
