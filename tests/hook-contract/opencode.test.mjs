// What opencode sees of the four plugins in xwiki/opencode/plugins/: each default export driven through
// both of its APIs — `server` (opencode 1.x: `tool.execute.before/after`, `chat.message`) and `setup`
// (opencode 2.x: `ctx.tool.hook("execute.*")`) — with the input and output shapes opencode passes, and
// what each throws or writes into its output pinned. opencode loads them in its Bun binary, whose argv[1]
// is virtual (tests/opencode/plugins.test.mjs); the shared scripts come from XWIKI_LLM_HOME.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  AUTOLINK_12, AUTOLINK_BOB, DIFF_FOO, FEATURE_DEPLOY, FOO, FOO_PATH, FOO_TEST, GATE_TEST, HOME, LICENSE, PERSONAL, POM, REPO,
  SCOPED, TEST_PATH, UNATTRIBUTED, collapsePointers, gateState, git, makeRepo, tempDir, useStateInProcess,
} from './harness.mjs';

process.argv[1] = '/$bunfs/root/src/index.js';
const state = tempDir('state');
useStateInProcess(state);
process.env.XWIKI_LLM_HOME = HOME;

const plugin = async (name) => (await import(pathToFileURL(join(REPO, 'xwiki', 'opencode', 'plugins', name)).href)).default;
const PLUGINS = ['xwiki-commit-text.js', 'xwiki-commit-gates.js', 'xwiki-kb-pointers.js', 'xwiki-line-endings.js'];

/** Runs a plugin's 2.x `setup` against a fake context and returns the handlers it registered, by event. */
async function setup(p, directory) {
  const hooks = {};
  await p.setup({ location: { directory }, tool: { hook: async (name, fn) => { hooks[name] = fn; } } });
  return hooks;
}

const message = (expected) => (e) => {
  assert.equal(e.message, expected);
  return true;
};

test('every plugin keeps its id and hooks, and registers none without XWIKI_LLM_HOME', async () => {
  const ids = [];
  const v1 = [];
  const v2 = [];
  for (const name of PLUGINS) {
    const p = await plugin(name);
    ids.push(p.id);
    v1.push(Object.keys(await p.server({ directory: REPO })).sort());
    v2.push(Object.keys(await setup(p, REPO)).sort());
  }
  assert.deepEqual(ids, ['xwiki-commit-text', 'xwiki-commit-gates', 'xwiki-kb-pointers', 'xwiki-line-endings']);
  assert.deepEqual(v1, [['tool.execute.before'], ['tool.execute.after', 'tool.execute.before'],
    ['chat.message', 'tool.execute.after'], ['tool.execute.after']]);
  assert.deepEqual(v2, [['execute.before'], ['execute.after', 'execute.before'], ['execute.after'], ['execute.after']]);
  delete process.env.XWIKI_LLM_HOME;
  try {
    for (const name of PLUGINS) {
      const p = await plugin(name);
      assert.deepEqual(await p.server({ directory: REPO }), {}, name);
      assert.deepEqual(await setup(p, REPO), {}, name);
    }
  } finally {
    process.env.XWIKI_LLM_HOME = HOME;
  }
});

// ---- xwiki-commit-text.js ----------------------------------------------------------------------------

test('commit-text 1.x: tool.execute.before throws the refusal, for bash and the discourse MCP', async () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': POM } });
  const { 'tool.execute.before': before } = await (await plugin('xwiki-commit-text.js')).server({ directory: repo });
  const call = (tool, args) => before({ tool, sessionID: 's', callID: 'c' }, { args });
  await assert.rejects(call('bash', { command: "git commit -m 'XWIKI-1: Fix\n\nThanks @bob'" }), message(AUTOLINK_BOB));
  await assert.rejects(call('bash', { command: "gh pr comment 1 --body 'LGTM'" }), message(UNATTRIBUTED));
  await assert.rejects(call('discourse_discourse_create_post', { topic_id: 1, raw: '+1' }), message(UNATTRIBUTED));
  assert.equal(await call('discourse_discourse_create_post', { raw: '+1\n\nCo-written with Claude Code' }), undefined);
  assert.equal(await call('bash', { command: "git commit -m 'XWIKI-1: Fix'" }), undefined);
  assert.equal(await call('read', { filePath: '/x' }), undefined);
});

test('commit-text 2.x: execute.before throws the refusal', async () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': POM } });
  const hooks = await setup(await plugin('xwiki-commit-text.js'), repo);
  const call = (tool, input) => hooks['execute.before']({ tool, input, sessionID: 's', callID: 'c' });
  assert.throws(() => call('bash', { command: "git commit -m 'XWIKI-1: Fix\n\nThanks @bob'" }), message(AUTOLINK_BOB));
  assert.throws(() => call('discourse_discourse_create_post', { raw: '+1' }), message(UNATTRIBUTED));
  assert.equal(call('bash', { command: 'git status' }), undefined);
});

test('commit-text: the 2.x hook judges a message in the bash call\'s workdir, the 1.x one in the session directory', async () => {
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': POM } });
  const gh = makeRepo(SCOPED, { files: { 'pom.xml': `${LICENSE}<project><issueManagement><system>GitHub</system></issueManagement></project>\n` } });
  const command = "git commit -m 'XWIKI-1: Fix\n\nSee #12'";
  const p = await plugin('xwiki-commit-text.js');
  const v2 = await setup(p, gh);
  assert.throws(() => v2['execute.before']({ tool: 'bash', input: { command, workdir: jira }, sessionID: 's', callID: 'c' }),
    message(AUTOLINK_12));
  const v1 = await p.server({ directory: gh });
  // CURRENT BEHAVIOUR (suspected bug: the 1.x hook ignores `args.workdir`, which the commit-gates plugin
  // honours, and judges the message in the session directory: a `#12` committed to a JIRA repo from a
  // session opened in a GitHub-Issues repo passes).
  assert.equal(await v1['tool.execute.before']({ tool: 'bash', sessionID: 's', callID: 'c' }, { args: { command, workdir: jira } }),
    undefined);
});

// ---- xwiki-commit-gates.js ---------------------------------------------------------------------------

const BAR = 'core/src/main/java/org/xwiki/foo/internal/Bar.java';
const ADVICE = 'XWiki diff check — advice, not a refusal:\n'
  + `- \`[Misc]\` on a commit changing ${BAR}: a change users can see needs its JIRA issue (kb/conventions/commit-messages.md).`;
const advised = () => makeRepo(SCOPED, { files: { 'pom.xml': POM },
  staged: { [BAR]: '/*\n * GNU Lesser General Public License\n */\npackage org.xwiki.foo.internal;\n\npublic class Bar\n{\n}\n' } });

test('commit-gates 1.x: findings, a feature-deploy install and the skill gate throw; advice is appended after the call', async () => {
  const p = await plugin('xwiki-commit-gates.js');
  const dirty = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [FOO_PATH]: FOO } });
  const hooks = await p.server({ directory: tempDir('plain') });
  const before = (args, sessionID = 's', callID = 'c', tool = 'bash') => hooks['tool.execute.before']({ tool, sessionID, callID },
    { args });
  // The repo comes from the bash call's workdir.
  await assert.rejects(before({ command: "git commit -m 'XWIKI-1: Add Foo'", workdir: dirty }), message(DIFF_FOO(FOO_PATH)));
  const mvn = makeRepo(SCOPED, { files: { 'pom.xml': `${LICENSE}<project><version>1.0-SNAPSHOT</version></project>\n` } });
  git(mvn, 'checkout', '-q', '-b', 'feature-deploy-oc');
  await assert.rejects(before({ command: 'mvn install', workdir: mvn }), message(FEATURE_DEPLOY('feature-deploy-oc', mvn, '1.0-SNAPSHOT')));
  const tests = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [TEST_PATH]: FOO_TEST } });
  const commit = { command: "git commit -m 'XWIKI-1: Test Foo'", workdir: tests };
  await assert.rejects(before(commit, 'oc-gate'), message(GATE_TEST(TEST_PATH)));
  assert.equal(await before(commit, 'oc-gate'), undefined);
  // A skill loaded through the skill tool is recorded for the session: no refusal.
  await before({ name: 'xwiki-test-guidelines' }, 'oc-loaded', 'c', 'skill');
  await before({ name: 'xwiki:xwiki-increase-test-coverage' }, 'oc-loaded', 'c', 'skill');
  assert.deepEqual(gateState(state, 'oc-loaded'), { loaded: ['xwiki-test-guidelines', 'xwiki-increase-test-coverage'], denied: [] });
  assert.equal(await before(commit, 'oc-loaded'), undefined);
  // Advice waits for its call to finish, then is appended to the tool output once.
  assert.equal(await before({ command: "git commit -m '[Misc] Add Bar'", workdir: advised() }, 's', 'adv'), undefined);
  const output = { title: 'bash', output: '[master 1a2b3c4] [Misc] Add Bar', metadata: {} };
  await hooks['tool.execute.after']({ tool: 'bash', sessionID: 's', callID: 'adv' }, output);
  assert.equal(output.output, `[master 1a2b3c4] [Misc] Add Bar\n\n${ADVICE}`);
  await hooks['tool.execute.after']({ tool: 'bash', sessionID: 's', callID: 'adv' }, output);
  assert.equal(output.output, `[master 1a2b3c4] [Misc] Add Bar\n\n${ADVICE}`);
});

test('commit-gates 2.x: execute.before throws; advice goes into result.output and result.content of a completed call', async () => {
  const p = await plugin('xwiki-commit-gates.js');
  const dirty = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [FOO_PATH]: FOO } });
  const hooks = await setup(p, dirty);
  const before = (input, sessionID, callID = 'c', tool = 'bash') => hooks['execute.before']({ tool, input, sessionID, callID });
  assert.throws(() => before({ command: "git commit -m 'XWIKI-1: Add Foo'" }, 's'), message(DIFF_FOO(FOO_PATH)));
  const tests = makeRepo(SCOPED, { files: { 'pom.xml': POM }, staged: { [TEST_PATH]: FOO_TEST } });
  before({ name: 'xwiki-test-guidelines' }, 'oc2-loaded', 'c', 'skill');
  assert.deepEqual(gateState(state, 'oc2-loaded'), { loaded: ['xwiki-test-guidelines'], denied: [] });
  assert.throws(() => before({ command: "git commit -m 'XWIKI-1: Test'", workdir: tests }, 'oc2-loaded'),
    message(`XWiki skill gate — this commit touches ${TEST_PATH} (xwiki-increase-test-coverage); the rules for it are in `
      + 'skill xwiki-increase-test-coverage, which this session has not loaded. Load it with your Skill tool, check the diff '
      + 'against it, fix what breaks a rule, then commit again: this gate refuses one commit per skill, the next one goes through.\n'));
  const repo = advised();
  const commit = { command: "git commit -m '[Misc] Add Bar'", workdir: repo };
  assert.equal(before(commit, 's', 'ok'), undefined);
  const result = { output: 'done', content: [{ type: 'text', text: 'done' }] };
  hooks['execute.after']({ tool: 'bash', callID: 'ok', status: 'completed', result });
  assert.deepEqual(result, { output: `done\n\n${ADVICE}`, content: [{ type: 'text', text: 'done' }, { type: 'text', text: ADVICE }] });
  // A call that did not complete drops its advice.
  before(commit, 's', 'failed');
  const failed = { output: 'error', content: [] };
  hooks['execute.after']({ tool: 'bash', callID: 'failed', status: 'error', result: failed });
  hooks['execute.after']({ tool: 'bash', callID: 'failed', status: 'completed', result: failed });
  assert.deepEqual(failed, { output: 'error', content: [] });
});

// ---- xwiki-kb-pointers.js ----------------------------------------------------------------------------

const KB_HEADER = (subject) => `XWiki KB pointers${subject ? ` for ${subject}` : ''} — candidates, not answers. If one looks `
  + 'relevant, Read only its named `## Section` of the file under <REPO>/xwiki/kb/; `[proposed: under discussion]` entries '
  + 'are not rules.\n<pointers>';
const JAVA = 'core/src/main/java/org/xwiki/foo/A.java';
const LOGGER = 'class A\n{\n    private static final Logger LOGGER = LoggerFactory.getLogger(A.class);\n}\n';

test('kb-pointers 1.x: chat.message pushes the prompt pointers as a synthetic part; nothing out of scope', async () => {
  const p = await plugin('xwiki-kb-pointers.js');
  const ask = async (directory, sessionID) => {
    const hooks = await p.server({ directory });
    const output = { message: { id: 'msg_1' }, parts: [{ type: 'text', text: 'where do I put a new data migration in xwiki-platform' }] };
    await hooks['chat.message']({ sessionID, messageID: 'msg_in' }, output);
    return output.parts.slice(1);
  };
  const [part, ...more] = await ask(makeRepo(SCOPED), 'oc-chat');
  assert.deepEqual(more, []);
  assert.match(part.id, /^prt_[0-9a-f]+$/);
  assert.deepEqual({ ...part, id: '<id>', text: collapsePointers(part.text) },
    { id: '<id>', sessionID: 'oc-chat', messageID: 'msg_1', type: 'text', text: KB_HEADER(), synthetic: true });
  assert.deepEqual(await ask(makeRepo(PERSONAL), 'oc-chat2'), []);
});

test('kb-pointers 1.x: edit and bash pointers are appended to the tool output', async () => {
  const p = await plugin('xwiki-kb-pointers.js');
  const repo = makeRepo(SCOPED, { files: { [JAVA]: 'class A\n{\n}\n' } });
  const hooks = await p.server({ directory: repo });
  const edit = { title: 'A.java', output: 'Edit applied successfully.', metadata: {} };
  await hooks['tool.execute.after']({ tool: 'edit', sessionID: 'oc-edit', callID: 'c',
    args: { filePath: join(repo, JAVA), oldString: 'class A\n{\n', newString: LOGGER } }, edit);
  assert.equal(collapsePointers(edit.output), `Edit applied successfully.\n\n${KB_HEADER(JAVA)}`);
  writeFileSync(join(repo, JAVA), LOGGER);
  const sh = { title: 'bash', output: '', metadata: {} };
  await hooks['tool.execute.after']({ tool: 'bash', sessionID: 'oc-bash', callID: 'c',
    args: { command: `perl -pi -e 's/x/x/' ${JAVA}` } }, sh);
  assert.equal(collapsePointers(sh.output), `\n\n${KB_HEADER(JAVA)}`);
  // A read-only command, or a tool without a string output, gets nothing.
  const read = { title: 'bash', output: 'x', metadata: {} };
  await hooks['tool.execute.after']({ tool: 'bash', sessionID: 'oc-bash2', callID: 'c', args: { command: `cat ${JAVA}` } }, read);
  assert.equal(read.output, 'x');
});

test('kb-pointers 1.x: a skill tool call is recorded, so the edit hook no longer names that skill', async () => {
  const p = await plugin('xwiki-kb-pointers.js');
  const repo = makeRepo(SCOPED);
  const hooks = await p.server({ directory: repo });
  const deprecate = async (sessionID) => {
    const out = { title: 'A.java', output: 'ok', metadata: {} };
    await hooks['tool.execute.after']({ tool: 'write', sessionID, callID: 'c',
      args: { filePath: join(repo, JAVA), content: 'class A\n{\n    @Deprecated\n    void old() {}\n}\n' } }, out);
    return out.output;
  };
  assert.match(await deprecate('oc-fresh'), /^ok\n\nBefore going further, load with your Skill tool: xwiki-legacy — /);
  const skill = { title: 'skill', output: 'loaded', metadata: {} };
  await hooks['tool.execute.after']({ tool: 'skill', sessionID: 'oc-skill', callID: 'c', args: { name: 'xwiki-legacy' } }, skill);
  assert.equal(skill.output, 'loaded');
  assert.deepEqual(JSON.parse(readFileSync(join(state, 'xwiki-llm', 'kb-hooks', 'oc-skill.json'), 'utf8')), ['skill:xwiki-legacy']);
  assert.doesNotMatch(await deprecate('oc-skill'), /xwiki-legacy/);
});

test('kb-pointers 2.x: no prompt hook; edit pointers go into result.output and result.content of a completed call', async () => {
  const p = await plugin('xwiki-kb-pointers.js');
  const repo = makeRepo(SCOPED);
  const hooks = await setup(p, repo);
  const event = (sessionID, status, result) => ({ tool: 'write', sessionID, callID: 'c', status, result,
    input: { filePath: join(repo, JAVA), content: LOGGER } });
  const result = { output: 'Wrote file', content: [] };
  hooks['execute.after'](event('oc2-edit', 'completed', result));
  assert.equal(collapsePointers(result.output), `Wrote file\n\n${KB_HEADER(JAVA)}`);
  assert.deepEqual(result.content.map((c) => ({ ...c, text: collapsePointers(c.text) })), [{ type: 'text', text: KB_HEADER(JAVA) }]);
  const failed = { output: 'error', content: [] };
  hooks['execute.after'](event('oc2-edit2', 'error', failed));
  assert.deepEqual(failed, { output: 'error', content: [] });
});

// ---- xwiki-line-endings.js ---------------------------------------------------------------------------

test('line-endings: 1.x throws after the edit, 2.x appends the message to the completed result', async () => {
  const p = await plugin('xwiki-line-endings.js');
  const repo = makeRepo(null, { files: { '.gitattributes': '* text=auto eol=lf\n' } });
  const filePath = join(repo, 'notes.txt');
  writeFileSync(filePath, 'a\r\nb\r\n');
  const expected = `Line-ending mismatch in ${filePath}\n`
    + "The repository's .gitattributes requires LF (\\n) line endings for this path, but the file contains CRLF (\\r\\n).\n"
    + 'Rewrite the file with LF line endings so it does not produce a spurious whole-file diff.\n'
    + `Verify with: git add -N "${filePath}" && git ls-files --eol -- "${filePath}"\n`;
  const v1 = await p.server({ directory: repo });
  await assert.rejects(v1['tool.execute.after']({ tool: 'write', sessionID: 's', callID: 'c' },
    { title: 'notes.txt', output: '', metadata: {}, args: { filePath } }), message(expected));
  assert.equal(await v1['tool.execute.after']({ tool: 'read', sessionID: 's', callID: 'c', args: { filePath } }, { output: '' }),
    undefined);
  const v2 = await setup(p, repo);
  const result = { output: 'Wrote file', content: [] };
  v2['execute.after']({ tool: 'edit', status: 'completed', input: { filePath }, result });
  assert.deepEqual(result, { output: `Wrote file\n\n${expected}`, content: [{ type: 'text', text: expected }] });
  writeFileSync(filePath, 'a\nb\n');
  const clean = { output: 'Wrote file', content: [] };
  v2['execute.after']({ tool: 'edit', status: 'completed', input: { filePath }, result: clean });
  assert.deepEqual(clean, { output: 'Wrote file', content: [] });
});
