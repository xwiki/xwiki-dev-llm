// How the Bash guards read a command line, seen through their Claude Code hooks: which directory each
// command runs in after `cd`, `pushd`, `popd`, `cd -` and `git -C`, inside `bash -c '…'` too, and what
// they find inside heredocs, `$(cat <<EOF)` and `--body-file -`. All of it is shell-commands.mjs's
// parseLine() (tests/shell-commands/ tests it directly); a guard only decides what a directory it cannot
// know means to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTION, AUTOLINK_12, AUTOLINK_BOB, COMMIT_TEXT, DIFF, DIFF_LICENSE, FEATURE_DEPLOY, LICENSE, MAVEN, NOTHING, PERSONAL,
  SCOPED, UNATTRIBUTED, bash, git, makeRepo, refused, runHook, tempDir, writeFiles,
} from './harness.mjs';

const claude = (selector, cwd, command) => runHook('claude', selector, bash(cwd, command));

// A repo whose issues live in JIRA (a `#12` is refused there) and one tracked in GitHub Issues (it is not).
const JIRA_POM = `${LICENSE}<project><version>1.0-SNAPSHOT</version><issueManagement><system>jira</system></issueManagement></project>\n`;
const GH_POM = `${LICENSE}<project><version>1.0-SNAPSHOT</version><issueManagement><system>GitHub</system></issueManagement></project>\n`;
const REF = "'XWIKI-1: Fix\n\nSee #12'";
const MENTION = 'XWIKI-1: Fix\n\nThanks @bob\n';

// ---- check-commit-text.mjs: where a message is judged, and where its file is read --------------------

test('commit text: `cd` and `git -C` move the repo a message is judged in', () => {
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  const gh = makeRepo(SCOPED, { files: { 'pom.xml': GH_POM } });
  assert.deepEqual(claude(COMMIT_TEXT, gh, `git commit -m ${REF}`), NOTHING);
  assert.deepEqual(claude(COMMIT_TEXT, gh, `cd ${jira} && git commit -m ${REF}`), refused(AUTOLINK_12));
  assert.deepEqual(claude(COMMIT_TEXT, gh, `git -C ${jira} commit -m ${REF}`), refused(AUTOLINK_12));
  assert.deepEqual(claude(COMMIT_TEXT, jira, `cd ${gh} && git commit -m ${REF}`), NOTHING);
});

test('commit text: `pushd` moves the repo a message is judged in, and where its file is read', () => {
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  const gh = makeRepo(SCOPED, { files: { 'pom.xml': GH_POM } });
  assert.deepEqual(claude(COMMIT_TEXT, gh, `pushd ${jira} && git commit -m ${REF}`), refused(AUTOLINK_12));
  writeFiles(jira, { 'sub/msg.txt': MENTION });
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'cd sub && git commit -F msg.txt'), refused(AUTOLINK_BOB));
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'pushd sub && git commit -F msg.txt'), refused(AUTOLINK_BOB));
});

test('commit text: `cd -` and `popd` go back where a shell would; a `cd -` with nowhere known to go reads nothing', () => {
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM, 'msg.txt': MENTION } });
  const gh = makeRepo(SCOPED, { files: { 'pom.xml': GH_POM } });
  writeFiles(jira, { 'sub/other.txt': '' });
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'git commit -F msg.txt'), refused(AUTOLINK_BOB));
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'cd sub && cd - && git commit -F msg.txt'), refused(AUTOLINK_BOB));
  assert.deepEqual(claude(COMMIT_TEXT, gh, `pushd ${jira} && popd && git commit -m ${REF}`), NOTHING);
  // The directory the session was in before is not known: the relative file is unreadable, and passes.
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'cd - && git commit -F msg.txt'), NOTHING);
});

test('commit text: heredocs, $(cat <<EOF), stdin and sh -c wrappers carry the message', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  const cases = [
    "git commit -F - <<'EOF'\nXWIKI-1: Fix\n\nThanks @bob\nEOF",
    "git commit -m \"$(cat <<'EOF'\nXWIKI-1: Fix\n\nThanks @bob\nEOF\n)\"",
    "printf 'XWIKI-1: Fix\\n\\nThanks @bob\\n' | git commit -F -",
    "cat > /tmp/never-written <<'EOF'\nXWIKI-1: Fix\n\nThanks @bob\nEOF\ngit commit -F /tmp/never-written",
    "bash -c 'git commit -m \"XWIKI-1: Fix\n\nThanks @bob\"'",
    "sh -c \"cd sub && git commit -m 'XWIKI-1: Fix\n\nThanks @bob'\"",
  ];
  for (const command of cases) assert.deepEqual(claude(COMMIT_TEXT, repo, command), refused(AUTOLINK_BOB), command);
  // A wrapped script starts where the wrapper runs: its message file is read there.
  writeFiles(repo, { 'sub/msg.txt': MENTION });
  assert.deepEqual(claude(COMMIT_TEXT, repo, "cd sub && bash -c 'git commit -F msg.txt'"), refused(AUTOLINK_BOB));
  // A heredoc that edits a file before the commit is not its message.
  assert.deepEqual(claude(COMMIT_TEXT, repo, "cat > Foo.java <<'EOF'\n@Component\nEOF\ngit commit -am 'XWIKI-1: Fix'"), NOTHING);
});

test('commit text: a PR body from --body-file - (heredoc or pipe) is checked whole, with no summary line', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  assert.deepEqual(claude(COMMIT_TEXT, repo, "gh pr create --title T --body-file - <<'EOF'\nThanks @bob\nEOF"), refused(AUTOLINK_BOB));
  assert.deepEqual(claude(COMMIT_TEXT, repo, "echo 'Thanks @bob' | gh pr edit 3 --body-file -"), refused(AUTOLINK_BOB));
  assert.deepEqual(claude(COMMIT_TEXT, repo, "gh pr create --title 'Thanks @bob' --body-file - <<'EOF'\nok\nEOF"), NOTHING);
});

// ---- check-comment-attribution.mjs: the same reader decides the repo a gh comment goes to ------------

test('comment attribution: the repo a gh comment goes to follows `cd` and `pushd`', () => {
  const scoped = makeRepo(SCOPED);
  const personal = makeRepo(PERSONAL);
  assert.deepEqual(claude(ATTRIBUTION, personal, "gh pr comment 1 --body 'LGTM'"), NOTHING);
  assert.deepEqual(claude(ATTRIBUTION, personal, `cd ${scoped} && gh pr comment 1 --body 'LGTM'`), refused(UNATTRIBUTED));
  assert.deepEqual(claude(ATTRIBUTION, personal, `pushd ${scoped} && gh pr comment 1 --body 'LGTM'`), refused(UNATTRIBUTED));
  assert.deepEqual(claude(ATTRIBUTION, scoped, "gh pr comment 1 --body-file - <<'EOF'\nLGTM\nEOF"), refused(UNATTRIBUTED));
  assert.deepEqual(claude(ATTRIBUTION, personal, "bash -c \"gh pr comment 1 -R xwiki/xwiki-platform --body 'LGTM'\""),
    refused(UNATTRIBUTED));
});

// ---- check-diff.mjs: commits() -----------------------------------------------------------------

test('commit diff: the repo a commit is read in follows `cd`, `pushd`, `popd`, `cd -` and `git -C`', () => {
  const clean = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  const dirty = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM }, staged: { 'src/main/js/x.js': 'x();\n' } });
  const deny = refused(DIFF_LICENSE('src/main/js/x.js'));
  assert.deepEqual(claude(DIFF, clean, 'git commit -m x'), NOTHING);
  assert.deepEqual(claude(DIFF, clean, `cd ${dirty} && git commit -m x`), deny);
  assert.deepEqual(claude(DIFF, clean, `pushd ${dirty} && git commit -m x`), deny);
  assert.deepEqual(claude(DIFF, clean, `git -C ${dirty} commit -m x`), deny);
  assert.deepEqual(claude(DIFF, dirty, `cd ${clean} && cd - && git commit -m x`), deny);
  assert.deepEqual(claude(DIFF, dirty, `pushd ${clean} && popd && git commit -m x`), deny);
  // A commit whose repo cannot be known (`cd -` before the line moved) is not checked.
  assert.deepEqual(claude(DIFF, dirty, 'cd - && git commit -m x'), NOTHING);
  // The trailer is read from a heredoc message.
  assert.deepEqual(claude(DIFF, dirty, "git commit -F - <<'EOF'\nXWIKI-1: x\n\nDiff-Check: skip\nEOF"), NOTHING);
  // A commit wrapped in `bash -c '…'` is read where the wrapper's script runs.
  assert.deepEqual(claude(DIFF, clean, `bash -c 'cd ${dirty} && git commit -m x'`), deny);
  assert.deepEqual(claude(DIFF, clean, `cd ${dirty} && sh -c 'git commit -m x'`), deny);
  assert.deepEqual(claude(DIFF, dirty, `bash -c 'cd ${clean} && git commit -m x'`), NOTHING);
  assert.deepEqual(claude(DIFF, dirty, "bash -c 'git commit -m x'"), deny);
  assert.deepEqual(claude(DIFF, dirty, "bash -o pipefail -c 'git commit -m x'"), deny);
  assert.deepEqual(claude(DIFF, dirty, "bash -euo pipefail -c 'git commit -m x'"), deny);
  assert.deepEqual(claude(DIFF, dirty, "bash --norc +O extglob -c 'git commit -m x'"), deny);
  // A script fed to a shell on a heredoc is read as a wrapped one.
  assert.deepEqual(claude(DIFF, dirty, "bash <<'EOF'\ngit commit -m x\nEOF"), deny);
  assert.deepEqual(claude(DIFF, dirty, "git add -A && bash <<'EOF'\ngit commit -m x\nEOF"), deny);
  assert.deepEqual(claude(DIFF, clean, `cd ${dirty} && sh -s <<EOF\ngit commit -m x\nEOF`), deny);
  assert.deepEqual(claude(DIFF, dirty, `bash <<'EOF'\ncd ${clean} && git commit -m x\nEOF`), NOTHING);
  // A line the parser cannot read, which plainly commits, is checked where it starts.
  assert.deepEqual(claude(DIFF, dirty, 'git commit -m "$(echo "it\'s")"'), deny);
  assert.deepEqual(claude(DIFF, dirty, "echo 'unbalanced"), NOTHING);
});

// ---- check-maven-install.mjs: installDirs() ---------------------------------------------------------

test('maven install: the repo an install builds follows `cd`, `pushd`, `cd -` and `-f`', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': `${LICENSE}<project><version>1.0-SNAPSHOT</version></project>\n`,
    'core/pom.xml': '<project/>\n' } });
  git(repo, 'checkout', '-q', '-b', 'feature-deploy-x');
  const elsewhere = tempDir('plain');
  const deny = refused(FEATURE_DEPLOY('feature-deploy-x', repo, '1.0-SNAPSHOT'));
  assert.deepEqual(claude(MAVEN, elsewhere, 'mvn install'), NOTHING);
  assert.deepEqual(claude(MAVEN, elsewhere, `cd ${repo}/core && mvn install`), deny);
  assert.deepEqual(claude(MAVEN, elsewhere, `pushd ${repo} && mvn install`), deny);
  assert.deepEqual(claude(MAVEN, elsewhere, `mvn -f ${repo}/core/pom.xml install`), deny);
  assert.deepEqual(claude(MAVEN, elsewhere, `cd ${repo} && cd - && mvn install`), NOTHING);
  assert.deepEqual(claude(MAVEN, repo, `cd ${elsewhere} && cd - && mvn install`), deny);
  // An install whose repo cannot be known (`cd -` before the line moved) is let through.
  assert.deepEqual(claude(MAVEN, repo, 'cd - && mvn install'), NOTHING);
  // An install wrapped in `bash -c "…"` is read where the wrapper's script runs.
  assert.deepEqual(claude(MAVEN, elsewhere, `bash -c "cd ${repo} && mvn install"`), deny);
  assert.deepEqual(claude(MAVEN, repo, `bash -c "cd ${elsewhere} && mvn install"`), NOTHING);
});

// ---- the shapes the parser reads: ANSI-C quoting, `<<\TAG` -----------------------------------------

test('a `$\'…\'` message and a `<<\\EOF` heredoc are read: the commit is checked and its message judged', () => {
  const dirty = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM }, staged: { 'src/main/js/x.js': 'x();\n' } });
  const deny = refused(DIFF_LICENSE('src/main/js/x.js'));
  assert.deepEqual(claude(DIFF, dirty, "git commit -m $'XWIKI-1: it\\'s fixed'"), deny);
  assert.deepEqual(claude(DIFF, dirty, "git commit -m 'XWIKI-1: Fix' -m $'body\\'s'"), deny);
  assert.deepEqual(claude(DIFF, dirty, 'git commit -F - <<\\EOF\nXWIKI-1: Fix\nEOF'), deny);
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  assert.deepEqual(claude(COMMIT_TEXT, jira, "git commit -m $'XWIKI-1: it\\'s fixed\\n\\nThanks @bob'"), refused(AUTOLINK_BOB));
  assert.deepEqual(claude(COMMIT_TEXT, jira, "git commit -m $'XWIKI-1: Fix @bob'"), NOTHING, 'the summary line stays exempt');
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'git commit -F - <<\\EOF\nXWIKI-1: Fix\n\nThanks @bob\nEOF'), refused(AUTOLINK_BOB));
});
