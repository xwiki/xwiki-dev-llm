#!/usr/bin/env node
// The XWiki software factory's command line. See README.md.
import { spawn } from "node:child_process";
import { constants } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { openBoard } from "./lib/board.mjs";
import { checkIsolation } from "./lib/isolation.mjs";
import { runIssue } from "./lib/issue-run.mjs";
import { readConfig, readyTemplate } from "./lib/run/world.mjs";
import { checkReady, describeReady } from "./lib/ready.mjs";
import { checkKey, factoryRoot } from "./lib/record.mjs";
import { RESTART, bringUpToDate } from "./lib/restart.mjs";
import { createSandbox, removeSandbox } from "./lib/sandbox.mjs";
import { checkSetup, describeSetup } from "./lib/setup.mjs";
import { loadTrackers } from "./lib/trackers.mjs";
import { openPage } from "./lib/page.mjs";

const USAGE = `Usage: node factory/factory.mjs
       node factory/factory.mjs run <KEY> [--restart]
       node factory/factory.mjs setup
       node factory/factory.mjs ready <owner/repository>
       node factory/factory.mjs template [<owner/repository>…] [--force]
       node factory/factory.mjs check [--template <name>]

  Without a command, open the board in your browser: every issue the factory works on, and where to start others. It
  picks up each run where it was, and asks before any work that costs something. Ctrl+C stops it.

  run     Start the run on an issue, or go on with it, from the Triage to its merged pull request, which it opens
          and merges only as you agreed. It is shown live in your browser, which also asks the questions.
          --restart sets the previous run aside.
          Exit code: 0 finished, 2 it could not run, 3 it stopped or waits for you.
  setup   Say what the factory needs on this machine, and how to get what is missing. It changes nothing.
          Exit code: 0 the factory can start, 1 something is missing.
  ready   Say whether the factory can take the issues of a repository, and how well it can work on them.
          Exit code: 0 it can, 1 it cannot.
  template  Build and save what every sandbox starts from, unless it is there already. With repositories, do it for
          each of them: otherwise the first issue of a repository does it. --force builds them again.
  check   Create a sandbox, check that a stage could reach nothing it must not, and remove it.
          Exit code: 0 isolated, 1 not isolated, 2 the check could not run.`;

const AGAIN = "XWIKI_FACTORY_AGAIN";

/**
 * Opens the board in a process of its own, and again each time it asks for it: a restart needs the new code, which a
 * process that runs cannot take. Resolves to the exit code.
 */
async function keepBoard() {
  // Ctrl+C reaches both: the board stops, then this.
  let isStopped = false;
  process.on("SIGINT", () => {
    isStopped = true;
  });
  for (let isAgain = false; ; isAgain = true) {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "board"],
      { stdio: "inherit", env: { ...process.env, [AGAIN]: isAgain ? "yes" : "no" } });
    const forward = () => child.kill("SIGTERM");
    process.on("SIGTERM", forward);
    const code = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (status, signal) => resolve(status ?? 128 + constants.signals[signal]));
    });
    process.off("SIGTERM", forward);
    if (code !== RESTART) return code;
    await bringUpToDate().catch((error) => console.error(`The factory restarts as it was: ${error.message}`));
    if (isStopped) return 128 + constants.signals.SIGINT;
  }
}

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

async function template(repositories, { force }) {
  // One that breaks only concerns its own repository.
  let broken = 0;
  for (const one of repositories.length > 0 ? repositories : [undefined]) {
    try {
      console.log(`Ready: ${await readyTemplate(one, { say: console.log, force })}`);
    } catch (error) {
      console.error(error.message);
      broken += 1;
    }
  }
  return broken > 0 ? 2 : 0;
}

async function start(key, { restart }) {
  const term = await openPage(checkKey(key));
  let end = "";
  try {
    const code = await runIssue(key, term, { restart });
    end = code === 0 ? "This run is finished." : "The factory stopped here. Run the same command to go on.";
    return code;
  } catch (error) {
    end = `The factory stopped: ${error.message}`;
    throw error;
  } finally {
    await term.close(end);
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { template: { type: "string" }, restart: { type: "boolean" },
      force: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log(USAGE);
  } else if (positionals.length === 0) {
    process.exitCode = await keepBoard();
  } else if (positionals.length === 1 && positionals[0] === "board") {
    // Only keepBoard() starts it again.
    await openBoard({ ...process.env[AGAIN] && { restart: () => process.exit(RESTART) },
      // The page that is open finds it again.
      ...process.env[AGAIN] === "yes" && { show: async () => {} } });
  } else if (positionals.length === 1 && positionals[0] === "setup") {
    const needs = await checkSetup();
    console.log(describeSetup(needs).join("\n"));
    process.exitCode = needs.every(({ ok, optional }) => ok || optional) ? 0 : 1;
  } else if (positionals.length === 2 && positionals[0] === "ready") {
    await loadTrackers(factoryRoot());
    const ready = await checkReady(positionals[1], (await readConfig()).intake);
    console.log(describeReady(ready).join("\n"));
    process.exitCode = ready.ready ? 0 : 1;
  } else if (positionals.length === 1 && positionals[0] === "check") {
    process.exitCode = await check(values);
  } else if (positionals[0] === "template") {
    process.exitCode = await template(positionals.slice(1), values);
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
