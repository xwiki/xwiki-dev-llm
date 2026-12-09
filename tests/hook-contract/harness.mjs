// Shared by the hook contract tests: they pin what each host sees of the plugin's hooks (exit code,
// stdout, stderr; what an opencode plugin throws or appends), so that a refactor of the hook layer can
// prove it changed none of it. Everything runs in throwaway directories under one temp root, with an
// environment built from scratch: no developer state, no network, no real ~/.local/state.
//
// The fixture plugin root lives under a path holding a space, its `scripts` a symlink to the real
// xwiki/scripts: the hooks run from the real files (so coverage counts them, and the KB pointer hooks
// read the real KB), reached the way a profile's linked plugin directory reaches them, while the org
// conventions come from a small fixture `instructions/xwiki-org.md`.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
export const BASE = mkdtempSync(join(realpathSync(tmpdir()), 'hook-contract-'));

export const SCOPED = 'https://github.com/xwiki/xwiki-platform.git';
export const PERSONAL = 'https://github.com/someone/dotfiles.git';
export const LICENSE = '<!-- See the NOTICE file distributed with this work. GNU Lesser General Public License. -->\n';
export const ORG_TEXT = '# XWiki org conventions (fixture)\n\nOne rule.\n';

let counter = 0;
/** A fresh directory under BASE whose name starts with `prefix`. */
export function tempDir(prefix) {
  const dir = join(BASE, `${prefix}-${++counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// The plugin layouts the hosts point at: Claude Code's CLAUDE_PLUGIN_ROOT is `<home>/xwiki`, Kimi Code
// runs from `<home>` (the repo root, where kimi.plugin.json sits) and opencode imports `<home>/xwiki/…`
// through XWIKI_LLM_HOME.
export const HOME = join(BASE, 'xwiki llm');
export const PLUGIN = join(HOME, 'xwiki');
mkdirSync(join(PLUGIN, 'instructions'), { recursive: true });
symlinkSync(join(REPO, 'xwiki', 'scripts'), join(PLUGIN, 'scripts'), 'dir');
symlinkSync(join(REPO, 'xwiki', 'opencode'), join(PLUGIN, 'opencode'), 'dir');
writeFileSync(join(PLUGIN, 'instructions', 'xwiki-org.md'), ORG_TEXT);

// Git with no global or system configuration of the developer's (signing, hooks, default branch).
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid',
};

/** A child environment from scratch: PATH, git isolation, a home and a state root of the test's own. */
export function baseEnv(state, extra = {}) {
  const env = { PATH: process.env.PATH, HOME: join(state, 'home'), XDG_STATE_HOME: state, LOCALAPPDATA: state, ...GIT_ENV };
  // Keep `node --test --experimental-test-coverage` counting the hook processes.
  if (process.env.NODE_V8_COVERAGE) env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  return { ...env, ...extra };
}

/** Points this process's state at `state`, for the opencode plugins that run in it. */
export function useStateInProcess(state) {
  Object.assign(process.env, baseEnv(state));
  for (const k of ['CLAUDE_PLUGIN_ROOT', 'KIMI_PLUGIN_ROOT', 'CLAUDE_PROJECT_DIR', 'XWIKI_LLM_ORGS', 'XWIKI_LLM_WORK',
    'XWIKI_LLM_COMMIT_GATES', 'XWIKI_LLM_INSTALL_CHECK']) delete process.env[k];
}

export const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, env: { ...process.env, ...GIT_ENV },
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Writes `files` (path → text) under `dir`. */
export function writeFiles(dir, files) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
}

/**
 * A throwaway repo on `master` with `origin` at `remote` (none when null) and `files` committed;
 * `staged` written and added on top.
 */
export function makeRepo(remote, { files = { 'README.md': 'x\n' }, staged = {}, prefix = 'repo' } = {}) {
  const dir = tempDir(prefix);
  git(dir, 'init', '-q', '-b', 'master');
  if (remote) git(dir, 'remote', 'add', 'origin', remote);
  writeFiles(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  if (Object.keys(staged).length) {
    writeFiles(dir, staged);
    git(dir, 'add', '-A');
  }
  return dir;
}

const CLAUDE_HOOKS = JSON.parse(readFileSync(join(REPO, 'xwiki', 'hooks', 'hooks.json'), 'utf8')).hooks;
const KIMI_HOOKS = JSON.parse(readFileSync(join(REPO, 'kimi.plugin.json'), 'utf8')).hooks;

/**
 * The command a host's manifest runs for `script` (with `args`) on `event` (and `matcher`), or
 * undefined when the manifest does not wire it.
 */
export function manifestCommand(host, { event, matcher, script, args = '' }) {
  const wanted = (command) => command.includes(`/scripts/${script}"`)
    && command.slice(command.indexOf(`/scripts/${script}"`) + script.length + 10).trim() === args;
  if (host === 'kimi') {
    return KIMI_HOOKS.find((h) => h.event === event && (matcher === undefined || h.matcher === matcher)
      && wanted(h.command))?.command;
  }
  for (const group of CLAUDE_HOOKS[event] || []) {
    if (matcher !== undefined && group.matcher !== matcher) continue;
    const hook = group.hooks.find((h) => wanted(h.command));
    if (hook) return hook.command;
  }
  return undefined;
}

/**
 * Runs a hook the way `host` ('claude' or 'kimi') does — its manifest's command line, through a shell,
 * the payload on stdin — and returns `{ status, stdout, stderr }`. `input` given as a string is sent
 * raw. Claude Code runs with CLAUDE_PLUGIN_ROOT and CLAUDE_PROJECT_DIR set; Kimi Code from the repo root
 * with KIMI_PLUGIN_ROOT set and CLAUDE_PLUGIN_ROOT unset.
 */
export function runHook(host, selector, input, { state, env = {} } = {}) {
  const command = manifestCommand(host, selector);
  if (!command) throw new Error(`${host} manifest does not wire ${JSON.stringify(selector)}`);
  const stateDir = state ?? tempDir('state');
  const hostEnv = host === 'kimi' ? { KIMI_PLUGIN_ROOT: HOME }
    : { CLAUDE_PLUGIN_ROOT: PLUGIN, ...(input?.cwd ? { CLAUDE_PROJECT_DIR: input.cwd } : {}) };
  const r = spawnSync('/bin/sh', ['-c', command], {
    cwd: host === 'kimi' ? HOME : (input?.cwd ?? BASE),
    env: baseEnv(stateDir, { ...hostEnv, ...env }),
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Replaces the volatile absolute paths in `text`: the temp root and this checkout. */
export const norm = (text) => String(text).split(BASE).join('<TMP>').split(REPO).join('<REPO>');

// Payload builders, shaped as Claude Code sends them (Kimi Code's carry the same snake_case fields).
export const bash = (cwd, command, session = 's1') => ({ session_id: session, cwd, hook_event_name: 'PreToolUse',
  tool_name: 'Bash', tool_input: { command } });
export const postBash = (cwd, command, response, session = 's1') => ({ session_id: session, cwd,
  hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: response });
export const prompt = (cwd, text, session = 's1') => ({ session_id: session, cwd, hook_event_name: 'UserPromptSubmit',
  prompt: text });

// The selectors of the scripts the PreToolUse Bash matcher runs, and the others.
export const COMMIT_TEXT = { event: 'PreToolUse', matcher: 'Bash', script: 'check-commit-text.mjs' };
export const DIFF = { event: 'PreToolUse', matcher: 'Bash', script: 'check-diff.mjs' };
export const MAVEN = { event: 'PreToolUse', matcher: 'Bash', script: 'check-maven-install.mjs' };
export const ATTRIBUTION = { event: 'PreToolUse', matcher: 'Bash', script: 'check-comment-attribution.mjs' };
export const ATTRIBUTION_MCP = { event: 'PreToolUse',
  matcher: 'mcp__plugin_xwiki_discourse__discourse_(create_post|create_topic|update_post|create_private_message)',
  script: 'check-comment-attribution.mjs' };
export const LINE_ENDINGS = { event: 'PostToolUse', matcher: 'Write|Edit', script: 'check-line-endings.mjs' };
export const GATE_PROMPT = { event: 'UserPromptSubmit', script: 'skill-gate.mjs' };
export const GATE_SKILL = { event: 'PostToolUse', matcher: 'Skill', script: 'skill-gate.mjs' };
export const KB_PROMPT = { event: 'UserPromptSubmit', script: 'kb-hooks.mjs', args: 'prompt' };
export const KB_EDIT = { event: 'PreToolUse', matcher: 'Edit|Write|MultiEdit', script: 'kb-hooks.mjs', args: 'edit' };
export const KB_SKILL = { event: 'PreToolUse', matcher: 'Skill', script: 'kb-hooks.mjs', args: 'skill' };
export const KB_BASH = { event: 'PostToolUse', matcher: 'Bash', script: 'kb-hooks.mjs', args: 'bash' };
export const ORG_SESSION = { event: 'SessionStart', script: 'inject-org-instructions.mjs' };
export const ORG_PROMPT = { event: 'UserPromptSubmit', script: 'inject-org-instructions.mjs', args: 'prompt' };
export const PR_WATCH = { event: 'PostToolUse', matcher: 'Bash', script: 'pr-review-watch.mjs', args: 'created' };

/** The KB pointer lines of a hook's text collapsed to one `<pointers>` line: they follow the shipped KB. */
export const collapsePointers = (text) => norm(text).replace(/(?:\n\[[^\]\n]+\] [^\n]+)+/g, '\n<pointers>');

/** The skill-gate state a session wrote, or null. */
export function gateState(state, session) {
  try {
    return JSON.parse(readFileSync(join(state, 'xwiki-llm', 'skill-gate', `${session}.json`), 'utf8'));
  } catch {
    return null;
  }
}

process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));

// ---- The texts the hooks write, pinned verbatim -------------------------------------------------

const AUTOLINK_HEAD = 'Unescaped GitHub autolink in commit/PR text\n';
const AUTOLINK_MENTION = (t) => `${t} would be rendered by GitHub as a mention of that account and notify an unrelated third party.\n`;
const AUTOLINK_REF = (t) => `${t} would be resolved by GitHub as an issue/PR reference in this repo, but this repo's issues live in `
  + 'JIRA. To link a PR, write `owner/repo#N` or its URL instead.\n';
const AUTOLINK_TAIL = 'Wrap each of them in backticks and run the command again. A pushed commit message cannot be corrected '
  + 'without rewriting a shared branch, which is why this is blocked rather than warned about.\n'
  + 'The summary line is exempt (it is the JIRA issue title verbatim) and was not checked.\n';
/** check-commit-text's refusal for `@bob` alone, `#12` alone, and both. */
export const AUTOLINK_BOB = AUTOLINK_HEAD + AUTOLINK_MENTION('@bob') + AUTOLINK_TAIL;
export const AUTOLINK_12 = AUTOLINK_HEAD + AUTOLINK_REF('#12') + AUTOLINK_TAIL;
export const AUTOLINK_BOTH = AUTOLINK_HEAD + AUTOLINK_MENTION('@bob') + AUTOLINK_REF('#12') + AUTOLINK_TAIL;

export const UNATTRIBUTED = 'Unattributed comment\nThis comment goes out under the developer\'s name, so this plugin requires it '
  + 'to say an LLM co-wrote it: end it with `PS: This post was co-written with Claude Code.` (kb/servers/index.md, '
  + '"Posts an LLM co-wrote"), then post it again.\n';

/** check-diff's refusal for a new public class `Foo` at line 3 of `path`, without `@Unstable` nor a license header. */
export const DIFF_FOO = (path) => 'XWiki diff check — this commit breaks XWiki rules; fix the diff and commit again:\n\n'
  + 'kb/conventions/backward-compatibility.md#`@Unstable` annotation:\n'
  + `- ${path}:3: new public API \`Foo\` has no \`@Unstable\` (with its \`@since\`); if it is not meant as API, it belongs `
  + 'in an `internal` package\n\n'
  + 'kb/conventions/code-style.md#Formatting:\n'
  + `- ${path}: new file without the LGPL license header (\`mvn license:format -B -ntp\` adds it to the files it checks; `
  + 'add it by hand to the others, in the file type\'s comment syntax)\n\n'
  + 'Only if a finding is wrong, add the trailer `Diff-Check: skip` to the commit message, saying why in the body.\n';

/** check-diff's refusal for a new file without a license header only. */
export const DIFF_LICENSE = (path) => 'XWiki diff check — this commit breaks XWiki rules; fix the diff and commit again:\n\n'
  + 'kb/conventions/code-style.md#Formatting:\n'
  + `- ${path}: new file without the LGPL license header (\`mvn license:format -B -ntp\` adds it to the files it checks; `
  + 'add it by hand to the others, in the file type\'s comment syntax)\n\n'
  + 'Only if a finding is wrong, add the trailer `Diff-Check: skip` to the commit message, saying why in the body.\n';

/** The skill gate's refusal for a test file, which calls for the two test skills. */
export const GATE_TEST = (path) => `XWiki skill gate — this commit touches ${path} (xwiki-test-guidelines), ${path} `
  + '(xwiki-increase-test-coverage); the rules for it are in skills xwiki-test-guidelines, xwiki-increase-test-coverage, '
  + 'which this session has not loaded. Load them with your Skill tool, check the diff against them, fix what breaks a '
  + 'rule, then commit again: this gate refuses one commit per skill, the next one goes through.\n';

/** check-maven-install's refusal for `branch` of the repo at `root` at `version`. */
export const FEATURE_DEPLOY = (branch, root, version) => `XWiki feature-deploy check — this command installs the \`${branch}\` `
  + `branch of ${root} under the standard version \`${version}\`: its artifacts would replace the standard snapshots in `
  + 'the shared ~/.m2, for every other build on this machine. Switch the repo to the branch version first, and reset it '
  + 'before committing (kb/processes/feature-deploy-branches.md#Building the branches locally), or install into a local '
  + 'repository of its own (`-Dmaven.repo.local=<dir>`).\n';

/** The work-directory paragraph the org conventions hook appends. */
export const WORK_DIR = (dir) => `\n**This machine's work directory:** \`${dir}\` — the repo-scoped root for the work files\n`
  + 'described under "Work files" above. `mkdir -p` the task subdirectory when one is first needed.\n';

/** The repo fixtures most tests share: an xwiki-org pom (JIRA issues), and the files a commit adds. */
export const POM = `${LICENSE}<project>\n  <version>18.0.0-SNAPSHOT</version>\n  <issueManagement><system>jira</system></issueManagement>\n</project>\n`;
export const FOO_PATH = 'core/src/main/java/org/xwiki/foo/Foo.java';
export const FOO = 'package org.xwiki.foo;\n\npublic class Foo\n{\n}\n';
export const TEST_PATH = 'core/src/test/java/org/xwiki/foo/FooTest.java';
export const FOO_TEST = '/*\n * GNU Lesser General Public License\n */\npackage org.xwiki.foo;\n\nclass FooTest\n{\n}\n';

/** Parses a hook's JSON stdout, failing unless it is exactly the compact JSON.stringify form. */
export function jsonOut(stdout) {
  const parsed = JSON.parse(stdout);
  if (JSON.stringify(parsed) !== stdout) throw new Error(`not compact JSON: ${stdout}`);
  return parsed;
}

/** Claude Code's additionalContext envelope. */
export const context = (hookEventName, additionalContext) => ({ hookSpecificOutput: { hookEventName, additionalContext } });

export const NOTHING = { status: 0, stdout: '', stderr: '' };
export const refused = (stderr) => ({ status: 2, stdout: '', stderr });
