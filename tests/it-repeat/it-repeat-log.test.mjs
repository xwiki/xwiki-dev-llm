// What xwiki-it-repeat.mjs reads in a Docker functional test log, on lines copied from real runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isSetupFailure, provisioningWatcher, reusedWar, testStarted, warAge, warConfigurations
} from '../../xwiki/scripts/it-repeat-log.mjs';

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

function watch(log, size) {
  const watcher = provisioningWatcher();
  for (let index = 0; index < log.length; index += size) watcher.feed(log.slice(index, index + size));
  return { parked: watcher.parked, started: watcher.started };
}

test('the provisioning markers are seen whatever the chunks cut them into', () => {
  for (const size of [1, 7, 13, 4096]) {
    assert.deepEqual(watch([STARTED, KEPT_RUNNING, ''].join('\n'), size), { parked: true, started: true });
    assert.deepEqual(watch([REUSED, KEPT_RUNNING, ''].join('\n'), size), { parked: true, started: false });
  }
});

test('what the parked wiki logs afterwards is not read', () => {
  const watcher = provisioningWatcher();
  watcher.feed(`${REUSED}\n${KEPT_RUNNING}\n`);
  watcher.feed(`${STARTED}\n`);
  assert.equal(watcher.started, false);
});

test('a configuration holding the report or the baseline is kept', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'it-repeat-target-'));
  try {
    const configuration = path.join(target, 'hsqldb-default-default-jetty_standalone-default-chrome');
    fs.mkdirSync(path.join(configuration, 'jetty/webapps/xwiki/WEB-INF'), { recursive: true });
    assert.deepEqual(warConfigurations(target, [path.join(configuration, 'reports')]), []);
    assert.deepEqual(warConfigurations(target, [null, path.join(target, 'it-repeat/before/report.json')]),
      [configuration]);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});

test("a WAR's age is counted in local calendar days", () => {
  const now = new Date(2026, 11, 8, 9, 0);
  assert.equal(warAge(new Date(2026, 11, 8, 1, 0).toISOString(), now), 'built today (2026-12-08)');
  assert.equal(warAge(new Date(2026, 11, 7, 23, 0).toISOString(), now), 'built yesterday (2026-12-07)');
  assert.equal(warAge(new Date(2026, 8, 3, 8, 49).toISOString(), now), 'built 96 days ago (2026-09-03)');
  assert.equal(warAge(new Date(2026, 11, 9, 1, 0).toISOString(), now), 'built today (2026-12-09)');
});
