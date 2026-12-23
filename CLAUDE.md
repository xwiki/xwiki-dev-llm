# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

This is **not** the XWiki application source. It is a [Claude Code plugin
marketplace](https://docs.claude.com/en/docs/claude-code/plugin-marketplaces) that distributes a
single plugin (`xwiki`) of shared LLM configuration — conventions, MCP servers, and skills — to
every developer working in `xwiki/*` and `xwiki-contrib/*` repos. When you edit here, you are
authoring config that ships to other developers' machines, not writing XWiki feature code.

The contents are deliberately **minimal and generic**: no personal paths, machine state, secrets, or
required directory layout. Keep new content that way.

## Validate

```
claude plugin validate ./xwiki   # manifest schema
node scripts/validate.mjs        # repo consistency (skills, version untouched + in sync, KB search metadata current, no repeated JSON key or hook, size budgets, copied paragraphs)
node --test                      # unit tests: tests/**/*.test.mjs, outside the shipped plugin
```

Run all three after any change to the plugin; CI (GitHub Actions) runs the last two on every push and
pull request. There is no build step and no lint — JSON manifests and Markdown/`.mjs` files are the
entire artifact. A tool whose logic is worth pinning (today `xwiki-ci-check`'s) keeps that logic in
importable modules, tested from `tests/<skill>/` with real inputs: CI logs, pastes, room messages.

The validator checks consistency, not effect. What a KB, hook or skill change does for an agent is
measured by the benchmark in `eval/` (how to run and read it: `eval/README.md`), at the repo root so it
is never shipped nor indexed by `kb-search`; its runs cost API usage and write outside the repo.

The XWiki software factory, being built in `factory/` (what it does and its isolation rules:
`factory/README.md`), is not shipped either. After changing what its sandbox may reach, run
`node factory/factory.mjs check`: the unit tests do not start a sandbox.

Beyond the validator, a weekly Claude routine reviews the whole repo for duplication and conciseness
and opens at most one `[Misc] Weekly consolidation:` PR: its prompt is `scripts/consolidation-routine.md`,
its candidate finder `scripts/consolidation-candidates.mjs` (which shares its paragraph and budget
logic with `validate.mjs` through `scripts/md-blocks.mjs`). The same routine opens at most one
`[Misc] Weekly KB source sync:` PR, bringing a KB file in line with the dev.xwiki.org and
contrib.xwiki.org pages in its `sources:` that were edited since the version pinned in
`scripts/kb-source-pins.json`, and adding the new rules it finds there or on new pages of those wikis
to `eval/backlog.json`; its finder is `scripts/kb-sources.mjs`, and `--pin` is the only thing that
writes that file (`--seen` writes `scripts/kb-source-seen.json`, the new pages read and found to
hold nothing for the KB).

A second weekly routine, prompted by `scripts/kb-batch-routine.md`, lands one measured batch of
`eval/backlog.json` facts in the KB and opens at most one `[Misc] Weekly KB batch:` PR, only when the
benchmark gate passes.

## Reviewing a pull request

A PR that touches `xwiki/kb/`, a skill or `xwiki-org.md` is also judged against the `xwiki-knowledge`
gate, per fact: load that skill and follow its `references/review.md`. This repository changes none of
the gate's items.

A PR that writes or enforces a rule on AI use (disclosure, attribution, confidential data, automated
agents), in the KB, a skill, a hook or a routine, is also checked against the live
[AI Policy](https://dev.xwiki.org/xwiki/bin/view/Community/AIPolicy): a rule the policy contradicts must
not merge, and one stricter than the policy, in a skill, a hook or a routine, must say it is this plugin's
own, not the project's. A KB rule still goes through the gate, whose *Agreed upstream* item it must pass.

A Claude routine runs this review on every pull request opened here and posts it as one review comment,
under the bot's name; it never approves nor blocks. Its prompt is `scripts/pr-review-routine.md`, read
from `master` so that a PR cannot rewrite its own review, and it writes only through
`scripts/post-pr-review.mjs`.

## Release

```
node scripts/release.mjs --dry-run   # what would be released, and why that segment
```

`scripts/release.mjs` is the **only** thing that writes a version field. It runs on `master`
(automatically, from `.github/workflows/release.yml`, on every push that touches `xwiki/`), sets all
five fields, commits `[Misc] Release X.Y.Z` and tags `vX.Y.Z` — the tag being how the next run knows
what has already shipped. It exits having done nothing when no file under `xwiki/` changed, so
running it is always safe.

The segment is derived, not asked for: **minor** when the capability *inventory* changes between the
last tag and `HEAD` — a skill, an MCP server in `xwiki/.mcp.json`, a hook (a script run on an event of
`xwiki/hooks/hooks.json`, even one that had hooks already), or a file under `xwiki/opencode/plugins/`
added or removed — and **patch** for everything else under `xwiki/`. A
**major** is never derived. To override, either put a `Release-Bump: minor` (or `major`) trailer in a commit message —
the escape hatch for a change whose significance the file list cannot show — or run the workflow by
hand (`workflow_dispatch`) with an explicit segment.

## Architecture

Two-level structure required by the marketplace format:

- **`.claude-plugin/marketplace.json`** (repo root) — the marketplace manifest. Lists the plugins
  and points each `source` at its directory.
- **`xwiki/`** — the single plugin. Its own `.claude-plugin/plugin.json` is the plugin manifest.

The same `xwiki/` assets are shared by three hosts, each with its own root manifest: Claude Code
(`.claude-plugin/`), Kimi Code (`kimi.plugin.json`), and opencode (`opencode.jsonc`). When editing a
capability, update all three manifests together (a skill needs no manifest change — it is
auto-discovered — but MCP servers, instructions and hooks are declared per host).

Inside `xwiki/`:

- **`instructions/xwiki-org.md`** — the "org-wide CLAUDE.md" (build commands, commit format, code
  conventions, versioning rules) shared by all XWiki repos. It is **not** auto-loaded by Claude
  Code; it is injected at runtime (see hook below).
- **`scripts/inject-org-instructions.mjs`** + **`hooks/hooks.json`** — a `SessionStart` hook that
  injects `xwiki-org.md` as `additionalContext`, **scoped by git remote**: it checks `origin` and
  then `upstream` and only injects when the remote's org is `xwiki`, `xwiki-contrib`, or one the
  developer named in `XWIKI_LLM_ORGS` (comma/whitespace-separated, regex-escaped, matched
  case-insensitively). Personal repos and non-git dirs get nothing. Kimi Code discards `SessionStart` output, so
  `kimi.plugin.json` runs the same script as a `UserPromptSubmit` hook in `prompt` mode instead,
  which injects once per session id. Written in Node (which Claude
  Code ships) so it is cross-platform with no bash/`jq` dependency. The scoping rule lives in
  `scripts/repo-scope.mjs`, shared with the KB pointer hooks (`scripts/kb-hooks.mjs`) and the commit
  diff check. The pointer hooks see an edit made through Bash (`sed -i`, a heredoc, a script) by a
  `PostToolUse` hook that diffs the work tree against a per-session snapshot; `scripts/shell-commands.mjs`
  is the one reader of a shell command line they share with the commit/PR text guard, the comment
  attribution guard, the commit diff check and the Maven install check: each command with the directory
  it runs in and its git or gh subcommand, `bash -c` scripts included, so the hooks only filter.
- **`scripts/state-dir.mjs`** — the only place that decides where the plugin keeps per-machine state
  outside a repo (`XDG_STATE_HOME`/`LOCALAPPDATA` and their fallbacks): the work directory
  (`workRoot()`, used by the `SessionStart` hook), the Docker IT slot files (`itSlotDir()`, used
  by `xwiki-it-slot.mjs`), the commit skill gate's per-session files (`skillGateDir()`) and the Kimi
  sessions already given the org conventions (`orgInjectDir()`); the per-session files in those
  directories are read, written and pruned only through `scripts/session-state.mjs`. Never recompute those paths in another script, and never restate the
  platform rules in a doc — `docs/setup.md`'s `XWIKI_LLM_WORK` table row is the one human-readable copy,
  and the hook injects the resolved absolute path so `xwiki-org.md` and the skills can just say "the
  work directory". Run directly, the script prints that work root: that is how opencode gets it,
  having no `SessionStart` hook and reading `xwiki-org.md` verbatim.
- **`.mcp.json`** — MCP servers: `discourse` (forum.xwiki.org), `develocity`
  (community.develocity.cloud — XWiki's build scans) and `sonarqube` (SonarCloud). All three read
  their credentials from the environment via `${VAR}` expansion — never hardcode these. The
  `DISCOURSE_*` variables use the `${VAR:-}` default form on purpose: Claude Code refuses to load a
  server whose `${VAR}` is unset, and forum credentials are opt-in. `develocity` and `sonarqube` are
  remote (HTTP) servers, so no local process runs; keep it that way — the `mcp/sonarqube` Docker
  image they replaced cost ~840 MiB per session.
- **`scripts/start-discourse-mcp.mjs`** — launcher for the `discourse` server, used by all three
  hosts. Anonymous and read-only by default; when a forum credential is in the environment
  (`DISCOURSE_API_KEY` + `DISCOURSE_API_USERNAME`, or the `DISCOURSE_USER_API_KEY` +
  `DISCOURSE_USER_API_CLIENT_ID` pair) it authenticates and enables writes, so Claude can post on
  the forum. A wrapper is required because that choice is conditional on the credential being set,
  which a static MCP manifest cannot express; the credential goes into a temporary 0600 profile
  file rather than on the command line, keeping it out of the process list.
- **`skills/*/SKILL.md`** — one skill per directory; the `name`/`description` frontmatter is what
  Claude matches against, and what the KB pointer hooks search to name a skill (the files an edit
  points at a skill for — and, with `gate`, those the commit skill gate refuses a commit on until the
  skill is loaded — are in `kb/_meta/skills.json`, read only through `scripts/applicability.mjs`). Every skill's `name` (and its directory) is prefixed `xwiki-`. The skills
  cross-reference each other (e.g. `xwiki-convert-tests` vs `xwiki-convert-tests-docker`,
  `xwiki-test-guidelines` building on the others), so when editing one, check the others' "use X
  instead" pointers stay accurate. What only one branch of a run needs — or only a sub-agent reads —
  goes in the skill's `references/*.md`, one level deep, named in SKILL.md at the point where it must
  be opened; a rule that must be in view at an irreversible write (a post, a comment, a PR) stays in
  SKILL.md.
- **`opencode/plugins/*.js`** — opencode plugins (host-specific wrappers). Currently
  `xwiki-line-endings.js`, `xwiki-commit-text.js`, `xwiki-commit-gates.js` and `xwiki-kb-pointers.js`,
  which port the line-ending and commit/PR text guards, the commit gates and the KB pointer hooks to
  opencode and reuse `scripts/check-line-endings.mjs`, `scripts/check-commit-text.mjs`,
  `scripts/check-diff.mjs` and `scripts/kb-hooks.mjs` (each exports a shared function; run directly it
  is still the Claude/Kimi CLI hook). Each
  plugin's default export carries both APIs: `server` for opencode 1.x (`tool.execute.*` hooks) and
  `setup` for opencode 2.x (`ctx.tool.hook("execute.*")`, plus `ctx.session.hook("prompt")` for the KB
  pointers), which refuses a module without it; `setup` reads a 2.x event, whose tool names and paths
  differ from 1.x, only through `scripts/opencode-events.mjs`. opencode resolves the shared assets
  through the `XWIKI_LLM_HOME` env var (which points at the checkout), since it has no plugin
  marketplace — see `opencode.jsonc` and README.md.

## Conventions when editing this repo

- **Never change the plugin version in a pull request** — not in `marketplace.json`
  (`metadata.version` or the plugin entry's `version`), `xwiki/.claude-plugin/plugin.json`,
  `kimi.plugin.json`, or the `// version:` comment in `opencode.jsonc`. Five files carry one number,
  so two branches that each bump it conflict on all five lines over something that was never either
  change; that conflict is why the bump moved out of the PR. `node scripts/validate.mjs` fails a
  branch whose version differs from the base branch's, and still fails when the five disagree with
  each other. The release — including which segment moves — is cut on `master` afterwards; see
  **Release** above.
- **`xwiki/instructions/xwiki-org.md` is injected into every session** in every `xwiki/*` repo, so
  it has a byte budget the validator enforces. It lists no KB topic — the KB is reached by search
  (`xwiki/scripts/kb-search.mjs`, the pointer hooks). Put a rule there only when it must be obeyed
  without opening any KB file.
- **Each fact has one home** — a skill, a KB topic, `xwiki-org.md` or README.md — and other places
  point to it instead of restating it. The validator fails a paragraph copied across files and a skill
  or KB file over its entry in `scripts/size-budgets.json`; lower an entry when a cleanup shrinks the
  file. A `SKILL.md` stops at 20,000 bytes (Anthropic's 500-line / 5,000-token guideline); one already
  above it may only shrink. Below that, raise an entry only when the new text passes all three tests:
  1. **Every reader of the file needs it** — otherwise it goes in the skill's `references/`, opened
     where it applies, or in a narrower KB topic.
  2. **It has no other home** — otherwise point to the KB topic or skill that holds (or should hold) it.
  3. **It is as short as it can be**, the text around it included.

  Then set the entry to the new size plus about 10%, and say in the commit message why the three hold.
- **A rule a tool can decide is a check, not prose.** For a rule about XWiki code, that is the *Not
  checkable* item of the `xwiki-knowledge` gate; a rule about this repository goes in
  `scripts/validate.mjs` or a unit test instead of this file or a routine prompt. A review asks it of
  every rule a pull request adds.
- **State the goal, a constraint or a non-obvious fact — not the steps.** The model picks the method
  once it knows what must hold and what it cannot guess (a shared stash, a mangling CLI). Give steps
  only where it would otherwise get them wrong: a fragile or irreversible operation, or a convention
  it cannot infer. A spelled-out recipe takes away its judgment, goes stale, and can be wrong.
- A skill's `description` must clearly state *when* to use it (and when to use a sibling skill
  instead) — that text is the only thing Claude sees when deciding to invoke it. It stays within the
  Agent Skills limit of 1,024 characters: routing phrases first, what the skill does inside second.
- Mirror substantive changes to the plugin's capabilities in `README.md`, which documents the
  install flow and holds one table row per skill and per always-on feature — a row, not a section:
  the detail belongs in the skill's own `SKILL.md`, which is where both a developer and the model
  read it. Credentials and environment variables live in `docs/setup.md`, not in README.md.
- The XWiki-development facts (Maven profiles, JIRA keys, test frameworks, `@since` versioning) live
  in `instructions/xwiki-org.md` and the `skills/`, not here. Edit those files to change guidance
  given to developers in XWiki repos.
