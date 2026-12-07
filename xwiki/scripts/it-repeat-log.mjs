// What a Docker functional test run says about the run itself rather than about the test: whether the
// test started at all, and whether the WAR was an earlier run's. Used by xwiki-it-repeat.mjs, and kept
// apart so the framework output it relies on is pinned by tests.

/** XWikiDockerExtension logs this when a test method starts, which it only does once beforeAll succeeded. */
const TEST_STARTED_MARKER = '(*) Starting test [';

/**
 * Whether a test method started. With `xwiki.test.ui.keepRunning` the framework parks the wiki even when
 * beforeAll failed (a failed extension provisioning, say), so a parked wiki alone proves nothing.
 */
export function testStarted(log) {
  return log.includes(TEST_STARTED_MARKER);
}

/**
 * The directory of the WAR whose core JARs the framework reused instead of resolving them, or null.
 * They are whatever an earlier run left in `target/<configuration>/`, possibly from another branch or
 * week; only the module's own dependencies are installed fresh, as extensions.
 */
export function reusedWar(log) {
  const match = log.match(/XWiki WAR is already built in \[([^\]\n]+)\]/);
  return match ? match[1] : null;
}

/**
 * Whether a Failsafe testcase is JUnit's stand-in for a class that failed before any test method ran
 * (beforeAll, here the wiki's setup) rather than an execution of the test.
 */
export function isSetupFailure(testcaseName) {
  return testcaseName === 'initializationError';
}
