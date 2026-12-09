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

const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'xwiki', 'scripts', 'routine-setup.sh');

const stubs = {
  sudo: '#!/bin/bash\nexec "$@"\n',
  'apt-get': `#!/bin/bash
echo "apt-get $*" >> "$STUB_LOG"
case "$1" in
  update) exit "\${STUB_APT_UPDATE_EXIT:-0}" ;;
  *) [[ " $* " == *" install "* ]] && exit "\${STUB_APT_INSTALL_EXIT:-0}"; exit 0 ;;
esac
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
      // Where the routine's checkouts are, empty unless a test puts one there.
      ROUTINE_SETUP_CHECKOUTS: join(root, 'checkouts'),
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
  };
}

test('with no module, every module but the extra plugins runs, as for the shared environment', () => {
  const r = run([]);
  assert.equal(r.status, 0, r.out);
  for (const module of ['base', 'docker', 'plugins', 'ci-check-automode']) {
    assert.match(r.out, new RegExp(`routine-setup: ${module}\\n`));
  }
  assert.match(r.log, /apt-get install -y -qq gh jq openjdk-17-jdk openjdk-21-jdk/);
  assert.match(r.log, /claude plugin install xwiki@xwiki-dev-llm --scope user/);
  assert.ok(existsSync(join(r.bin, 'xmvn')));
  assert.ok(existsSync(join(r.bin, 'xwiki-start-dockerd')));
  assert.ok(r.settings.autoMode.allow.includes('$defaults'));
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

test('an extra plugin is installed afresh from the routine\'s checkout of its repository when there is one', () => {
  const root = mkdtempSync(join(tmpdir(), 'routine-setup-'));
  const checkout = join(root, 'checkouts', 'xwiki-dev-security-llm');
  mkdirSync(join(checkout, '.claude-plugin'), { recursive: true });
  writeFileSync(join(checkout, '.claude-plugin', 'marketplace.json'), '{"name": "xwiki-dev-security-llm"}');
  const stale = join(root, 'home', '.claude', 'plugins', 'cache', 'xwiki-dev-security-llm', 'xwiki-security', '0.2.3');
  mkdirSync(stale, { recursive: true });
  const r = run(['--plugin', 'xwiki/xwiki-dev-security-llm:xwiki-security'], { root });
  assert.equal(r.status, 0, r.out);
  assert.match(r.log, /claude plugin marketplace remove xwiki-dev-security-llm\n/);
  assert.match(r.log, new RegExp(`claude plugin marketplace add ${checkout}\n`));
  assert.match(r.log, /claude plugin install xwiki-security@xwiki-dev-security-llm --scope user/);
  assert.doesNotMatch(r.log, /github\.com\/xwiki\/xwiki-dev-security-llm/);
  assert.ok(!existsSync(stale), 'the copy cached under the same version is dropped');
  assert.match(r.out, /routine-setup: xwiki-security from .*xwiki-dev-security-llm/);
});

test('a checkout that fails to install falls back to GitHub', () => {
  const root = mkdtempSync(join(tmpdir(), 'routine-setup-'));
  const checkout = join(root, 'checkouts', 'xwiki-dev-security-llm');
  mkdirSync(join(checkout, '.claude-plugin'), { recursive: true });
  writeFileSync(join(checkout, '.claude-plugin', 'marketplace.json'), '{}');
  const r = run(['--plugin', 'xwiki/xwiki-dev-security-llm:xwiki-security'], { root, env: { STUB_CLAUDE_FAIL: `add ${checkout}` } });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /SETUP-WARNING: plugin xwiki\/xwiki-dev-security-llm:xwiki-security not installed from/);
  assert.match(r.log, /claude plugin marketplace add https:\/\/github\.com\/xwiki\/xwiki-dev-security-llm/);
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
