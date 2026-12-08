// What xwiki-it-repeat.mjs reads in a Docker functional test log, on lines copied from real runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSetupFailure, reusedWar, testStarted, warConfigurations } from '../../xwiki/scripts/it-repeat-log.mjs';

const STARTED = '10:42:11.398 [main] INFO  o.x.t.d.i.j.XWikiDockerExtension - (*) Starting test [editWithConflict]';
const KEPT_RUNNING = '10:42:36.694 [main] INFO  o.x.t.d.i.j.XWikiDockerExtension - XWiki is kept running for '
  + 'manual inspection ([xwiki.test.ui.keepRunning]=[true]).';
const WAR_DIRECTORY = '/src/xwiki-platform-flamingo-skin-test-docker/./target/'
  + 'hsqldb-default-default-jetty_standalone-default-firefox/jetty/webapps/xwiki';
const REUSED = `10:26:05.995 [main] INFO  o.x.t.d.internal.junit5.WARBuilder - XWiki WAR is already built in `
  + `[${WAR_DIRECTORY}], rebuilding only the minimum!`;

test('a parked wiki whose test started was provisioned', () => {
  assert.equal(testStarted([STARTED, KEPT_RUNNING].join('\n')), true);
});

test('a wiki parked after a failed beforeAll was not', () => {
  assert.equal(testStarted([REUSED, KEPT_RUNNING].join('\n')), false);
});

test('the reused WAR directory is extracted', () => {
  assert.equal(reusedWar([REUSED, STARTED].join('\n')), WAR_DIRECTORY);
});

test('a freshly built WAR is not reported as reused', () => {
  assert.equal(reusedWar([STARTED, KEPT_RUNNING].join('\n')), null);
});

// The <error message> of the only testcase of a real run whose extension provisioning failed.
const FRAMEWORK_SETUP_ERROR = 'Error setting up the XWiki testing environment';

test('a class-level failure of the wiki setup counts as a setup failure', () => {
  assert.equal(isSetupFailure('initializationError', FRAMEWORK_SETUP_ERROR), true);
});

test("a class-level failure of the test's own beforeAll does not", () => {
  assert.equal(isSetupFailure('initializationError', 'Failed to create page [Sandbox.WebHome]'), false);
  assert.equal(isSetupFailure('initializationError'), false);
});

test('a test method failure is never a setup failure', () => {
  assert.equal(isSetupFailure('editWithConflict', FRAMEWORK_SETUP_ERROR), false);
  assert.equal(isSetupFailure('executionError', FRAMEWORK_SETUP_ERROR), false);
});

test('the configurations holding a WAR are found in both layouts, and nothing else under target/', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'it-repeat-target-'));
  try {
    const standalone = path.join(target, 'hsqldb-default-default-jetty_standalone-default-chrome');
    const containerised = path.join(target, 'mysql-default-default-tomcat-default-firefox');
    fs.mkdirSync(path.join(standalone, 'jetty/webapps/xwiki/WEB-INF/lib'), { recursive: true });
    fs.mkdirSync(path.join(containerised, 'xwiki/WEB-INF'), { recursive: true });
    for (const kept of ['it-repeat/before-20260920-124440', 'failsafe-reports', 'classes']) {
      fs.mkdirSync(path.join(target, kept), { recursive: true });
    }
    assert.deepEqual(warConfigurations(target).sort(), [standalone, containerised].sort());
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});

test('a module never built has no WAR to delete', () => {
  assert.deepEqual(warConfigurations(path.join(os.tmpdir(), 'it-repeat-no-such-target')), []);
});
