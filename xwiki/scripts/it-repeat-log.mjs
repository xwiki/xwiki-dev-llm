// What a Docker functional test run says about the run itself rather than about the test: whether the
// test started at all, and whether the WAR was an earlier run's. Used by xwiki-it-repeat.mjs, and kept
// apart so the framework output and layout it relies on are pinned by tests.
import fs from 'node:fs';
import path from 'node:path';

/** XWikiDockerExtension logs this when a test method starts, which it only does once beforeAll succeeded. */
const TEST_STARTED_MARKER = '(*) Starting test [';

/**
 * Whether a test method started. With `xwiki.test.ui.keepRunning` the framework parks the wiki even when
 * beforeAll failed (a failed extension provisioning, say), so a parked wiki alone proves nothing.
 */
export function testStarted(log) {
  return log.includes(TEST_STARTED_MARKER);
}

/** XWikiDockerExtension logs this once the wiki is up and parked, which is the repeats' green light. */
const KEEP_RUNNING_MARKER = 'XWiki is kept running';

/**
 * Watches the provisioning run's output, chunk by chunk, for the wiki being parked and the test having
 * started. It keeps only the end of the previous chunk, so that a marker split across two chunks is still
 * seen, and reads nothing once the wiki is parked: the parked JVM goes on logging for the whole session.
 */
export function provisioningWatcher() {
  const watcher = { parked: false, started: false };
  let tail = '';
  watcher.feed = text => {
    if (watcher.parked) return;
    const window = tail + text;
    watcher.started ||= testStarted(window);
    watcher.parked = window.includes(KEEP_RUNNING_MARKER);
    tail = window.slice(-200);
  };
  return watcher;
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
 * The configuration directories under a module's `target/` that hold a WAR the framework would reuse:
 * `<configuration>/jetty/webapps/xwiki/` for jetty_standalone, `<configuration>/xwiki/` for a
 * containerised engine. The configuration's name also depends on the test's `@UITest` attributes, so
 * it is found by its WAR rather than rebuilt from the options. A directory holding one of `keep` (the
 * session's report, a baseline) is left out.
 */
export function warConfigurations(targetDirectory, keep = []) {
  if (!fs.existsSync(targetDirectory)) return [];
  const inside = (file, directory) => path.resolve(file).startsWith(path.resolve(directory) + path.sep);
  return fs.readdirSync(targetDirectory, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(targetDirectory, entry.name))
    .filter(directory => ['jetty/webapps/xwiki', 'xwiki']
      .some(war => fs.existsSync(path.join(directory, war, 'WEB-INF'))))
    .filter(directory => !keep.some(file => file && inside(file, directory)));
}

/** How long ago, in calendar days of local time, a WAR was built, as the warning words it. */
export function warAge(builtAt, now = new Date()) {
  const built = new Date(builtAt);
  const day = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.max(0, Math.round((day(now) - day(built)) / 86400000));
  const date = `${built.getFullYear()}-${String(built.getMonth() + 1).padStart(2, '0')}-`
    + String(built.getDate()).padStart(2, '0');
  return `built ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`} (${date})`;
}

/**
 * Lines that prove the run never reached the test. Straight from the symptom table in
 * `kb/testing/running-docker-its.md`: each one is about the machine, not about the code.
 */
export const SETUP_FAILURE_MARKERS = [
  'Error setting up the XWiki testing environment',
  'Failed to start XWiki in',
  'Failed to install Extension',
  'Could not start container',
  'dnsNotFound'
];

/**
 * Whether a Failsafe testcase is JUnit's stand-in for a class whose wiki setup failed before any test
 * method ran, rather than an execution of the test. Only a known setup failure qualifies: a failure in the
 * test class's own beforeAll (its fixture pages, say) is a fact about the test and stays a failure.
 */
export function isSetupFailure(testcaseName, message = '') {
  return testcaseName === 'initializationError' && SETUP_FAILURE_MARKERS.some(marker => message.includes(marker));
}
