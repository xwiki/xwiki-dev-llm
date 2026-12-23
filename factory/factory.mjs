#!/usr/bin/env node
// The XWiki software factory's command line. See README.md.
import { parseArgs } from "node:util";
import { checkIsolation } from "./lib/isolation.mjs";
import { runIssue } from "./lib/issue-run.mjs";
import { createSandbox, removeSandbox } from "./lib/sandbox.mjs";
import { terminal } from "./lib/terminal.mjs";

const USAGE = `Usage: node factory/factory.mjs run <KEY> [--restart]
       node factory/factory.mjs check [--template <name>]

  run     Start the run on a JIRA issue, or go on with it. Today it only does the Triage, and writes nothing
          outside this machine. --restart sets the previous run on the issue aside.
          Exit code: 0 decided, 2 it could not run, 3 it stopped or waits for you.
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
    options: { template: { type: "string" }, restart: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log(USAGE);
  } else if (positionals.length === 1 && positionals[0] === "check") {
    process.exitCode = await check(values);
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
