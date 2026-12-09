// Claude Code starts a hook of xwiki/hooks/hooks.json only when its `if` matches the Bash command: a
// permission rule `Bash(<glob>)`, read here as a match of the whole command line against the glob, `*`
// standing for any text. The harness runs each script whatever its `if`, so this is where the filter
// itself is pinned: every shape of a commit (and a PR) the guards read must start them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../../xwiki/hooks/hooks.json', import.meta.url), 'utf8'));
const bashHooks = manifest.hooks.PreToolUse.filter((group) => group.matcher === 'Bash').flatMap((group) => group.hooks);

/** Whether Claude Code's `if` rule (absent: always) lets `command` start the hook. */
function matches(rule, command) {
  if (!rule) return true;
  const glob = /^Bash\((.*)\)$/s.exec(rule)?.[1];
  if (glob === undefined) return false;
  const re = new RegExp(`^${glob.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
  return re.test(command);
}

const starts = (script, command) => bashHooks.some((hook) => hook.command.includes(`/scripts/${script}"`) && matches(hook.if, command));

const COMMITS = [
  "git commit -m 'XWIKI-1: Fix'",
  "git -c user.name=x commit -m 'XWIKI-1: Fix'",
  "git -C ../other commit -m 'XWIKI-1: Fix'",
  "git --no-pager commit -m 'XWIKI-1: Fix'",
  "bash -c \"git commit -m 'XWIKI-1: Fix'\"",
  "sh -c 'cd sub && git commit -m x'",
  "zsh -c 'git commit -m x'",
];

test('every shape of a commit starts the commit/PR text guard and the diff check', () => {
  for (const command of COMMITS) {
    assert.ok(starts('check-commit-text.mjs', command), `check-commit-text: ${command}`);
    assert.ok(starts('check-diff.mjs', command), `check-diff: ${command}`);
  }
  for (const command of ["gh pr create --title T --body 'x'", "gh pr edit 3 --body-file - <<'EOF'\nx\nEOF"]) {
    assert.ok(starts('check-commit-text.mjs', command), command);
  }
});

test('the matcher reads a rule as Claude Code does: a prefix glob on the whole line', () => {
  assert.ok(matches('Bash(git *)', 'git -C x commit'));
  assert.ok(!matches('Bash(git commit*)', 'git -C x commit'));
  assert.ok(!matches('Bash(git *)', 'echo git commit'));
  assert.ok(matches(undefined, 'anything'));
});
