// Maven builds in a sandbox. The exit code and the reports are read outside it, not taken from a session's word.
import { mavenReader, watcher } from "./live.mjs";
import { execIn } from "./sbx.mjs";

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
export const isOf = (test, result) => result.class === test.class
  && (result.method === test.method || /^[({[]/.test(result.method.slice(test.method.length)))
  && result.method.startsWith(test.method);

/** How a test, or its result, is written in a message. */
export const named = ({ class: name, method }) => `${name}#${method}`;

/**
 * Reads what JaCoCo said when it does not stop the build, which is where tests are left out: `uncovered` are the
 * modules with too little coverage, each with what it said, without the `unmeasured` ones, which lack it without any
 * change.
 */
export function readCoverage(output) {
  // Only what comes before Maven's own output: a test can print anything.
  const unmeasured = /^(?:Unmeasured: .*\n)*/.exec(output)[0].split("\n").filter(Boolean)
    .map((line) => line.slice("Unmeasured: ".length));
  const uncovered = [...output.matchAll(/^\[WARNING\] Rule violated for bundle (.+?): (.*)$/gm)]
    .map(([, module, why]) => ({ module, why })).filter(({ module }) => !unmeasured.includes(module));
  return { unmeasured, uncovered };
}

const MARK = /^\[(?:ERROR|INFO|WARNING)\] ?/;

/** The JavaScript tests that failed, from the output of a build: each by its file and its name. */
export const failedScripts = (output) => [...new Set(output.split("\n").map((line) => line.replace(MARK, ""))
  .map((line) => /^\s*FAIL\s+(\S.*? > .*)$/.exec(line)?.[1] ?? /^\s+\[\w+\] › (.*?)[\s─]*$/.exec(line)?.[1])
  .filter(Boolean))];

/**
 * The tests that failed in the JavaScript packages whose reports a build says that it wrote, as it prints those of the
 * others: these packages show nothing else.
 */
async function scriptReports(name, output, runner) {
  const files = [...output.matchAll(/JUNIT report written to (\/\S+\.xml)$/gm)].map(([, file]) => file);
  if (files.length === 0) return "";
  const { stdout } = await execIn(name, 'cat -- "$@"', { args: files }, runner);
  return readReports(stdout.toString()).filter(({ state }) => state === "failed" || state === "error")
    .map(({ class: file, method, message }) => `\n FAIL  ${file} > ${method}\n${message}`).join("\n");
}

/** What went wrong in the JavaScript packages, from the output of a build; empty when nothing says so. */
export function scriptErrors(output) {
  const lines = output.split("\n").map((line) => line.replace(MARK, ""));
  const at = lines.findIndex((line) => /^\s*FAIL\s+\S.* > /.test(line));
  return [...lines.filter((line) => /: error TS\d+: |^\s+\d+:\d+\s+error\s/.test(line)),
    ...at < 0 ? failedScripts(output) : lines.slice(at, at + 40)].slice(0, 40).join("\n");
}

/**
 * Builds the JavaScript packages that the modules `first`, from packagesFor(), have for others. They are used from
 * their folders, so nothing is installed, and their own checks wait for a build of these modules.
 */
export async function buildPackages(name, folder, first, runner) {
  const { code, stdout } = await execIn(name, `
    . "$HOME/env.sh"
    export TZ=UTC
    cd "$1"
    exec mvn clean package -B -ntp -Plegacy -DskipTests -Dxwiki.enforcer.skip=true -pl "$2"`,
  { args: [folder, first.join(",")], timeout: 1_800_000, watch: watcher(mavenReader()) }, runner);
  return { code, output: stdout.toString() };
}

/**
 * Runs `mvn clean install` with `args` in the folder `folder` of the sandbox. Resolves to its exit code, its output
 * and the results in the `reports` of `surefire` or `failsafe`, those of `module` alone when it is given. The
 * functional tests look for the modules under test in the local Maven repository, hence `install`. A sandbox has the
 * time zone of this machine, unlike the containers that these tests start, which some of them do not expect.
 */
export async function maven(name, folder, args, reports, runner, module) {
  const { code, stdout } = await execIn(name, `
    . "$HOME/env.sh"
    export TZ=UTC
    cd "$1"
    shift
    if [ -s "$HOME/left-out" ]; then
      sed 's/^/Unmeasured: /' "$HOME/unmeasured" 2>/dev/null
      set -- "$@" -Djacoco.haltOnFailure=false
    fi
    exec mvn clean install -B -ntp "$@"`,
  { args: [folder, ...args], timeout: 1_800_000, watch: watcher(mavenReader()) }, runner);
  const found = await execIn(name, `
    cd "$1"
    find . -path "$3/target/$2-reports/TEST-*.xml" -exec cat {} +`,
  { args: [folder, reports, module && module !== "." ? `./${module}` : module ?? "*"] }, runner);
  if (found.code !== 0) throw new Error(`The test reports could not be read: ${found.stderr.trim()}`);
  const printed = stdout.toString();
  return { code, output: printed + await scriptReports(name, printed, runner),
    reports: readReports(found.stdout.toString()), ...readCoverage(printed) };
}
