// The routine setup script (xwiki/scripts/routine-setup.sh), run for real with a fake HOME and stubs
// for the commands that reach the network or the system (sudo, apt-get, git, claude): which modules
// run, what they write into ~/.claude/settings.json, and how a failure is reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = join(repoRoot, 'xwiki', 'scripts', 'routine-setup.sh');

const stubs = {
  sudo: '#!/bin/bash\nexec "$@"\n',
  'apt-get': `#!/bin/bash
echo "apt-get $*" >> "$STUB_LOG"
if [[ " $* " == *" update "* ]]; then sleep "\${STUB_APT_UPDATE_SLEEP:-0}"; exit "\${STUB_APT_UPDATE_EXIT:-0}"; fi
[[ " $* " == *" install "* ]] && exit "\${STUB_APT_INSTALL_EXIT:-0}"
exit 0
`,
  git: `#!/bin/bash
echo "git $*" >> "$STUB_LOG"
if [[ "$1" == clone ]]; then
  target="\${@: -1}"
  mkdir -p "$target/.git" "$target/bash"
  printf '#!/bin/bash\\n' > "$target/bash/xmvn"
fi
`,
  claude: `#!/bin/bash
echo "claude $*" >> "$STUB_LOG"
[[ -n "\${STUB_CLAUDE_FAIL:-}" && "$*" == *"$STUB_CLAUDE_FAIL"* ]] && exit 1
exit 0
`,
};

/** Runs the script with `args` in a fresh sandbox; returns its status, output, log and settings. */
function run(args, { env = {}, settings, root = mkdtempSync(join(tmpdir(), 'routine-setup-')) } = {}) {
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const stubDir = join(root, 'stubs');
  for (const dir of [home, bin, stubDir]) mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(stubDir, name), body);
    chmodSync(join(stubDir, name), 0o755);
  }
  const settingsFile = join(home, '.claude', 'settings.json');
  if (settings) {
    mkdirSync(dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, JSON.stringify(settings));
  }
  const log = join(root, 'log');
  writeFileSync(log, '');
  const result = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${stubDir}:${process.env.PATH}`,
      HOME: home,
      ROUTINE_SETUP_BIN_DIR: bin,
      ROUTINE_SETUP_LOG: join(root, 'setup.log'),
      // The bot-guard module fetches its files from this checkout rather than from GitHub's master.
      ROUTINE_SETUP_RAW: `file://${repoRoot}`,
      ROUTINE_SETUP_LIB_DIR: join(root, 'lib'),
      STUB_LOG: log,
      ...env,
    },
  });
  return {
    status: result.status,
    out: result.stdout + result.stderr,
    log: readFileSync(log, 'utf8'),
    settings: existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {},
    bin,
    root,
    setupLog: existsSync(join(root, 'setup.log')) ? readFileSync(join(root, 'setup.log'), 'utf8') : '',
  };
}

test('with no module, every module but the extra plugins runs, as for the shared environment', () => {
  const r = run([]);
  assert.equal(r.status, 0, r.out);
  for (const module of ['base', 'docker', 'plugins', 'ci-check-automode', 'bot-guard']) {
    assert.match(r.out, new RegExp(`routine-setup: ${module} \\(`));
  }
  assert.match(r.log, /apt-get .*install -y -qq gh jq openjdk-17-jdk openjdk-21-jdk/);
  assert.match(r.log, /claude plugin install xwiki@xwiki-dev-llm --scope user/);
  assert.ok(existsSync(join(r.bin, 'xmvn')));
  assert.ok(existsSync(join(r.bin, 'xwiki-start-dockerd')));
  assert.ok(r.settings.autoMode.allow.includes('$defaults'));
});

test('bot-guard installs the guard with its parser and hooks it on Bash, once', () => {
  const first = run(['bot-guard']);
  assert.equal(first.status, 0, first.out);
  const lib = join(first.root, 'lib');
  assert.ok(existsSync(join(lib, 'bot-guard.mjs')));
  assert.ok(existsSync(join(lib, 'shell-commands.mjs')));
  const again = run(['bot-guard'], { root: first.root });
  assert.equal(again.status, 0, again.out);
  assert.deepEqual(again.settings.hooks.PreToolUse, [
    { matcher: 'Bash', hooks: [{ type: 'command', command: `node ${join(lib, 'bot-guard.mjs')}` }] },
    { matcher: 'mcp__.*', hooks: [{ type: 'command', command: `node ${join(lib, 'bot-guard.mjs')}` }] },
  ]);
  const guard = spawnSync('node', [join(lib, 'bot-guard.mjs')], {
    input: JSON.stringify({ tool_input: { command: 'gh pr create --title x --body y' } }), encoding: 'utf8' });
  assert.equal(guard.status, 2, 'the installed copy runs on its own');
  assert.match(guard.stderr, /bot-github\.mjs/);
});

test('a guard file that cannot be fetched fails the bot-guard module', () => {
  const r = run(['bot-guard'], { env: { ROUTINE_SETUP_RAW: 'file:///nonexistent' } });
  assert.equal(r.status, 1);
  assert.match(r.out, /SETUP-FAILED: bot-guard/);
});

test('only the modules named run', () => {
  const r = run(['docker']);
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.log, /apt-get|claude/);
  assert.equal(r.settings.autoMode, undefined);
  assert.deepEqual(r.settings.hooks.SessionStart, [
    { hooks: [{ type: 'command', command: join(r.bin, 'xwiki-start-dockerd') }] },
  ]);
});

test('settings are merged into what is there, and a second run adds nothing twice', () => {
  const first = run(['docker', 'ci-check-automode'], { settings: { enabledPlugins: { 'xwiki@xwiki-dev-llm': true } } });
  assert.equal(first.status, 0, first.out);
  const again = run(['docker', 'ci-check-automode'], { root: first.root });
  assert.equal(again.status, 0, again.out);
  assert.deepEqual(again.settings.enabledPlugins, { 'xwiki@xwiki-dev-llm': true });
  assert.equal(again.settings.hooks.SessionStart.length, 1);
  assert.equal(again.settings.autoMode.environment.length, 2);
  assert.equal(again.settings.autoMode.allow.length, 2);
  assert.match(again.settings.autoMode.environment[1], /^\*\*XWiki infrastructure\*\*: this session is the XWiki project's scheduled CI routine\./);
  assert.match(again.settings.autoMode.environment[1], /`xwiki` GitHub organization/);
  assert.match(again.settings.autoMode.allow[1], /^XWiki CI digest paste: running the xwiki-ci-check skill's `privatebin\.mjs --write`/);
});

test('--plugin adds its marketplace and plugin, and implies the plugins module', () => {
  const r = run(['base', '--plugin', 'xwiki/xwiki-dev-security-llm:xwiki-security']);
  assert.equal(r.status, 0, r.out);
  assert.match(r.log, /claude plugin marketplace add https:\/\/github\.com\/xwiki\/xwiki-dev-llm/);
  assert.match(r.log, /claude plugin marketplace add https:\/\/github\.com\/xwiki\/xwiki-dev-security-llm/);
  assert.match(r.log, /claude plugin install xwiki-security@xwiki-dev-security-llm --scope user/);
  assert.doesNotMatch(r.out, /routine-setup: docker/);
});

test('an extra plugin that cannot be installed warns and the setup goes on', () => {
  const r = run(['--plugin', 'xwiki/private-repo:secret'], { env: { STUB_CLAUDE_FAIL: 'private-repo' } });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /SETUP-WARNING: plugin xwiki\/private-repo:secret not installed/);
  assert.match(r.log, /claude plugin list/);
});

test('the xwiki plugin failing to install fails the setup, naming the module', () => {
  const r = run(['plugins'], { env: { STUB_CLAUDE_FAIL: 'xwiki-dev-llm' } });
  assert.equal(r.status, 1);
  assert.match(r.out, /SETUP-FAILED: plugins/);
});

test('an apt source that cannot be updated is skipped; an install that fails stops the setup', () => {
  const skipped = run(['base'], { env: { STUB_APT_UPDATE_EXIT: '100' } });
  assert.equal(skipped.status, 0, skipped.out);
  assert.match(skipped.out, /some apt sources could not be updated/);

  const failed = run(['base', 'docker'], { env: { STUB_APT_INSTALL_EXIT: '100' } });
  assert.equal(failed.status, 1);
  assert.match(failed.out, /SETUP-FAILED: base/);
  assert.doesNotMatch(failed.out, /routine-setup: docker/);
  assert.doesNotMatch(failed.log, /git clone/);
});

test('an unknown module or a malformed --plugin is refused before anything runs', () => {
  for (const args of [['dokcer'], ['--plugin', 'no-colon']]) {
    const r = run(args);
    assert.equal(r.status, 2);
    assert.match(r.out, /SETUP-FAILED: arguments/);
    assert.equal(r.log, '');
  }
});

test('a download that hangs is stopped at the time limit and says so', {
  skip: spawnSync('sh', ['-c', 'command -v timeout']).status !== 0 && 'no timeout command here',
}, () => {
  const r = run(['base'], { env: { STUB_APT_UPDATE_SLEEP: '5', ROUTINE_SETUP_TIMEOUT: '1' } });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /timed out after 1s: .*apt-get .*update/);
  assert.match(r.out, /some apt sources could not be updated/);
});

test('the output, with each module\'s start time, is also written to the setup log', () => {
  const r = run(['base', 'docker']);
  assert.equal(r.status, 0, r.out);
  assert.match(r.setupLog, /routine-setup: base \(\d\d:\d\d:\d\d\)/);
  assert.match(r.setupLog, /routine-setup: docker \(\d\d:\d\d:\d\d\)/);
});
