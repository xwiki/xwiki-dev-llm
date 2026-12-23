# A check instead of a KB rule

Read by `xwiki-knowledge` (SKILL.md, *EXTEND*, the *Not checkable* gate item) when a rule could be
verified by a tool. A check stops the mistake for everybody, LLM user or not; a KB rule only helps the
sessions that read it.

## Is it checkable, and worth a check?

- **Checkable:** a tool can decide it without knowing the author's intent, from the files, the commits, a
  wiki page or a running test, with false positives rare enough for a justified suppression. A warning
  that can be dismissed tolerates more of them than a failing build. Split a rule that is only partly
  checkable: the check takes that part, the KB keeps the judgment part.
- **Worth it:** the mistake is still being made, or is serious when it happens. Count it in today's code
  **and** in the history: a mistake repaired after each occurrence leaves nothing to find in the code.
  Otherwise propose no check; the *Needed* item decides on the KB entry.
- **Most of the code breaks it:** ask whether the rule still holds before writing a check for it.
- **A better default** that makes the mistake impossible beats a check.

## Which tool

First look whether a check already enforces it, on the default branch, and what that check really covers:
the kinds of files and elements, test code, the Docker test modules (which SonarCloud and the pull request
build skip), the modules that skip Checkstyle. Extending it is the commonest answer. Otherwise take the
first of these that can see the mistake:

1. **The Maven build**, the preferred home: a developer sees the problem before pushing, and Jenkins runs the
   same build. In xwiki-commons, `xwiki-commons-tools`: Checkstyle for what one Java file shows
   (`MatchXpath` often saves writing a class), Spoon for what needs types, the Enforcer rules for POMs, the
   XAR plugin's `xar:verify` for wiki pages. A check can also compare with the last release, as Revapi
   does. For Node modules, the shared ESLint configuration
   (`tool-eslintconfig` in xwiki-platform). For contrib only, the POMs of `xwiki-contrib/parent`. No shared
   check reads the content of `.vm` files, nor the code inside JSX and SSX objects: count that in the effort.
2. **The test frameworks**, for what only a running test shows: the JUnit extensions of
   `xwiki-commons-tool-test`, and `LogCaptureValidator` in xwiki-platform for the Docker tests. The upgrade
   tests show what goes wrong only when coming from an older release. Maven runs them all.
3. **SonarCloud** — a rule to activate in the "XWiki Java" profile; an active one already fails a pull
   request that breaks it.
4. **A GitHub workflow** of `xwiki/.github`, only for what Maven cannot see: a commit message, or
   several branches at once.

A rule Maven can check never lives only in a workflow: a direct push bypasses the pull request ones, and the
developer learns of it after pushing. To report a Maven check on the pull request too, have the workflow run
it (the quality one skips the Enforcer, Spoon and Revapi).

A documentation page of xwiki.org has its own checker: a `DocumentationCheck` of
`xwiki-contrib/documentation`. A plugin hook is the fallback, for what none of these sees: it protects only
LLM users.

## Getting it in

- A new check that can fail the build is a forum proposal first, even for a rule dev.xwiki.org already states;
  only the developer decides to skip it. Making an existing check cover what its rule already says (a kind of
  element it misses) is a bug fix: no forum post.
- Violations already in the code: fix them before the check lands when the fix is mechanical, otherwise
  exclude those files explicitly, so that new code is checked from the first day.
- **A security rule:** triage the existing violations privately first. A check, its exclusions, its CI log
  and its forum topic are public, and would point to the ones not fixed yet.
- Propose the check to the developer; creating its issue needs their go.

## The KB text

- **No check yet:** the rule stays out, unless the check's issue exists; it may then enter as a stopgap
  whose sentence ends with the marker `(check: XCOMMONS-1234)`, the check's issue: the weekly
  consolidation routine finds it by that.
- **Check in place** on `master` and the supported LTS branches (for a documentation page, installed on
  xwiki.org; for SonarCloud, active in the profile; for contrib only, in a released parent POM): remove the text. A contrib extension on an older parent POM is no reason to keep it.
- **One line stays** when learning the rule from a failed check means redoing the design, when the failure
  message cannot say how to fix it, or when the check comes too late to undo the mistake (a pushed commit
  message). It states the convention, never which tool checks it.
- **The check contradicts the KB:** settle which one is right, then fix the other.
