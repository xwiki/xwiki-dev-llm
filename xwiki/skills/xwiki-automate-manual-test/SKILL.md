---
name: xwiki-automate-manual-test
description: Automate one manual test from test.xwiki.org as a Docker functional test (@UITest), or finalize one whose PR is merged. Use when asked to automate, convert or replace a test.xwiki.org manual test, or to work a testneeded XWIKI issue pointing to one; and, after merge, to mark that manual test Automated or finalize its automation. Input is the manual test page (reference or URL) or the issue key. Run by a QA tester who need not know Java, it checks the code for an existing test first, writes or extends the IT, proves it can fail and opens a PR with a step-by-step coverage table the tester ticks, plus a blind cross-check; the developer's finalize mode records the status on test.xwiki.org and closes the issue. Writes nothing to test.xwiki.org or JIRA without approval of the exact text. For running manual tests by hand use xwiki-manual-test; for test-writing rules xwiki-test-guidelines; for converting old Selenium ITs xwiki-convert-tests-docker; for backporting the test xwiki-backport-testneeded.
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
- **`Automated` means every step and expected result is covered.** A partial automation keeps
  `Needs Automated Test`, with the steps still uncovered in its notes.
- **One manual test per run.** A list is that many runs, each with its own PR.

## Mode 1 — Automate

### 1. Read the manual test and its records

Resolve the input to both the test page and its testneeded issue: from a page, its status object's
`jira` field, else a JIRA search for the page's name or URL with label `testneeded`; from an issue,
the test.xwiki.org link in its description or links. Read the page over REST: the content (the
steps), `QA.TestClass` (`expectedResult`, `userType`, `wikiType`, `deprecated`) and any
`QA.AutomatedTestStatusClass`. Save them under the work directory, in
`<work>/<repo>/<date>-<page-slug>/`; they are the reference every later step quotes.

**Stop and report** — with the record's links and notes — when the test is `deprecated`, or its status
is already `Automated` or `Not Automatable`. Go on only if the user says the record is wrong.

### 2. The issue

The commit needs the issue key. With no testneeded issue, draft one following
`kb/testing/manual-tests.md` (Task, `Development Issues only`, label `testneeded`, the manual test
link, the browsers / databases / servlet containers it must run on) and file it only on approval. The
team normally decides to automate in the weekly Matrix discussion: say so when drafting, and link
that discussion if the user has it. Assign the issue to the user once work starts.

### 3. Is it already automated?

Most manual tests have no status object, and the deprecated fields are often wrong, so neither says a
test is not automated. **Search the code** — the feature's `*-test-docker` ITs first, then other
functional and unit tests — for the scenario: the pages, actions and assertions the steps describe.

- **Fully covered** by existing tests on master: no code and no PR. Build the coverage table and run
  the cross-check (step 6) against those tests, show both to the user, and on approval record the
  status as in finalize step 2, linking the issue and closing it as a duplicate of the existing tests.
- **Partly covered**: extend the test that covers it with the missing steps.
- **Not covered**: write it (step 4).

**Not automatable** (needs a real mail server, an external service, a human visual judgment the
framework cannot assert, …): stop without code, explain why in plain words, and propose a status
object `Not Automatable` with that reason in `notes`, plus a comment on the issue (and closing it as
Won't Fix if the user agrees).

### 4. Write the test

Load **xwiki-test-guidelines** first. Work on `master` of the repo that owns the feature; if it is
not the current repo, stop and tell the user which one it is. Then:

- **Place it in the feature's existing Docker `@UITest` class** in its `*-test-docker` module, as new
  `@Test`/`@Order` methods or an extension of an existing one, reusing its page objects and adding
  the missing ones to `*-test-pageobjects`. A new IT class only when the feature has none.
- **Cover the intent, not each click.** Every meaningful step and every expected result gets an
  assertion; setup the manual test does by hand (creating pages, users, rights) is done through
  `TestUtils`/REST when that is not what the test is about.
- **Make the mapping readable in the code**: the method's Javadoc links the manual test page, and a
  short `// Step N: …` comment marks where each manual step is done, numbered as on test.xwiki.org.
- Steps you cannot cover are kept as a list, with the reason, for the table.

### 5. Prove it

The QA tester may have no Java toolchain: let **xwiki-build** check and set up the JDK the pom asks
for, Docker and Maven before the first run, and explain any missing piece to the user rather than
working around it.

1. **Green**: run the test on the default Docker configuration until it passes. A flicker is not
   green: rerun it.
2. **It can fail**: break the behaviour one key assertion checks — its target or its expected value —
   run again, confirm it fails on that assertion, and revert. A test that cannot fail replaces
   nothing.

The other configurations the issue names are left to the CI matrix; say so in the PR.

### 6. Coverage table and blind cross-check

Build the table that goes in the PR body: one row per manual step and per expected result, the text
**quoted** from test.xwiki.org, then the test method with a link to its lines, then **what the
assertion checks in plain words** ("checks the page shows the title *Foo*"), or **NOT COVERED** and
why. Each row starts with an unticked checkbox (`- [ ]` list or a table column) for the QA tester.

Then spawn a **cross-check sub-agent** that gets only the saved manual test (step 1) and the test code
— never your table nor your reasoning — and builds its own mapping. Compare: fix the test where it
found a real gap, correct the table where it was wrong, and list every disagreement left in the PR
under the table. Do not ask it to confirm your table: handed the answer, it agrees.

### 7. PR and handoff

Commit and open the PR with **xwiki-pull-request** (summary line = the issue key + the issue's title,
verbatim; assign the PR to the user). The PR body carries a **Manual test automation** section:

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
4. **Offer the backports** with **xwiki-backport-testneeded**.
