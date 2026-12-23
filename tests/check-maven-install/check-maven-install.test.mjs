// The feature-deploy install check (xwiki/scripts/check-maven-install.mjs), on real git repos: it refuses
// installing a feature-deploy-* branch under the standard snapshot version, and stays silent otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkMavenInstall, installDirs } from '../../xwiki/scripts/check-maven-install.mjs';

const pom = (version) => `<?xml version="1.0" encoding="UTF-8"?>
<project>
  <parent>
    <groupId>org.xwiki.commons</groupId>
    <artifactId>xwiki-commons-pom</artifactId>
    <version>19.0.0-SNAPSHOT</version>
  </parent>
  <artifactId>xwiki-platform</artifactId>
  <version>${version}</version>
</project>
`;
const env = {};

/** A repo on `branch` whose root pom has `version`, with a `core/pom.xml` module. */
function repo({ branch = 'feature-deploy-foo', version = '19.0.0-SNAPSHOT', remote = 'git@github.com:xwiki/xwiki-platform.git', upstream = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'check-maven-install-'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  git('init', '-q', '-b', branch);
  if (remote) git('remote', 'add', 'origin', remote);
  if (upstream) git('remote', 'add', 'upstream', upstream);
  writeFileSync(join(dir, 'pom.xml'), pom(version));
  mkdirSync(join(dir, 'core'));
  writeFileSync(join(dir, 'core', 'pom.xml'), pom(version));
  return dir;
}

const refused = (dir, command) => checkMavenInstall(command, { cwd: dir, env }) !== '';

test('installing a feature-deploy branch under the standard version is refused, with the KB home', () => {
  const dir = repo();
  const deny = checkMavenInstall('xmvn clean install -B -ntp -pl core', { cwd: dir, env });
  assert.match(deny, /feature-deploy-foo/);
  assert.match(deny, /19\.0\.0-SNAPSHOT/);
  assert.match(deny, /kb\/processes\/feature-deploy-branches\.md#Building the branches locally/);
  assert.match(deny, /-Dmaven\.repo\.local=/);
  assert.ok(refused(dir, 'mvn -B -ntp deploy'));
  assert.ok(refused(dir, 'cd core && mvn install -N'));
});

test('the shapes an agent writes are read: cd, -f, loops over poms, wrappers', () => {
  const dir = repo();
  const elsewhere = mkdtempSync(join(tmpdir(), 'check-maven-install-'));
  assert.ok(refused(elsewhere, `cd ${dir}; xmvn -B -ntp -q install -N`));
  assert.ok(refused(elsewhere, `mvn -B -ntp -N install -f ${join(dir, 'core', 'pom.xml')}`));
  assert.ok(refused(elsewhere, `mvn -B -ntp install --file=${join(dir, 'core')}`));
  assert.ok(refused(dir, 'for p in pom.xml core/pom.xml; do xmvn -B -ntp -N install -f $p || echo FAIL $p; done'));
  assert.ok(refused(dir, './mvnw -B install'));
  assert.deepEqual(installDirs('cd /a && mvn install && cd /b && mvn verify', '/'), ['/a']);
});

test('a build that installs nothing, another branch, or the branch version is let through', () => {
  const dir = repo();
  assert.ok(!refused(dir, 'xmvn clean verify -B -ntp -pl core'));
  assert.ok(!refused(dir, 'mvn test -Dtest=FooTest'));
  assert.ok(!refused(dir, 'git log --grep install'));
  assert.ok(!refused(dir, "echo 'mvn install'"));
  assert.ok(!refused(repo({ branch: 'master' }), 'mvn install'));
  assert.ok(!refused(repo({ branch: 'XWIKI-123' }), 'mvn install'));
  assert.ok(!refused(repo({ version: '19.0.0-feature-deploy-foo-SNAPSHOT' }), 'mvn install'));
  assert.ok(!refused(repo({ version: '18.4.6' }), 'mvn install'));
  assert.ok(!refused(dir, 'mvn -B -ntp install -Dmaven.repo.local=/tmp/m2-foo'));
  assert.ok(!refused(dir, 'mvn -B -ntp install -D maven.repo.local=/tmp/m2-foo'));
  assert.ok(refused(dir, 'mvn -B -ntp install -Dmaven.repo.local='));
});

test('repos out of scope and the escape hatch are let through', () => {
  assert.ok(!refused(repo({ remote: 'https://github.com/someone/fork.git' }), 'mvn install'));
  assert.ok(!refused(repo({ remote: 'https://github.com/someone/other.git', upstream: 'https://github.com/other-org/other.git' }), 'mvn install'));
  assert.ok(refused(repo({ remote: 'https://github.com/someone/xwiki-platform.git', upstream: 'https://github.com/xwiki/xwiki-platform.git' }), 'mvn install'));
  assert.ok(!refused(repo({ remote: null }), 'mvn install'));
  assert.equal(checkMavenInstall('mvn install', { cwd: repo(), env: { XWIKI_LLM_INSTALL_CHECK: 'off' } }), '');
  // The commit gates' switch is not this check's: turning those off keeps it.
  assert.ok(checkMavenInstall('mvn install', { cwd: repo(), env: { XWIKI_LLM_COMMIT_GATES: 'off' } }) !== '');
  assert.ok(!refused(mkdtempSync(join(tmpdir(), 'check-maven-install-')), 'mvn install'));
});
