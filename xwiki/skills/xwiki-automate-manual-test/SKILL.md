---
name: xwiki-automate-manual-test
description: Automate one manual test from test.xwiki.org as a Docker functional test (@UITest), or finalize one whose PR is merged. Use when asked to automate, convert or replace a test.xwiki.org manual test, or to work a testneeded XWIKI issue pointing to one; and, after merge, to mark that manual test Automated. To audit which manual tests are covered use xwiki-review-manual-tests instead. Input is the manual test page or the issue key. For a QA tester who need not know Java, it checks the code for an existing test first, writes or extends the IT, proves it can fail and opens a PR with a coverage table the tester ticks, plus a blind cross-check; finalize records the status on test.xwiki.org and closes the issue. Writes nothing to test.xwiki.org or JIRA without approval of the exact text. For running manual tests by hand use xwiki-manual-test; for test-writing rules xwiki-test-guidelines; for converting old Selenium ITs xwiki-convert-tests-docker; for backporting the test xwiki-backport-testneeded.
---

# Automate a test.xwiki.org manual test

## What this is for

A manual test is run by hand at every release. Once an automated test does the same thing, CI runs it
on every build and the manual test can stop being run. The deliverable is that replacement **and the
evidence that it is complete**: a reviewer who did not write it must be able to see, step by step,
that each step and expected result of the manual test is checked — or explicitly not.

Two people use this skill, in two modes:

- **Automate** — a manual QA tester, who may not be a Java developer: from the manual test to an open
  PR whose coverage table they tick.
- **Finalize** — the developer who reviewed and merged the PR: records the automation on
  test.xwiki.org, closes the issue, offers the backports.

Pick the mode from the request; a merged PR or "mark it automated" means finalize. Nothing is kept on
one person's machine for the other: everything the developer needs is in the PR body and on the
testneeded issue.

Related skills: **xwiki-test-guidelines** (load it before writing the test — its rules are not
repeated here), **xwiki-build** (JDK, Docker, Maven), **xwiki-jira**, **xwiki-rest-api** (reads and
writes on test.xwiki.org, credentials), **xwiki-pull-request**, **xwiki-backport-testneeded**. The data
model of a manual test and its automation status is `kb/testing/manual-tests.md` — read it first.

## Never, whatever the mode

- **Write nothing to test.xwiki.org or JIRA without the user's OK on the exact text** (status object
  fields, issue description, comment, transition). Show it, then write it.
- **Never fill `QA.TestClass.automated` or `automatedLinkSourceCode`**: deprecated. Automation is
  recorded only in the `QA.AutomatedTestStatusClass` object.
- **`Automated` means every step and expected result is covered** — tested, or ADAPTED (step 6) with
  the QA tester's agreement. A partial automation keeps `Needs Automated Test`, with the steps still
  uncovered in its notes.
- **One manual test per run.** A list is that many runs, each with its own PR.

## Mode 1 — Automate

### 1. Read the manual test and its records

Resolve the input to both the test page and its testneeded issue: from a page, its status object's
`jira` field, else a JIRA search for the page's exact URL, never its name (`kb/testing/manual-tests.md`), with label `testneeded`; from an issue,
the test.xwiki.org link in its description or links. Read the page over REST (URLs in
`kb/testing/manual-tests.md`): the content (the steps), `QA.TestClass` (`expectedResult`, `userType`,
`wikiType`, `deprecated`) and any `QA.AutomatedTestStatusClass`. Save them in a directory of the work
directory named after the page; they are the reference every later step quotes.

**The issue and the manual test are leads, not specifications.** An issue often carries a coverage
analysis (existing tests, what is missing, where to put it): start from it, but verify each claim on
master. A vague `expectedResult` ("shows only minor/major versions") is settled by reading the
production code, not by guessing.

**Stop and report** — with the record's links and notes — when the test is `deprecated`, or its status
is already `Automated` or `Not Automatable`. Go on only if the user says the record is wrong.

### 2. The issue

The commit needs the issue key. With no testneeded issue, draft one following
`kb/servers/jira.md` ("`testneeded` issues": fields, placeholder Affects Version, description) and
`kb/testing/manual-tests.md` (the browsers / databases / servlet containers it must run on), and file it only on approval. The
team normally decides to automate in the weekly Matrix discussion: say so when drafting, and link
that discussion if the user has it. Assign the issue to the user once work starts.

### 3. Is it already automated?

Most manual tests have no status object, and the deprecated fields are often wrong, so neither says a
test is not automated. **Search the code** — the feature's `*-test-docker` ITs first, then other
functional and unit tests — for the scenario: the pages, actions and assertions the steps describe.

- **Fully covered** by existing tests on master: no code and no PR. Build the coverage table and run
  the cross-check (step 6) against those tests, show both to the user, and on approval record the
  status as in finalize step 2, linking the issue and closing it as a duplicate of the existing tests, with the proof `kb/testing/test-value.md` ("When two tests check the same thing") requires.
- **Partly covered**: add the missing steps next to the test that covers the rest. If that method is
  already the recorded automation of *another* manual test, add a new method instead of growing it:
  one method mixing two manual tests breaks both mappings.
- **Not covered**: write it (step 4).

**Not automatable** (needs a real mail server, an external service, a human visual judgment the
framework cannot assert, …): stop without code, explain why in plain words, and propose a status
object `Not Automatable` with that reason in `notes`, plus a comment on the issue (and closing it as
Won't Fix if the user agrees).

### 4. Write the test

Load **xwiki-test-guidelines** first. Work on a new branch from `master` of the repo that owns the
feature; if it is not the current repo, stop and tell the user which one it is. Then:

- **Place it in the feature's existing Docker `@UITest` class** in its `*-test-docker` module, as new
  `@Test`/`@Order` methods or an extension of an existing one, reusing its page objects and adding
  the missing ones to `*-test-pageobjects`. A new IT class only when the feature has none. A check a cheaper level catches as well goes there instead (`kb/testing/test-value.md`, "Choosing a level for a functional check").
- **Cover the intent, not each click.** Every meaningful step and every expected result gets an
  assertion; setup the manual test does by hand (creating pages, users, rights) is done through
  `TestUtils`/REST when that is not what the test is about.
- **Run it as the users the steps name** (not superadmin when they say admin; who, from steps and
  `userType`: `kb/testing/manual-tests.md`), or list the difference as a gap.
- **The method's Javadoc is the scenario**, read without the manual test (deleted once automated):
  the behaviour it guarantees, an `<ol>` of the steps as the test does them, the manual test as
  `@see`. Code comments say why, not which step.
- Steps you cannot cover are kept as a list, with the reason, for the table.

### 5. Prove it

The QA tester may have no Java toolchain: let **xwiki-build** check and set up the JDK the pom asks
for, Docker and Maven before the first run, and explain any missing piece to the user rather than
working around it.

1. **Green**: run the test until it passes, and judge the result as `kb/testing/running-docker-its.md`
   says (which engine to use, the method's `Tests run:` line, a cache-restored run, a `beforeAll`
   failure being no evidence). A flicker is not green: rerun it. A build failure in a check the change
   does not touch is pre-existing: confirm it on master and report it rather than fix it here.
2. **It can fail**: change what the test does or sends — skip the key action, alter the input or the
   expected value — so that one key assertion must fail; run, confirm it fails on that assertion,
   revert, and run green again. Do not break production code for this: it means rebuilding the WAR
   and installing a broken snapshot in the shared `~/.m2`. A test that cannot fail replaces nothing.

The other configurations the issue names are left to the CI matrix; say so in the PR.

### 6. Coverage table and blind cross-check

Build the coverage list that goes in the PR body — a `- [ ]` task list, the only checkboxes GitHub
lets a reader tick: one item per manual step and per expected result, the text **quoted** from
test.xwiki.org, plus one item for the users the test runs as, then the test method with a link
to its lines, then a verdict:

- **what the assertion checks, in plain words** ("checks the page shows the title *Foo*");
- **ADAPTED** — the step is not done literally: setup done through `TestUtils`, or a step a test
  cannot do as written (the Home page of a full wiki, a download replayed instead of read from disk) — with what the test does instead and why
  it keeps the step's intent; it counts as covered once the QA tester ticks it;
- **NOT COVERED** and why.

Build the line links last, pinned to the commit you push: they resolve once it is on GitHub.

Then spawn a **cross-check sub-agent** that gets only the saved manual test (step 1) and the test code
— never your table nor your reasoning — and builds its own mapping. Compare: fix the test where it
found a real gap, correct the table where it was wrong, and list every disagreement left in the PR
under the table. Do not ask it to confirm your table: handed the answer, it agrees.

### 7. PR and handoff

Load **xwiki-pull-request** and open the PR through it, its label rules included (summary line = the
issue key + the issue's title, verbatim; assign the PR to the user): a `backport stable-<x>` label for
each supported branch the test must also run on (xwiki-backport decides which), so the bot opens the
cherry-pick PRs at merge. A test tool the PR adds — a page object, a fixture helper — needs its
`@since` adjusted per branch, which the cherry-pick does not do: say so in the PR. The PR body carries a **Manual test automation** section:

- the manual test link and the testneeded issue;
- the coverage table, then the cross-check's disagreements, if any;
- the configurations left to CI;
- the status to record after merge: `Automated`, or `Needs Automated Test` with the uncovered steps.

Then, on approval: a comment on the issue linking the PR, and — only if the page has no status object
yet — one with `status` `Needs Automated Test` and `jira` set. Tell the user what is theirs now: tick
each row in the PR after checking it against the manual test, and leave the code review to the
developer.

## Mode 2 — Finalize (developer, after merge)

Input: the merged PR or the issue key. Read everything from the PR body and the issue; do not trust
anything the conversation does not show.

1. **Check** the PR is merged, every row of the coverage table is ticked, and CI ran the new test
   green on the merged branch (a functional test is done once CI proves it,
   `kb/testing/strategy.md`). An unticked row: ask the developer to get the QA tester's sign-off
   first.
2. **Propose** the status object: `status` `Automated` only when no row is NOT COVERED (else
   `Needs Automated Test` with the uncovered steps in `notes`), `jira` the issue, `tests` the GitHub
   links to the test methods **pinned to the merge commit** (a `master` link drifts as the file
   changes), `notes` with the PR link. Write it over REST on approval, then reread the page to check it.
3. **Close the issue** as Fixed with the merged version, on approval — or leave it open when the
   status stays `Needs Automated Test`.
4. **Check the backports**: each `backport` label has its cherry-pick PR, and every test tool the
   change adds carries the per-branch `@since` lines (xwiki-backport-testneeded's `@since` section),
   on master too. Where a label is missing or the bot failed, run **xwiki-backport-testneeded**.
