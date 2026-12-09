// How the Bash guards read a command line today, seen through their Claude Code hooks: which directory
// each command runs in after `cd`, `pushd`, `cd -` and `git -C`, and what they find inside heredocs,
// `$(cat <<EOF)`, `bash -c '…'` and `--body-file -`. The guards do not all agree: check-commit-text.mjs
// (and check-comment-attribution.mjs, which shares its reader) follows `cd` only, while check-diff.mjs and
// check-maven-install.mjs follow `cd` and `pushd` and skip `cd -`. Those disagreements are pinned as they
// are, marked, for the shell-commands refactor to flip deliberately.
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

test('commit text: `pushd` is not followed', () => {
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  const gh = makeRepo(SCOPED, { files: { 'pom.xml': GH_POM } });
  // CURRENT BEHAVIOUR (known drift, fixed in the shell-commands PR): commandReader ignores `pushd`, so the
  // message is judged in the GitHub-Issues repo the line starts in, not the JIRA one it commits to.
  assert.deepEqual(claude(COMMIT_TEXT, gh, `pushd ${jira} && git commit -m ${REF}`), NOTHING);
  // The message file, too, is read from where the line starts.
  writeFiles(jira, { 'sub/msg.txt': MENTION });
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'cd sub && git commit -F msg.txt'), refused(AUTOLINK_BOB));
  // CURRENT BEHAVIOUR (known drift, fixed in the shell-commands PR): `pushd sub` is ignored, `msg.txt` is
  // looked for in the repo root, is not there, and an unreadable message passes.
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'pushd sub && git commit -F msg.txt'), NOTHING);
});

test('commit text: `cd -` is taken for a directory named `-`', () => {
  const jira = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM, 'msg.txt': MENTION } });
  assert.deepEqual(claude(COMMIT_TEXT, jira, 'git commit -F msg.txt'), refused(AUTOLINK_BOB));
  // CURRENT BEHAVIOUR (known drift, fixed in the shell-commands PR): `cd -` moves to `<cwd>/-`, where
  // msg.txt is not, so the message is unreadable and passes; commitDirs() would stay in the repo and read it.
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

test('comment attribution: the repo a gh comment goes to follows `cd`, not `pushd`', () => {
  const scoped = makeRepo(SCOPED);
  const personal = makeRepo(PERSONAL);
  assert.deepEqual(claude(ATTRIBUTION, personal, "gh pr comment 1 --body 'LGTM'"), NOTHING);
  assert.deepEqual(claude(ATTRIBUTION, personal, `cd ${scoped} && gh pr comment 1 --body 'LGTM'`), refused(UNATTRIBUTED));
  // CURRENT BEHAVIOUR (known drift, fixed in the shell-commands PR): `pushd` is not followed, so the
  // comment is taken for one on the personal repo and let through.
  assert.deepEqual(claude(ATTRIBUTION, personal, `pushd ${scoped} && gh pr comment 1 --body 'LGTM'`), NOTHING);
  assert.deepEqual(claude(ATTRIBUTION, scoped, "gh pr comment 1 --body-file - <<'EOF'\nLGTM\nEOF"), refused(UNATTRIBUTED));
  assert.deepEqual(claude(ATTRIBUTION, personal, "bash -c \"gh pr comment 1 -R xwiki/xwiki-platform --body 'LGTM'\""),
    refused(UNATTRIBUTED));
});

// ---- check-diff.mjs: commitDirs() --------------------------------------------------------------

test('commit diff: the repo a commit is read in follows `cd`, `pushd`, `git -C`, and skips `cd -`', () => {
  const clean = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM } });
  const dirty = makeRepo(SCOPED, { files: { 'pom.xml': JIRA_POM }, staged: { 'src/main/js/x.js': 'x();\n' } });
  const deny = refused(DIFF_LICENSE('src/main/js/x.js'));
  assert.deepEqual(claude(DIFF, clean, 'git commit -m x'), NOTHING);
  assert.deepEqual(claude(DIFF, clean, `cd ${dirty} && git commit -m x`), deny);
  assert.deepEqual(claude(DIFF, clean, `pushd ${dirty} && git commit -m x`), deny);
  assert.deepEqual(claude(DIFF, clean, `git -C ${dirty} commit -m x`), deny);
  assert.deepEqual(claude(DIFF, dirty, 'cd - && git commit -m x'), deny);
  // The trailer is read from a heredoc message.
  assert.deepEqual(claude(DIFF, dirty, "git commit -F - <<'EOF'\nXWIKI-1: x\n\nDiff-Check: skip\nEOF"), NOTHING);
  // CURRENT BEHAVIOUR (suspected bug: a commit inside `bash -c '…'` is read in the session's cwd, since
  // commitDirs() sees no simple `git commit`, so the `cd` inside the wrapper is lost and the dirty repo
  // goes unchecked. Claude Code's `if: Bash(git *)` does not even start the hook for it; Kimi Code and
  // opencode do).
  assert.deepEqual(claude(DIFF, clean, `bash -c 'cd ${dirty} && git commit -m x'`), NOTHING);
  assert.deepEqual(claude(DIFF, dirty, "bash -c 'git commit -m x'"), deny);
});

// ---- check-maven-install.mjs: installDirs() ---------------------------------------------------------

test('maven install: the repo an install builds follows `cd`, `pushd`, `-f`, and skips `cd -`', () => {
  const repo = makeRepo(SCOPED, { files: { 'pom.xml': `${LICENSE}<project><version>1.0-SNAPSHOT</version></project>\n`,
    'core/pom.xml': '<project/>\n' } });
  git(repo, 'checkout', '-q', '-b', 'feature-deploy-x');
  const elsewhere = tempDir('plain');
  const deny = refused(FEATURE_DEPLOY('feature-deploy-x', repo, '1.0-SNAPSHOT'));
  assert.deepEqual(claude(MAVEN, elsewhere, 'mvn install'), NOTHING);
  assert.deepEqual(claude(MAVEN, elsewhere, `cd ${repo}/core && mvn install`), deny);
  assert.deepEqual(claude(MAVEN, elsewhere, `pushd ${repo} && mvn install`), deny);
  assert.deepEqual(claude(MAVEN, elsewhere, `mvn -f ${repo}/core/pom.xml install`), deny);
  assert.deepEqual(claude(MAVEN, repo, 'cd - && mvn install'), deny);
  // CURRENT BEHAVIOUR (suspected bug: `cd -` is skipped rather than taken back to the previous directory,
  // so after `cd <repo> && cd -` the install is still read as the repo's, where a shell would be back in
  // the plain directory; the refusal errs on the safe side).
  assert.deepEqual(claude(MAVEN, elsewhere, `cd ${repo} && cd - && mvn install`), deny);
  // CURRENT BEHAVIOUR (suspected bug: an install inside `bash -c "…"` is not seen at all, the quoted script
  // being one token, unlike the commit/PR text and attribution guards, which parse sh -c wrappers).
  assert.deepEqual(claude(MAVEN, elsewhere, `bash -c "cd ${repo} && mvn install"`), NOTHING);
});
