// The command-line semantics of xwiki/scripts/shell-commands.mjs, through its interface: where each
// command of a line runs, and what git or gh subcommand it is. The hooks built on it are pinned by
// tests/hook-contract/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseLine, resolvePath, subcommand } from '../../xwiki/scripts/shell-commands.mjs';

const CWD = resolve('/w');
const at = (...p) => resolve(CWD, ...p);
/** The directory each command of `line` runs in, by its first word. */
const dirs = (line, cwd = CWD) => parseLine(line, cwd).commands.map((c) => [c.tokens[0].value, c.dir]);
const dirOf = (line, word, cwd = CWD) => dirs(line, cwd).filter(([w]) => w === word).map(([, d]) => d);

test('cd moves the commands after it, relative to where it runs; ~ and absolute paths too', () => {
  assert.deepEqual(dirs('pwd && cd a && pwd; cd ../b || pwd'),
    [['pwd', CWD], ['cd', CWD], ['pwd', at('a')], ['cd', at('a')], ['pwd', at('b')]]);
  assert.deepEqual(dirOf('cd ~/x && pwd', 'pwd'), [resolve(homedir(), 'x')]);
  assert.deepEqual(dirOf('cd /abs && pwd', 'pwd'), [resolve('/abs')]);
  assert.deepEqual(dirOf('cd -P a && pwd', 'pwd'), [at('a')]);
  assert.deepEqual(dirOf('cd && pwd', 'pwd'), [homedir()]);
});

test('cd - returns to the directory the previous move left, and stays before any move', () => {
  assert.deepEqual(dirOf('cd a && cd - && pwd', 'pwd'), [CWD]);
  assert.deepEqual(dirOf('cd a && cd b && cd - && pwd && cd - && pwd', 'pwd'), [at('a'), at('a', 'b')]);
  // A fresh shell has no previous directory: `cd -` fails and stays.
  assert.deepEqual(dirOf('cd - ; pwd', 'pwd'), [CWD]);
  assert.deepEqual(dirOf('cd "$X" && cd - && pwd', 'pwd'), [CWD]);
  assert.deepEqual(dirOf('cd "$X" && cd a && cd - && pwd', 'pwd'), [null]);
});

test('pushd and popd keep a stack; a bare pushd swaps its top', () => {
  assert.deepEqual(dirOf('pushd a && pwd && pushd /b && pwd && popd && pwd && popd && pwd', 'pwd'),
    [at('a'), resolve('/b'), at('a'), CWD]);
  assert.deepEqual(dirOf('pushd a && pushd && pwd', 'pwd'), [CWD]);
  assert.deepEqual(dirOf('popd && pwd', 'pwd'), [CWD], 'popd on an empty stack fails and stays');
  assert.deepEqual(dirOf('pushd a && cd - && pwd', 'pwd'), [CWD]);
  assert.deepEqual(dirOf('pushd +1 && pwd', 'pwd'), [null]);
});

test('a directory the shell computes is unknown, and so is anything relative to it', () => {
  assert.deepEqual(dirOf('cd "$X" && pwd && cd sub && pwd && cd /abs && pwd', 'pwd'), [null, null, resolve('/abs')]);
  assert.deepEqual(dirOf('cd `dirname $0` && pwd', 'pwd'), [null]);
  assert.deepEqual(dirOf('cd ~bob && pwd', 'pwd'), [null]);
  assert.deepEqual(dirOf('pwd', 'pwd', null), [null]);
  assert.equal(resolvePath(null, 'x'), null);
  assert.equal(resolvePath(null, '/x'), resolve('/x'));
  assert.equal(resolvePath(CWD, '$HOME/x'), null);
});

test('git: the subcommand after the global options, -C moving its directory', () => {
  const git = (line, cwd = CWD) => {
    const { commands } = parseLine(line, cwd);
    const found = subcommand(commands[commands.length - 1], 'git');
    return found && [found.name, found.args.map((t) => t.value), found.dir];
  };
  assert.deepEqual(git('git commit -m x'), ['commit', ['-m', 'x'], CWD]);
  assert.deepEqual(git('git -C sub -c a=b --no-pager --git-dir=.git commit'), ['commit', [], at('sub')]);
  assert.deepEqual(git('cd a && git -C ../b -C c commit'), ['commit', [], at('b', 'c')]);
  assert.deepEqual(git('git --git-dir x --work-tree y status'), ['status', [], CWD]);
  assert.deepEqual(git('git -C "$D" commit'), ['commit', [], null]);
  assert.deepEqual(git('timeout 60 git push'), ['push', [], CWD]);
  assert.equal(git("echo 'git commit'"), null, 'a quoted word is not a program');
  assert.equal(git('git'), null);
});

test('gh: the group after -R, the directory unmoved', () => {
  const { commands } = parseLine('gh -R xwiki/x pr comment 1 --body hi', CWD);
  const gh = subcommand(commands[0], 'gh');
  assert.deepEqual([gh.name, gh.args.map((t) => t.value), gh.dir], ['pr', ['comment', '1', '--body', 'hi'], CWD]);
});

test('heredoc bodies stay tied to their command; unbalanced quoting is null', () => {
  const { commands, bodies } = parseLine("cd a && git commit -F - <<'EOF'\nmsg\nEOF\npwd", CWD);
  assert.deepEqual(commands.map((c) => c.dir), [CWD, at('a'), at('a')]);
  assert.deepEqual(bodies, ['msg']);
  assert.ok(commands[1].tokens.some((t) => t.value.includes('\u00010\u0001')));
  assert.equal(parseLine("git commit -m 'x", CWD), null);
});

test('a shell wrapper\'s script is parsed in its turn, starting where the wrapper runs, without moving the line', () => {
  const { commands, bodies } = parseLine(`cd a && bash -c 'cd b && git commit -F - <<EOF\nmsg\nEOF' && pwd`, CWD);
  assert.deepEqual(commands.map((c) => [c.tokens[0].value, c.depth, c.dir]),
    [['cd', 0, CWD], ['bash', 0, at('a')], ['cd', 1, at('a')], ['git', 1, at('a', 'b')], ['pwd', 0, at('a')]]);
  assert.deepEqual(bodies, ['msg']);
  // sh, zsh, `-lc`, a path, and a double-quoted script with escaped quotes.
  for (const line of ['sh -lc "git commit -m \\"x\\""', 'timeout 9 /bin/zsh -e -c "git commit"',
    "bash -o pipefail -c 'git commit'", "bash -euo pipefail -c 'git commit'", "bash +o posix -O extglob -c 'git commit'",
    "bash --norc --login -c 'git commit'"]) {
    assert.ok(parseLine(line, CWD).commands.some((c) => c.depth === 1 && subcommand(c, 'git')?.name === 'commit'), line);
  }
  // Nested, up to MAX_WRAPPER_DEPTH; a script that does not parse, or a quoted `bash -c`, adds nothing.
  const deep = parseLine(`bash -c "bash -c 'bash -c \\"bash -c pwd\\"'"`, CWD).commands.map((c) => c.depth);
  assert.deepEqual(deep, [0, 1, 2, 3]);
  assert.equal(parseLine(`bash -c "echo 'x"`, CWD).commands.length, 1);
  assert.equal(parseLine(`echo 'bash -c pwd'`, CWD).commands.length, 1);
});

test('ANSI-C quoting `$\'…\'` decodes its escapes; `<<\\TAG` is a heredoc', () => {
  const values = (line) => parseLine(line, CWD).commands[0].tokens.map((t) => [t.value, t.flag]);
  assert.deepEqual(values("echo $'it\\'s\\n\\t\\\\x\\x41'"), [['echo', true], ["it's\n\t\\xA", false]]);
  assert.deepEqual(values("echo a$'b'c"), [['echo', true], ['abc', true]]);
  const { commands, bodies } = parseLine('git commit -F - <<\\EOF\nmsg\nEOF', CWD);
  assert.deepEqual(bodies, ['msg']);
  assert.equal(commands.length, 1);
});

test('a script fed to a shell on a heredoc is parsed as a wrapped one; a script file is not', () => {
  const read = (line) => parseLine(line, CWD).commands.map((c) => [c.tokens[0].value, c.depth, c.dir]);
  assert.deepEqual(read("cd a && bash <<'EOF'\ncd b\ngit commit\nEOF"),
    [['cd', 0, CWD], ['bash', 0, at('a')], ['cd', 1, at('a')], ['git', 1, at('a', 'b')]]);
  assert.deepEqual(read('zsh -s arg <<EOF\npwd\nEOF').map(([w, d]) => [w, d]), [['zsh', 0], ['pwd', 1]]);
  assert.deepEqual(read('bash run.sh <<EOF\npwd\nEOF').map(([w, d]) => [w, d]), [['bash', 0]]);
  assert.deepEqual(read("bash -c 'pwd' <<EOF\nls\nEOF").map(([w, d]) => [w, d]), [['bash', 0], ['pwd', 1]]);
});
