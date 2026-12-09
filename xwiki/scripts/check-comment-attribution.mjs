#!/usr/bin/env node
// Comment attribution guard for the xwiki plugin, shared across hosts.
//
// A comment the agent posts goes out under the developer's name, so it must say it was co-written
// (kb/servers/index.md#Posts an LLM co-wrote — the rule and its wording live there, not here). Before
// such a post runs, refuse it when its text names neither `co-written with` nor `Claude Code`, so
// the agent adds the line and posts again. Recognized posts:
//   - `gh pr comment`, `gh issue comment`, `gh pr review` with a body;
//   - `gh api` writing a `body` to a `…/comments`, `…/replies` or `…/reviews` endpoint (`-f`/`-F`
//     `body=…`, `body=@file`, or `--input`);
//   - `curl` sending data to a JIRA (`…/rest/api/2/issue/<key>/comment`) or Discourse (`…/posts`) URL;
//   - the discourse MCP's `discourse_create_post`, `_create_topic`, `_update_post` and
//     `_create_private_message` (their `raw`).
// Commits and PRs are attributed their own way (xwiki-pull-request), and a tool that posts with its own
// footer (xwiki-ci-check) runs as a script this hook never sees.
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

import { commandReader, messageOptions, subcommand } from "./check-commit-text.mjs";
import { invokedDirectly } from "./invoked-directly.mjs";
import { simpleCommands } from "./shell-commands.mjs";

const ATTRIBUTED = /co-written with|Claude Code/i;
const GH_API_COMMENT = /\/(?:comments|replies|reviews)(?:\/\d+)?\/?$/;
const CURL_COMMENT = /\/rest\/api\/\d+\/issue\/[^/\s]+\/comment(?:\/\d+)?\b|\/posts(?:\.json|\/\d+(?:\.json)?)?(?:[?#]|$)/;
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

// The text each comment posted by a Bash command line carries: one string per posting command, ""
// when the text could not be read.
export function commentTexts(command, cwd = process.cwd()) {
  const parsed = command && typeof command === "string" ? simpleCommands(command) : null;
  if (!parsed) return [];
  const { expand, fileText } = commandReader(parsed, cwd);
  const read = (at) => ([kind, value]) => (kind === "text" ? expand(value) : fileText(value, at));
  const texts = [];
  parsed.commands.forEach((cmd, at) => {
    const gh = subcommand(cmd.tokens, "gh");
    let parts = null;
    if (gh && ["pr", "issue"].includes(gh.name) && gh.args[0]?.value === "comment"
        || gh?.name === "pr" && gh.args[0]?.value === "review") {
      parts = messageOptions(gh.args.slice(1), { b: "text", F: "file" }, { body: "text", "body-file": "file" });
    } else if (gh?.name === "api") {
      const endpoint = apiEndpoint(gh.args);
      if (!GH_API_COMMENT.test(endpoint.replace(/\?.*$/, ""))) return;
      const fields = messageOptions(gh.args, { f: "text", F: "text" }, { field: "text", "raw-field": "text", input: "file" });
      parts = fields.flatMap(([kind, value]) => {
        if (kind === "file") return [[kind, value]];
        const m = /^body=([\s\S]*)$/.exec(value);
        if (!m) return [];
        return [m[1].startsWith("@") ? ["file", m[1].slice(1)] : ["text", m[1]]];
      });
    } else if (cmd.tokens.some((t) => t.flag && t.value === "curl")) {
      if (!cmd.tokens.some((t) => CURL_COMMENT.test(t.value))) return;
      const start = cmd.tokens.findIndex((t) => t.flag && t.value === "curl");
      parts = messageOptions(cmd.tokens.slice(start + 1), { d: "text" },
        { data: "text", "data-binary": "text", "data-raw": "text", "data-urlencode": "text", json: "text" })
        .map(([, value]) => (value.startsWith("@") ? ["file", value.slice(1)] : ["text", value]));
    }
    if (parts?.length) texts.push(parts.map(read(at)).join("\n"));
  });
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
  "This comment goes out under the developer's name, so it must say an LLM co-wrote it: end it with " +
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
  process.exit(2);
}

if (invokedDirectly(import.meta.url)) {
  runAsHook();
}
