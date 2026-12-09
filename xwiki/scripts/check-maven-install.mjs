#!/usr/bin/env node
// Install check for feature-deploy-* branches, shared across hosts.
//
// Before a Bash command runs `mvn`/`xmvn` (or a wrapper) with the `install` or `deploy` phase, refuse it
// when the repo it builds is on a `feature-deploy-*` branch whose root pom still holds the standard
// `X.Y.Z-SNAPSHOT` version: the branch's artifacts would replace the standard snapshots in the shared
// ~/.m2, and every other build on the machine (other sessions, other worktrees of the repo) would pick
// them up. The rule and how to switch the version are in kb/processes/feature-deploy-branches.md.
// An install into its own local repository (`-Dmaven.repo.local=…`) leaves ~/.m2 alone and is let through.
//
// Escape hatch, for a finding that is wrong: XWIKI_LLM_INSTALL_CHECK=off in the environment.
//
// Why a hook: the rule is in the KB, and nothing brings it up when a session runs a build: a session
// working on such a branch installed its modules under master's version for days.
//
// Two consumers share checkMavenInstall(): Claude Code / Kimi Code run this file as a PreToolUse hook
// (CLI at the bottom: exit 2 refuses); opencode imports it from xwiki/opencode/plugins/xwiki-commit-gates.js.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { pomVersion } from "./check-diff.mjs";
import { exitAfterOutput, invokedDirectly } from "./cli-entry.mjs";
import { isScopedRemote, originRemote } from "./repo-scope.mjs";
import { parseLine, resolvePath } from "./shell-commands.mjs";

const HOME = "kb/processes/feature-deploy-branches.md#Building the branches locally";
const MAVEN = /^(?:.*\/)?(?:mvn|xmvn|mvnd|mvnw)(?:\.cmd)?$/;
const PUBLISHING = new Set(["install", "deploy"]);
const MAYBE_MAVEN = /mvn/;
const OWN_REPO = /^(?:-D)?maven\.repo\.local=./;

/**
 * The directories whose project a command line's Maven runs install or deploy into the shared local
 * repository: where each such run runs (parseLine()), then moved by its `-f`/`--file` (a pom or its
 * directory). A run whose directory cannot be known is left out. Empty when the line does not parse.
 */
export function installDirs(command, cwd) {
  // TEMPORARY, until the `cd -` fix after the shell-commands refactor: `cd -` is ignored.
  const parsed = typeof command === "string" && MAYBE_MAVEN.test(command) && parseLine(command, cwd, { legacyCd: "stay" });
  if (!parsed) return [];
  const dirs = new Set();
  for (const { tokens, dir } of parsed.commands) {
    const i = tokens.findIndex((t) => t.flag && MAVEN.test(t.value));
    if (i === -1) continue;
    const args = tokens.slice(i + 1).map((t) => t.value);
    if (!args.some((a) => PUBLISHING.has(a)) || args.some((a) => OWN_REPO.test(a))) continue;
    let here = dir;
    const f = args.findIndex((a) => a === "-f" || a === "--file");
    const file = f !== -1 ? args[f + 1] : (/^--file=(.+)$/.exec(args.find((a) => a.startsWith("--file=")) || "") || [])[1];
    // A file named through a shell variable (a loop over the poms) is taken to be in the same repo.
    if (file && !file.includes("$")) {
      here = resolvePath(dir, file);
      try {
        if (here && !statSync(here).isDirectory()) here = dirname(here);
      } catch {
        here = dirname(here);
      }
    }
    if (here) dirs.add(here);
  }
  return [...dirs];
}

const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * The refusal for one directory, or "": its repo is in scope, on a `feature-deploy-*` branch, and its
 * root pom's version is a snapshot not carrying the branch name.
 */
function checkDir(dir, env) {
  let root;
  let branch;
  try {
    root = git(dir, ["rev-parse", "--show-toplevel"]);
    branch = git(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  } catch {
    return "";
  }
  if (!/^feature-deploy-/.test(branch) || !isScopedRemote(originRemote(root), env)) return "";
  let version;
  try {
    version = pomVersion(readFileSync(join(root, "pom.xml"), "utf8"));
  } catch {
    return "";
  }
  if (!version || !version.endsWith("-SNAPSHOT") || version.includes(branch)) return "";
  return `XWiki feature-deploy check — this command installs the \`${branch}\` branch of ${root} under the`
    + ` standard version \`${version}\`: its artifacts would replace the standard snapshots in the shared`
    + ` ~/.m2, for every other build on this machine. Switch the repo to the branch version first, and reset`
    + ` it before committing (${HOME}), or install into a local repository of its own`
    + ` (\`-Dmaven.repo.local=<dir>\`).\n`;
}

/** The whole hook for one Bash command in `cwd`: the refusal text, or "". */
export function checkMavenInstall(command, { cwd = process.cwd(), env = process.env } = {}) {
  if (/^off$/i.test(env.XWIKI_LLM_INSTALL_CHECK || "")) return "";
  return installDirs(command, cwd).map((dir) => checkDir(dir, env)).filter(Boolean).join("\n");
}

// ---- CLI (Claude Code / Kimi Code PreToolUse hook) ----------------------------------------------
if (invokedDirectly(import.meta.url)) {
  let deny = "";
  try {
    const payload = JSON.parse(readFileSync(0, "utf8"));
    deny = checkMavenInstall(payload?.tool_input?.command, { cwd: payload?.cwd || process.cwd() });
  } catch {
    // A check that cannot run never blocks the build.
  }
  if (deny) {
    process.stderr.write(deny);
    await exitAfterOutput(2);
  }
  process.exitCode = 0;
}
