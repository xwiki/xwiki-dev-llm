// The JavaScript tests that prove something. A build only names those that fail: each file runs again alone, once its
// module is built, to know what passes too. Such a test has its file as its class, and its titles as its method.
import { buildPackages, cutOutput, isOf, named, readScriptReports } from "./maven.mjs";
import { only } from "./modules.mjs";
import { isScriptTest } from "./paths.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn } from "./sbx.mjs";

export const inScript = ({ class: name }) => isScriptTest(name);

/** How long the tests of a file may take. */
const FILE_MINUTES = 10;

/** What Vitest calls an assertion that does not hold; anything else that a test throws is an error. */
const ASSERTION = /Assertion|JestExtend|TestingLibrary/;

/**
 * Builds what the files of the `tests` need, without running any test: their `modules`, after the `packages` that
 * these are made from, or after all that they use in a repository where modules are not built `alone`.
 */
export const buildScripts = (name, { modules, packages, alone }, runner) =>
  buildPackages(name, CHECKOUT, only([...new Set([...packages, ...modules])], alone), runner);

/**
 * Runs each file of the `tests` with the Vitest of its package, in a module that is built. Resolves to the results as
 * those of a build. Their `code` is 0 once there are any, as Vitest fails with a test.
 */
export async function runScriptTests(name, tests, runner) {
  const reports = [];
  let output = "";
  let code = 0;
  for (const file of new Set(tests.map((test) => test.class))) {
    const { code: ended, stdout } = await execIn(name, `
      . "$HOME/env.sh"
      # The nearest folder above the test that has "$1": the Node.js of its module, then its package.
      above() ( cd "$(dirname "$file")" && until [ -e "$1" ] || [ "$PWD" = / ]; do cd ..; done; pwd )
      file="$1/$2"
      export TZ=UTC NO_COLOR=1 PATH="$(above target/node/node)/target/node:$PATH"
      cd "$(above package.json)" || exit
      timeout -k 30 ${FILE_MINUTES}m node_modules/.bin/vitest run "\${file#"$PWD"/}" \\
        --reporter=default --reporter=junit --outputFile.junit="$HOME/script-tests.xml" 2>&1`,
    { args: [CHECKOUT, file], timeout: (FILE_MINUTES + 2) * 60_000 }, runner);
    const printed = cutOutput(ended, stdout.toString(), FILE_MINUTES);
    const results = (await readScriptReports(name, printed, runner)).flatMap(([, found]) => found)
      // Vitest takes any file whose path has these words, and names each from the folder of its package.
      .filter((result) => `/${file}`.endsWith(`/${result.class}`))
      .map((result) => ({ ...result, class: file,
        state: result.state === "failed" && !ASSERTION.test(result.type) ? "error" : result.state }));
    if (results.length === 0) code = 1;
    reports.push(...results);
    output += `\n===== vitest ${file} =====\n\n${printed}`;
  }
  return { code, reports, output };
}

/** What is wrong with `tests` that must pass, in what runScriptTests() resolves to; undefined when nothing is. */
export function problemWithScripts(tests, { reports, output }) {
  for (const test of tests) {
    const results = reports.filter((result) => isOf(test, result));
    const wrong = results.find(({ state }) => state !== "passed");
    if (wrong) return `${named(test)} ${wrong.state === "skipped" ? "is skipped" : `fails: ${wrong.message}`}`;
    if (results.length === 0) return `${named(test)} did not run.\n${tailOf(output)}`;
  }
  return undefined;
}

export const tailOf = (output) => output.trimEnd().split("\n").slice(-30).join("\n");
