// The release script's hook inventory: a hook added under an event that already had hooks is a new
// capability (the v2.4.4..v2.4.5 case, released as a patch while the inventory held event names only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hookCommands } from '../../scripts/hook-inventory.mjs';

const cmd = (script) => ({ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/scripts/${script}"` });
const v244 = { hooks: {
  UserPromptSubmit: [{ hooks: [cmd('kb-hooks.mjs" prompt'), cmd('skill-gate.mjs')] }],
  PreToolUse: [{ matcher: 'Bash', hooks: [cmd('check-commit-text.mjs'), { ...cmd('check-commit-text.mjs'), if: 'Bash(gh pr*)' }] }],
} };
const v245 = structuredClone(v244);
v245.hooks.UserPromptSubmit[0].hooks.push(cmd('pr-review-watch.mjs" prompt'));
v245.hooks.PreToolUse[0].hooks.push(cmd('pr-review-watch.mjs" record'));

test('each script and mode per event, once', () => {
  assert.deepEqual(hookCommands(JSON.stringify(v244)),
    ['UserPromptSubmit kb-hooks.mjs prompt', 'UserPromptSubmit skill-gate.mjs', 'PreToolUse check-commit-text.mjs']);
});

test('a hook added under an existing event shows up', () => {
  const before = new Set(hookCommands(JSON.stringify(v244)));
  assert.deepEqual(hookCommands(JSON.stringify(v245)).filter((h) => !before.has(h)),
    ['UserPromptSubmit pr-review-watch.mjs prompt', 'PreToolUse pr-review-watch.mjs record']);
});

test('an unreadable hooks.json is an empty inventory', () => {
  assert.deepEqual(hookCommands('{'), []);
});
