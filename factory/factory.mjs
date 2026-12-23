#!/usr/bin/env node
// The XWiki software factory's command line. See README.md.
import { parseArgs } from "node:util";
import { checkIsolation } from "./lib/isolation.mjs";
import { checkout, readConfig, runIssue } from "./lib/issue-run.mjs";
import { factoryRoot, withLock } from "./lib/record.mjs";
import { createSandbox, removeSandbox } from "./lib/sandbox.mjs";
import { buildTemplate, hasTemplate, templateName } from "./lib/template.mjs";
import { terminal } from "./lib/terminal.mjs";

const USAGE = `Usage: node factory/factory.mjs run <KEY> [--restart]
       node factory/factory.mjs template [--force]
       node factory/factory.mjs check [--template <name>]

  run     Start the run on a JIRA issue, or go on with it. Today it does the Triage, then writes a test that
          shows the bug. It writes nothing outside this machine. --restart sets the previous run aside.
          Exit code: 0 finished, 2 it could not run, 3 it stopped or waits for you.
  template  Build and save what every sandbox starts from, unless it is there already. --force builds it again.
  check   Create a sandbox, check that a stage could reach nothing it must not, and remove it.
          Exit code: 0 isolated, 1 not isolated, 2 the check could not run.`;

async function check({ template }) {
  const name = `factory-check-${process.pid}`;
  await createSandbox(name, { template });
  let result;
  try {
    result = await checkIsolation(name);
  } finally {
    await removeSandbox(name);
  }
  for (const { route, state, detail, accepted } of result.findings) {
    console.log(`${state.padEnd(8)}${route} (${detail}${accepted ? ", accepted" : ""})`);
  }
  console.log(result.control
    ? "The probe sees a server opened on purpose, so \"closed\" can be trusted."
    : "The probe did NOT see a server opened on purpose: \"closed\" proves nothing.");
  console.log(result.ok ? "Isolated." : "NOT isolated: do not run a stage.");
  return result.ok ? 0 : 1;
}

async function template({ force }) {
  const config = await readConfig();
  const name = await templateName(config);
  if (!force && await hasTemplate(name)) {
    console.log(`${name} is already there.`);
    return 0;
  }
  const root = factoryRoot();
  await withLock(() => buildTemplate(config, { root, say: console.log, checkout }), root);
  console.log(`Saved ${name}.`);
  return 0;
}

async function start(key, { restart }) {
  const term = terminal();
  try {
    return await runIssue(key, term, { restart });
  } finally {
    term.close();
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { template: { type: "string" }, restart: { type: "boolean" }, force: { type: "boolean" },
      help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log(USAGE);
  } else if (positionals.length === 1 && positionals[0] === "check") {
    process.exitCode = await check(values);
  } else if (positionals.length === 1 && positionals[0] === "template") {
    process.exitCode = await template(values);
  } else if (positionals.length === 2 && positionals[0] === "run") {
    process.exitCode = await start(positionals[1], values);
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
