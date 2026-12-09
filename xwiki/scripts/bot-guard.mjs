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
// command it cannot parse is refused only when its raw text names a GitHub write.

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

/** Whether `curl` arguments send a write to api.github.com. */
function curlWrites(args) {
  if (!args.some((arg) => /(^|\/\/)api\.github\.com(\/|$)/.test(arg) || /^https?:\/\/api\.github\.com/.test(arg))) return false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-X" || arg === "--request") {
      if (WRITE_METHOD.test(args[i + 1] ?? "")) return true;
    } else if (/^-X(.+)$/.test(arg) || /^--request=/.test(arg)) {
      if (WRITE_METHOD.test(arg.replace(/^(-X|--request=)/, ""))) return true;
    } else if (/^(-d|--data|--data-raw|--data-binary|--data-urlencode|--json|-F|--form)(=|$)/.test(arg) || /^-d./.test(arg)) {
      return true;
    }
  }
  return false;
}

/** The first GitHub write a command line holds, as a short description, or null. */
export function githubWrite(command) {
  if (typeof command !== "string" || !command.trim()) return null;
  const parsed = simpleCommands(command);
  if (!parsed) {
    // Unbalanced quoting: no parse, so judge the raw text, erring toward refusing a likely write.
    return /\bgh\s+(pr|issue)\s+(create|comment|edit|merge|review|close)\b/.test(command)
      || /\bgh\s+api\b[^\n]*(-X\s*|--method[ =])(POST|PUT|PATCH|DELETE)\b/i.test(command)
      ? "a GitHub write (the command could not be parsed)" : null;
  }
  for (const { tokens } of parsed.commands) {
    const words = tokens.map((token) => token.value);
    // Skip `env A=b`, `VAR=x`, `sudo`, `time`, `command` in front of the real command.
    let start = 0;
    while (start < words.length && (/^\w+=/.test(words[start]) || /^(env|sudo|time|command|exec|nohup)$/.test(words[start]))) start++;
    const [name, ...args] = words.slice(start);
    if (!name) continue;
    const base = name.split("/").pop();
    if (base === "gh") {
      // Global flags such as `-R owner/repo` may come before the group.
      const rest = [...args];
      while (rest.length && rest[0].startsWith("-")) rest.splice(0, /^(-R|--repo)$/.test(rest[0]) ? 2 : 1);
      const [group, verb, ...more] = rest;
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
    } else if (/^(bash|sh|zsh)$/.test(base)) {
      const index = args.indexOf("-c");
      if (index !== -1 && args[index + 1]) {
        const inner = githubWrite(args[index + 1]);
        if (inner) return inner;
      }
    }
  }
  return null;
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
  const write = githubWrite(payload?.tool_input?.command);
  if (!write) process.exit(0);
  process.stderr.write(message(write));
  process.exit(2);
}
