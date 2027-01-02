// Maven builds in a sandbox. The exit code and the reports are read outside it, not taken from a session's word.
import { mavenReader, watcher } from "./live.mjs";
import { execIn } from "./sbx.mjs";
import { isScriptTest } from "./paths.mjs";
import { filedFailures, reportFiles, titleMatches } from "./scripts.mjs";

/** How long a build may take. It is stopped in the sandbox, where it would otherwise go on without anyone. */
const BUILD_MINUTES = 30;
/** What `timeout` returns when it stopped the command, and when it had to kill it. */
const CUT = [124, 137];
/** What a command printed, with its end marked as errors when it was stopped after `minutes`. */
export function cutOutput(code, printed, minutes) {
  if (!CUT.includes(code)) return printed;
  const end = printed.trimEnd().split("\n").slice(-30).map((line) => `[ERROR] ${line}`).join("\n");
  // One that used up the memory is killed the same way.
  const why = code === CUT[0] ? `It did not end within ${minutes} minutes, so it was stopped`
    : `It was killed: it did not end within ${minutes} minutes, or took all the memory`;
  return `${printed}\n[ERROR] ${why}. A test may wait for something that never comes. Its last lines:\n${end}\n`;
}

/** A module's folder, which cannot be read as an option or as several modules. */
export const MODULE = /^(?!-)[\w.-]+(\/[\w.-]+)*$/;

const ENTITIES = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const unescape = (value) => value.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) => {
  if (name) return ENTITIES[name] ?? all;
  const code = decimal ? Number(decimal) : parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
const attribute = (tag, name) => unescape(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");

/**
 * Reads the XML reports of Surefire or Failsafe. `state` is `passed`, `failed` (an assertion that does not hold),
 * `error` (anything else that was thrown) or `skipped`.
 */
export function readReports(xml) {
  // What a test printed can look like a report.
  const clean = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const cases = clean.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g);
  return [...cases].map(([, tag, body]) => {
    const found = /<(failure|error|skipped)\b((?:[^>"]|"[^"]*")*)>/.exec(body ?? "");
    return {
      class: attribute(tag, "classname"),
      method: attribute(tag, "name"),
      state: { failure: "failed", error: "error", skipped: "skipped" }[found?.[1]] ?? "passed",
      type: attribute(found?.[2] ?? "", "type"),
      message: attribute(found?.[2] ?? "", "message"),
    };
  });
}

/** Is `result` of the test method `test`, or of one of its parameter sets? */
export const isOf = (test, result) => result.class === test.class && (isScriptTest(test.class)
  ? titleMatches(test.method, result.method)
  : (result.method === test.method || /^[({[]/.test(result.method.slice(test.method.length)))
  && result.method.startsWith(test.method));

/** How a test, or its result, is written in a message. */
export const named = ({ class: name, method }) => `${name}#${method}`;

/**
 * Reads what JaCoCo said: `uncovered` are the modules with too little coverage, each with what it said, without the
 * `unmeasured` ones, which lack it without any change. It does not stop a build where tests are left out, or where
 * there are such modules.
 */
export function readCoverage(output) {
  // Only what comes before Maven's own output: a test can print anything.
  const unmeasured = /^(?:Unmeasured: .*\n)*/.exec(output)[0].split("\n").filter(Boolean)
    .map((line) => line.slice("Unmeasured: ".length));
  const uncovered = [...output.matchAll(/^\[WARNING\] Rule violated for bundle (.+?): (.*)$/gm)]
    .map(([, module, why]) => ({ module, why })).filter(({ module }) => !unmeasured.includes(module));
  return { unmeasured, uncovered };
}

/** The reports of JavaScript tests that a command says it wrote in what it `printed`, as `[file, tests]`. */
export async function readScriptReports(name, printed, runner) {
  const results = [];
  for (const file of reportFiles(printed)) {
    const { stdout } = await execIn(name, 'cat -- "$1"', { args: [file] }, runner);
    results.push([file, readReports(stdout.toString())]);
  }
  return results;
}

/**
 * Builds the JavaScript packages of what `target`, from only(), names. They are used from their folders, so nothing is
 * installed, and their own checks wait for a build of the modules that need them.
 */
export async function buildPackages(name, folder, target, runner) {
  const { code, stdout } = await execIn(name, `
    . "$HOME/env.sh"
    export TZ=UTC
    cd "$1"
    shift
    exec mvn clean package -B -ntp -Plegacy -DskipTests -Dxwiki.enforcer.skip=true "$@"`,
  { args: [folder, ...target], timeout: 1_800_000, watch: watcher(mavenReader()) }, runner);
  return { code, output: stdout.toString() };
}

/** Whether a server cut a build off for a moment. A site that is refused is not that: it stays refused. */
export const wasCutOff = (output) => output.split("\n").some((line) => line.startsWith("[ERROR]")
  && line.includes("Could not transfer ") && /status code: 5\d\d|timed out|connection reset|premature end/i.test(line));

/**
 * Maven does not know a module that only the profile `integration-tests` has, such as the tools of XWiki for functional
 * tests. Their own unit tests need that profile too, without the functional tests that it runs.
 */
const WITH_TEST_TOOLS = `
    modules=""
    for arg in "$@"; do [ "$before" = -pl ] && modules=$arg; before=$arg; done
    case "$*" in *integration-tests*) modules="" ;; esac
    for module in $(echo "$modules" | tr , " "); do
      if awk -v module="<module>\${module##*/}</module>" '
        /<profiles>/ { inside = 1 }
        inside && /<id>/ { id = $0 }
        index($0, module) { found = inside ? id : "always"; exit }
        END { exit found !~ />integration-tests</ }' "$(dirname "$module")/pom.xml" 2>/dev/null; then
        set -- "$@" -Pintegration-tests -DskipITs
        break
      fi
    done`;

/**
 * Runs `mvn clean install` with `args` in the folder `folder` of the sandbox. Resolves to its exit code, its output
 * and the results of its tests, from the `reports` of `surefire` or `failsafe`. The functional tests look for the
 * modules under test in the local Maven repository, hence `install`. A sandbox has the time zone of this machine,
 * unlike the containers that these tests start, which some of them do not expect. A build that a server cut off runs
 * once more.
 */
export async function maven(name, folder, args, reports, runner) {
  const build = () => execIn(name, `
    . "$HOME/env.sh"
    export TZ=UTC
    cd "$1"
    # Those of an earlier build are still in the modules that this one leaves alone.
    find . -path "*/target/$2-reports/TEST-*.xml" -delete
    shift 2
${WITH_TEST_TOOLS}
    if [ -s "$HOME/left-out" ] || [ -s "$HOME/unmeasured" ]; then
      sed 's/^/Unmeasured: /' "$HOME/unmeasured" 2>/dev/null
      set -- "$@" -Djacoco.haltOnFailure=false
    fi
    exec timeout -k 30 ${BUILD_MINUTES}m mvn clean install -B -ntp "$@"`,
  { args: [folder, reports, ...args], timeout: (BUILD_MINUTES + 2) * 60_000, watch: watcher(mavenReader()) }, runner);
  let { code, stdout } = await build();
  if (code !== 0 && wasCutOff(stdout.toString())) ({ code, stdout } = await build());
  const found = await execIn(name, `
    cd "$1"
    find . -path "*/target/$2-reports/TEST-*.xml" -exec cat {} +`, { args: [folder, reports] }, runner);
  if (found.code !== 0) throw new Error(`The test reports could not be read: ${found.stderr.trim()}`);
  const printed = cutOutput(code, stdout.toString(), BUILD_MINUTES);
  return { code, output: printed + filedFailures(await readScriptReports(name, printed, runner)),
    reports: readReports(found.stdout.toString()), ...readCoverage(printed) };
}
