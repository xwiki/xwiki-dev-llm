// What xwiki-it-repeat.mjs reads in a Docker functional test log, on lines copied from real runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSetupFailure, reusedWar, testStarted } from '../../xwiki/scripts/it-repeat-log.mjs';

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

test('only the class-level stand-in counts as a setup failure', () => {
  assert.equal(isSetupFailure('initializationError'), true);
  assert.equal(isSetupFailure('editWithConflict'), false);
  assert.equal(isSetupFailure('executionError'), false);
});
