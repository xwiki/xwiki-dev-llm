#!/usr/bin/env node
// Comment attribution guard for the xwiki plugin, shared across hosts.
//
// A comment the agent posts goes out under the developer's name, so it must say it was co-written
// (kb/servers/index.md#Posts an LLM co-wrote — the rule and its wording live there, not here). Before
// such a post runs, refuse it when its text names neither `co-written with` nor `Claude Code`, so
// the agent adds the line and posts again. Recognized posts, each only where the rule applies — a
// repo of an org in scope (repo-scope.mjs), jira.xwiki.org, forum.xwiki.org:
//   - `gh pr comment`, `gh issue comment`, `gh pr review` with a body, to the `-R` repo or else the
//     repo the command runs in;
//   - `gh api` writing a body to a `repos/<owner>/<repo>/…/comments`, `…/replies` or `…/reviews`
//     endpoint (`-f`/`-F` `body=…`, `body=@file`, or an `--input` file's `body` fields);
//   - `curl` sending data to a JIRA comment (`…/rest/api/2/issue/<key>/comment`) or a forum post
//     (`…/posts`) URL — a JSON payload's `body`/`raw` fields, else all of it; not with `-G`;
//   - the discourse MCP's `discourse_create_post`, `_create_topic`, `_update_post` and
//     `_create_private_message` (their `raw`): that server is forum.xwiki.org.
// Each is also found inside `bash -c "…"` (and sh, zsh…), as in the commit/PR text guard. GraphQL
// mutations are not: agents post through REST. Commits and PRs are attributed their own way
// (xwiki-pull-request), and a tool that posts with its own footer (xwiki-ci-check) runs as a script
// this hook never sees.
//
// Why a hook and not only the KB rule: the rule sits in a KB section an agent reads only when it
// searches for it, which it does not do before a one-line reply. A posted comment can be edited, but
// by then it has notified its readers. Silent until violated.
//
// Text it cannot read (a file the same command line writes with printf, a variable) counts as
// nothing to check: an unreadable body is let through, never refused. The command is parsed with the
// commit/PR text guard's reader (check-commit-text.mjs), so the same shapes are understood.
//
// Two consumers share checkCommentAttribution(): the Claude Code / Kimi Code PreToolUse hook (CLI
// section at the bottom; exit 2 refuses the call) and the opencode commit-text plugin.

import { readFileSync } from "node:fs";

import {
  commandReader, MAX_WRAPPER_DEPTH, messageOptions, READER_QUIRKS, wrappedScripts,
} from "./check-commit-text.mjs";
import { exitAfterOutput, invokedDirectly } from "./cli-entry.mjs";
import { isScopedRemote, isScopedRepo } from "./repo-scope.mjs";
import { parseLine, subcommand } from "./shell-commands.mjs";

const ATTRIBUTED = /co-written with|Claude Code/i;
const GH_API_COMMENT = /\/(?:comments|replies|reviews)(?:\/\d+)?\/?$/;
const CURL_COMMENT = /^(?:https?:\/\/)?(?:jira\.xwiki\.org\/(?:jira\/)?rest\/api\/\d+\/issue\/[^/\s]+\/comment(?:\/\d+)?|forum\.xwiki\.org\/posts(?:\.json|\/\d+(?:\.json)?)?)(?:[?#]|$)/;
const MCP_POST = /discourse_(?:create_post|create_topic|update_post|create_private_message)$/;

// The endpoint a `gh api` call names: its first argument that is not an option or an option's value.
const GH_API_VALUED = /^(?:-[XHfFqtp]|--(?:method|header|field|raw-field|input|jq|template|preview|hostname|cache))$/;
function apiEndpoint(args) {
  for (let i = 0; i < args.length; i++) {
    if (GH_API_VALUED.test(args[i].value)) i++;
    else if (!args[i].value.startsWith("-")) return args[i].value;
  }
  return "";
}

// Whether a `gh` call posts to a repo in scope: its `-R`/`--repo`, else the endpoint's
// `repos/<owner>/…`, else (no repo named, or `{owner}`) the repo the command runs in — not in scope when
// that directory cannot be known.
function ghInScope(tokens, endpoint, dir) {
  const repo = messageOptions(tokens, { R: "text" }, { repo: "text" })[0]?.[1]
    ?? /^\/?repos\/([^/{}]+\/[^/{}]+)\//.exec(endpoint)?.[1];
  if (repo) return isScopedRemote(`github.com/${repo.replace(/^(?:https?:\/\/)?github\.com\//, "")}`);
  return dir !== null && isScopedRepo(dir);
}

// The comment text in a request payload: a JSON object's `body` and `raw` fields at any depth (a
// review's own body and its line comments'), or the whole payload when it is not JSON.
function payloadText(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return text;
  }
  const found = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if ((k === "body" || k === "raw") && typeof x === "string") found.push(x);
        else walk(x);
      }
    }
  };
  walk(json);
  return found.join("\n");
}

// The text each comment posted by a Bash command line carries: one string per posting command, ""
// when the text could not be read. Recurses into `sh -c` wrappers, MAX_WRAPPER_DEPTH deep.
export function commentTexts(command, cwd = process.cwd(), depth = 0) {
  if (!command || typeof command !== "string") return [];
  const parsed = parseLine(command, cwd, READER_QUIRKS);
  const texts = [];
  if (parsed) {
    const { expand, fileText } = commandReader(parsed);
    const read = (at, [kind, value]) => (kind === "text" ? expand(value) : fileText(value, at));
    parsed.commands.forEach((cmd, at) => {
      const gh = subcommand(cmd, "gh");
      let text = null;
      if (gh && ["pr", "issue"].includes(gh.name) && gh.args[0]?.value === "comment"
          || gh?.name === "pr" && gh.args[0]?.value === "review") {
        if (!ghInScope(cmd.tokens, "", cmd.dir)) return;
        text = messageOptions(gh.args.slice(1), { b: "text", F: "file" }, { body: "text", "body-file": "file" })
          .map((part) => read(at, part)).join("\n");
      } else if (gh?.name === "api") {
        const endpoint = apiEndpoint(gh.args).replace(/\?.*$/, "");
        if (!GH_API_COMMENT.test(endpoint) || !ghInScope(cmd.tokens, endpoint, cmd.dir)) return;
        const fields = messageOptions(gh.args, { f: "text", F: "text" }, { field: "text", "raw-field": "text", input: "file" });
        text = fields.map(([kind, value]) => {
          if (kind === "file") return payloadText(fileText(value, at));
          const m = /^body=([\s\S]*)$/.exec(value);
          if (!m) return "";
          return m[1].startsWith("@") ? fileText(m[1].slice(1), at) : expand(m[1]);
        }).join("\n");
      } else if (cmd.tokens.some((t) => t.flag && t.value === "curl")) {
        const args = cmd.tokens.slice(cmd.tokens.findIndex((t) => t.flag && t.value === "curl") + 1);
        if (!args.some((t) => CURL_COMMENT.test(t.value))) return;
        if (args.some((t) => t.flag && (t.value === "--get" || /^-[A-Za-z]*G/.test(t.value)))) return;
        text = messageOptions(args, { d: "text" },
          { data: "text", "data-binary": "text", "data-raw": "text", "data-urlencode": "text", json: "text" })
          .map(([, value]) => payloadText(value.startsWith("@") ? fileText(value.slice(1), at) : expand(value)))
          .join("\n");
      }
      if (text !== null) texts.push(text);
    });
  }
  if (depth < MAX_WRAPPER_DEPTH) {
    for (const inner of wrappedScripts(command)) texts.push(...commentTexts(inner, cwd, depth + 1));
  }
  return texts;
}

// Whether a tool call posts a comment without attribution: the hook's whole decision. `tool` is the
// tool's name, `input` its arguments (a Bash command's in `command`, an MCP post's text in `raw`).
export function checkCommentAttribution(tool, input, { cwd = process.cwd() } = {}) {
  const texts = MCP_POST.test(tool ?? "") ? [input?.raw ?? ""] : commentTexts(input?.command, cwd);
  return texts.some((text) => text.trim() && !ATTRIBUTED.test(text));
}

export const COMMENT_ATTRIBUTION_MESSAGE =
  "Unattributed comment\n" +
  "This comment goes out under the developer's name, so this plugin requires it to say an LLM co-wrote " +
  "it: end it with " +
  "`PS: This post was co-written with Claude Code.` (kb/servers/index.md, \"Posts an LLM co-wrote\"), " +
  "then post it again.\n";

// ---- CLI entrypoint (Claude Code / Kimi Code PreToolUse hook) ---------------------------------
function runAsHook() {
  let payload;
  try {
    payload = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0);
  }
  const tool = payload?.tool_name;
  if (!checkCommentAttribution(tool, payload?.tool_input, { cwd: payload?.cwd || process.cwd() })) process.exit(0);
  process.stderr.write(COMMENT_ATTRIBUTION_MESSAGE);
  return exitAfterOutput(2);
}

if (invokedDirectly(import.meta.url)) {
  runAsHook();
}
