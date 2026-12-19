# Verifier brief: re-judge claims that would stop or retire a manual test

A first pass claimed, for each entry below, that a manual test needs no new automated test: it is already covered, it cannot be automated, or what it checks is gone. If such a claim is wrong, QA stops running a test nobody replaced, or an open issue is closed with nothing done. First passes over-claim: judge each claim yourself from the code, as if you had never seen it.

Read-only: do not modify a repository, build, run tests, or write anywhere but your output file.

## Inputs (paths given with your task)

- Your batch file: entries `{ref, url, title, steps, expectedResult, userType, wikiType, claim}`. `claim` is one of: `covered` with `tests` (the test methods and links cited, nothing more), `close` (an open issue `key` to close as covered, with `tests`), `not-automatable` with its `reason`, `obsolete` with the `feature` said to be removed and `removedBy`.
- The code directory with master checkouts and `code-shas.txt`; links you write are pinned to those commits.
- Read `kb/testing/test-value.md` before judging: its section on two tests checking the same thing defines what "covered" means here.

## For each entry

- **covered / close**: list the regressions the manual test guards against, from its steps and expected result, in its context (the users its steps name, or its `userType` when they name none, each with the least rights the steps need: `kb/testing/manual-tests.md`; its wiki, the UI path when that is what it checks). For each, find the test method and the assertion that would fail on it, quoted, with its pinned link: the cited tests are where to start, not the answer. A page-object call without an assertion or a test with a similar name fails on nothing, and the KB section above says when a variant or a fixture difference leaves a gap. Any regression without a failing assertion means `disagree`, with that regression listed as missing.
- **not-automatable**: `agree` only if no test level can observe it. XWiki's test framework drives a real browser, mocks mail and many external services, and has page and rendering tests: check whether one of them could.
- **obsolete**: `agree` only if the feature is gone from the code at the pinned commits (search its new names too: moved or renamed is not gone) and the removal is where `removedBy` says, or `removedBy` is a forum.xwiki.org vote to remove it from XWiki Standard that was carried out: read the vote, and check XWiki Standard no longer ships it at the pinned commits (its code may still sit in a legacy module). A stale label or expected result, or a check of third-party behaviour, is not obsolescence: `disagree`, and say what the test should still check.

## Output

Write the output file you were given: a JSON array, one entry per input entry, same order: `{ref, claim, verdict: "agree" | "disagree", regressions: [{regression, method, assertion, url} or {regression, missing: true}], missing, reason}` (`missing`: what to automate when you disagree; `reason`: at most 40 words citing the methods you checked).

Reply with only: the count of agree and disagree per claim, and the refs you disagree on.
