#!/usr/bin/env node
// Routine guard: refuse a Bash command that would write to GitHub with the session's own access.
//
// In a routine sandbox, `gh`, `curl` and the GitHub MCP server go through a proxy that re-signs every
// api.github.com request with the routine owner's credentials, whatever token the command carries, so
// such a write goes out under a person's name. A routine writes through bot-github.mjs instead, whose
// Node fetch bypasses the proxy and sends the bot's token. A rule in a prompt can be skimmed; this
// cannot, and it stays silent until violated.
//
// Installed by the `bot-guard` module of routine-setup.sh as a PreToolUse hook on Bash, in the
// routine's user settings only: on a developer's machine `gh pr create` is the right tool, and the
// plugin's own hooks never load this.
//
// Reads stay allowed — `gh pr list`, `gh api <path>`, `gh api -X GET … -f q=…` — since their identity
// does not matter. Pushing a branch with git is not a GitHub API write and stays allowed. Not a shell:
// it reads the simple commands of the line, heredocs pulled out, as shell-commands.mjs parses them; a
// command it cannot parse is refused only when its raw text names a GitHub write. It also sees the
// tool calls of a GitHub MCP server, refusing any whose name is not a read.
//
// It stops a slip, not a determined program: a Node or Python script calling the API is not a Bash
// command it sees, and a guard that crashes or reads no input lets the command through (any exit but
// 2 does), so what it promises is that the commands a model plausibly types are refused.

import { readFileSync } from "node:fs";
import { invokedDirectly } from "./invoked-directly.mjs";
import { simpleCommands } from "./shell-commands.mjs";

// `gh <group> <verb>` pairs that write. `gh pr checkout`, `view`, `list`, `diff`, `status`, `checks`
// read.
const GH_WRITES = {
  pr: /^(create|comment|edit|close|reopen|merge|review|ready|lock|unlock)$/,
  issue: /^(create|comment|edit|close|reopen|delete|lock|unlock|pin|unpin|transfer|develop)$/,
  release: /^(create|edit|delete|upload|delete-asset)$/,
  label: /^(create|edit|delete|clone)$/,
  repo: /^(create|edit|delete|fork|rename|archive|unarchive|sync)$/,
  gist: /^(create|edit|delete)$/,
  secret: /^(set|delete)$/,
  variable: /^(set|delete)$/,
  workflow: /^(run|enable|disable)$/,
  run: /^(cancel|rerun|delete)$/,
};

const WRITE_METHOD = /^(POST|PUT|PATCH|DELETE)$/i;

/** Whether `gh api` arguments make a write: an explicit write method, or fields without `-X GET`. */
function ghApiWrites(args) {
  let method = null;
  let fields = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const inline = /^(?:-X|--method=?)(.+)$/.exec(arg);
    if (inline && arg !== "--method") method = inline[1].replace(/^=/, "");
    else if (arg === "-X" || arg === "--method") method = args[++i] ?? "";
    else if (/^(-f|-F|--field|--raw-field|--input)$/.test(arg) || /^(-[fF].|--(raw-)?field=|--input=)/.test(arg)) fields = true;
  }
  if (method !== null) return WRITE_METHOD.test(method);
  return fields;
}

// A GitHub API URL: the host spelled out, or a `/repos/<owner>/<name>/` path behind a variable.
const GITHUB_URL = /api\.github\.com|(^|[/"'$}])repos\/[^/\s]+\/[^/\s]+\//;

/** Whether `curl` arguments send a write to GitHub's API. */
function curlWrites(args) {
  if (!args.some((arg) => GITHUB_URL.test(arg))) return false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--request" || /^--request=/.test(arg)) {
      if (WRITE_METHOD.test(arg === "--request" ? args[i + 1] ?? "" : arg.slice(10))) return true;
    } else if (/^--(data|data-raw|data-binary|data-urlencode|json|form|upload-file)(=|$)/.test(arg)) {
      return true;
    } else if (/^-[A-Za-z]/.test(arg)) {
      // Short flags combine (`-sSX POST`, `-sXPOST`, `-sSd @f`): read the cluster letter by letter.
      const letters = arg.slice(1);
      for (let j = 0; j < letters.length; j++) {
        const letter = letters[j];
        if (letter === "X") {
          const method = j + 1 < letters.length ? letters.slice(j + 1) : args[i + 1] ?? "";
          if (WRITE_METHOD.test(method)) return true;
          break;
        }
        if (letter === "d" || letter === "F" || letter === "T") return true;
        if ("oHuAeEbcwKrmyYzC".includes(letter)) break; // takes a value: the rest is that value
      }
    }
  }
  return false;
}

/**
 * Every `gh`, `curl` or shell invocation in a command line, wherever it sits: after `timeout 60`,
 * `xargs -I{}`, `{`, `then` or `do`, inside `bash -lc '…'`. A word is taken for a command when it is
 * one of those names; `echo gh pr create` is therefore judged too, which errs toward refusing.
 *
 * @returns {{base: string, args: string[]}[] | null} null when the line cannot be parsed
 */
export function invocations(command) {
  const parsed = simpleCommands(command);
  if (!parsed) return null;
  const found = [];
  for (const { tokens } of parsed.commands) {
    const words = tokens.map((token) => token.value);
    for (let i = 0; i < words.length; i++) {
      const base = words[i].split("/").pop();
      if (base === "gh" || base === "curl" || base === "wget") {
        found.push({ base, args: words.slice(i + 1) });
        break;
      }
      if (/^(bash|sh|zsh|dash)$/.test(base)) {
        // `-c`, or a cluster holding it (`-lc`, `-ec`): the script is the next argument.
        const index = words.findIndex((word, k) => k > i && /^-[a-z]*c[a-z]*$/.test(word));
        if (index !== -1 && words[index + 1] !== undefined) {
          const inner = invocations(words[index + 1]);
          if (inner === null) found.push({ base: "unparsed", args: [words[index + 1]] });
          else found.push(...inner);
        }
        break;
      }
    }
  }
  return found;
}

/** The `gh` group and verb, past global flags such as `-R owner/repo`. */
function ghCommand(args) {
  const rest = [...args];
  while (rest.length && rest[0].startsWith("-")) rest.splice(0, /^(-R|--repo)$/.test(rest[0]) ? 2 : 1);
  const [group, verb, ...more] = rest;
  return { group, verb, more };
}

const UNPARSED_WRITE = (command) => /\bgh\s+(pr|issue)\s+(create|comment|edit|merge|review|close)\b/.test(command)
  || /\bgh\s+api\b[^\n]*(-X\s*|--method[ =])(POST|PUT|PATCH|DELETE)\b/i.test(command)
  || /\bcurl\b[^\n]*api\.github\.com[^\n]*(-X\s*(POST|PUT|PATCH|DELETE)|\s-d\b|--data)/i.test(command);

/** The first GitHub write a command line holds, as a short description, or null. */
export function githubWrite(command) {
  if (typeof command !== "string" || !command.trim()) return null;
  const found = invocations(command);
  // Unbalanced quoting: no parse, so judge the raw text, erring toward refusing a likely write.
  if (found === null) return UNPARSED_WRITE(command) ? "a GitHub write (the command could not be parsed)" : null;
  for (const { base, args } of found) {
    if (base === "unparsed") {
      if (UNPARSED_WRITE(args[0])) return "a GitHub write (the command could not be parsed)";
    } else if (base === "gh") {
      const { group, verb, more } = ghCommand(args);
      if (group === "api" && verb === "graphql") {
        // A GraphQL query sends fields too; only a mutation writes.
        if (more.some((arg) => /\bmutation\b/.test(arg))) return "gh api graphql mutation";
      } else if (group === "api") {
        if (ghApiWrites([verb, ...more].filter((a) => a !== undefined))) return `gh api write (${[verb, ...more].join(" ").slice(0, 80)})`;
      } else if (GH_WRITES[group]?.test(verb ?? "")) {
        return `gh ${group} ${verb}`;
      }
    } else if (base === "curl" && curlWrites(args)) {
      return "curl write to api.github.com";
    } else if (base === "wget" && args.some((arg) => GITHUB_URL.test(arg))
      && args.some((arg) => /^--(method|post-data|post-file|body-data|body-file)(=|$)/.test(arg))) {
      return "wget write to api.github.com";
    }
  }
  return null;
}

/**
 * Whether an MCP tool call writes to GitHub: a GitHub server's tool whose name is not a read. Matched
 * by name, since the server's name and tool set depend on how the routine attaches it.
 */
export function githubMcpWrite(toolName) {
  if (typeof toolName !== "string" || !/^mcp__.*github/i.test(toolName)) return null;
  const tool = toolName.split("__").pop();
  return /^(get|list|search|read|fetch|download|whoami)(_|$)/i.test(tool) ? null : `GitHub MCP ${tool}`;
}

export function message(write) {
  return `Blocked: ${write}. In a routine sandbox, gh, curl and the GitHub MCP server write to GitHub `
    + "under the routine owner's name, whatever token they carry: the proxy re-signs the request. "
    + "Write as the bot with node <xwiki plugin>/scripts/bot-github.mjs (pr, comment), or a tool built on it "
    + "(xwiki-ci-check's pull-request.mjs, scripts/post-pr-review.mjs). Reads (gh api <path>, gh pr list/view) "
    + "are allowed.\n";
}

if (invokedDirectly(import.meta.url)) {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0);
  }
  const write = payload?.tool_name?.startsWith("mcp__")
    ? githubMcpWrite(payload.tool_name) : githubWrite(payload?.tool_input?.command);
  if (!write) process.exit(0);
  process.stderr.write(message(write));
  process.exit(2);
}
