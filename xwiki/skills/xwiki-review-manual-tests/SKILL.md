---
name: xwiki-review-manual-tests
description: Review test.xwiki.org manual tests for automated coverage and record the outcome of each. Use when asked to review, audit or triage which manual tests are already automated - one test or a list, the next slice of the unreviewed backlog (most-run first), or the tests added or changed since their last review - and to file the testneeded issues for the gaps. Per test, it marks it Automated with the covering tests, files or extends a testneeded issue (XWIKI or a contrib tracker), proposes it as obsolete when its feature is gone, or skips it; deep code checks over master, a blind verifier, then one preview per batch, and nothing written to JIRA or test.xwiki.org before approval. Not for writing the test itself - "automate this manual test" or working one testneeded issue is xwiki-automate-manual-test, which takes the issues filed here as input; for running manual tests by hand use xwiki-manual-test; for test-writing rules use xwiki-test-guidelines.
---

# Review the automated coverage of manual tests

## What this is for

The QA team runs every manual test of test.xwiki.org at each release until an automated test replaces it or it is retired. The deliverable is one verified, recorded outcome per reviewed test:

- **Covered**: its status object says `Automated` and links the covering test methods; an open testneeded issue for it is closed with the proof.
- **Gap**: a testneeded issue asks for the missing part (new, or an open one extended), and the status object says `Needs Automated Test` with that issue.
- **Not automatable**: `Not Automatable`, with the reason.
- **Obsolete**: proposed to the QA team for deprecation, naming the removed feature.
- **Skipped**: deprecated, or already reviewed and unchanged.

Every reviewed test also gets the review marker in its status object's notes. Writing the automated tests is out of scope: the report lists the issues filed, which are the input of xwiki-automate-manual-test.

The rules live in the KB; read them before the first batch, the checker and verifier agents read them too: `kb/testing/test-value.md` (what counts as covered, variants and fixture-only differences, the proof a closing needs, the cheapest level), `kb/testing/manual-tests.md` (the data model, the status object and the review marker, matching a test to its issue by exact URL, contrib applications, deprecation) and `kb/servers/jira.md` (the fields of a testneeded issue, the wiki-markup gotchas).

## Never

- **Write nothing to JIRA or test.xwiki.org before the user approves the batch's preview**, and write only through `tools/apply.mjs` with the approved hash: a public record built on a wrong verdict is what this skill exists to avoid, and the hash guarantees what is written is what was read.
- **Obsolete only when the feature the test checks is gone**: removed from the code, or deprecated and removed from XWiki Standard by a forum vote carried out, even if its code still sits in a legacy module (Message Stream; check the forum when a feature is deprecated). Such a test gets no testneeded issue; name the feature and what removed it (commit, version or vote), as a proposal the QA team confirms. "Not worth automating" and "it checks stock third-party code" never retire a manual test: QA would stop checking something nobody automated. A stale expected result is flagged for the QA team to update, and the coverage of the test's intent is judged anyway.
- **Covered needs the proof `kb/testing/test-value.md` asks for**, and its rules on fixture-only differences and on user-type or wiki variants decide what is a gap: a variant is extended, never a reason to close. The plan carries the proof and the preview shows it.
- **No first-pass verdict reaches the preview unverified** (step 4): first passes over-claim coverage and obsolescence, so the tools refuse an `Automated`, `Not Automatable`, obsolete or close item without the verifier's agreement.
- **Never print a secret**: the tools read `JIRA_API_TOKEN` and `~/.xwiki-credentials` themselves (`docs/setup.md`); never echo, cat or source either.
- **On demand only**: never schedule a run.

## 1. Batch directory and baseline

Create `<work dir>/xwiki-platform/<date>-review-manual-tests-<slug>/` and tell the user its path once. Check out fresh master clones there, in `code/`: xwiki-platform, xwiki-commons and xwiki-rendering (`git clone --filter=blob:none`: `git log` can date a removal and old commits stay readable to re-pin links), plus each xwiki-contrib repository a test needs, when it needs it. Record each `<repo> <full sha>` in `code-shas.txt`: every GitHub link written in the batch is pinned to these commits (the plan carries them and the preview rejects any other), and the review marker carries the platform one. A reused checkout is updated to `origin/master` and recorded again.

## 2. Select

The tools are in this skill's `tools/` directory (Node, built-ins only); `select.mjs` is read-only:

```
node <skill>/tools/select.mjs --out <batch> --tests <ref or URL>...    # or --tests-file <file>
node <skill>/tools/select.mjs --out <batch> --backlog [N]             # next N unreviewed, most runs on the last 3 majors first (N=50)
node <skill>/tools/select.mjs --out <batch> --incremental [--since D] [--limit N]
```

It writes `candidates.json` (each test's steps, expected result, user and wiki type, status object, open and closed testneeded issues linking its exact URL), `skipped.json` with the reasons, and `testneeded.json`. The backlog takes only the tests run on the last three majors, most runs first: one QA no longer runs is not worth build time (name it with `--tests` to review it). It skips deprecated tests, reviewed ones, ones with an `Automated` or `Not Automatable` status recorded before these reviews, and ones an open issue already covers. Incremental takes the reviewed tests edited after the review's own write, then the never-reviewed tests created since `--since` (default: the oldest marker), with the same skips. Tests the user named are all reviewed, except a deprecated or missing page; show their prior records. Show the counts and the skip reasons before checking.

## 3. Check

Split `candidates.json` into files of about ten tests and give each to a fresh checker agent with `references/checker-brief.md`, the absolute paths of its batch file, `testneeded.json`, `code/`, `code-shas.txt`, the KB files it names and `references/drafting.md`, and its output file. Run fewer than ten agents at a time; a larger batch runs in waves. Each checker does the deep coverage search, the fixture and variant checks, the obsolete and stale checks, the value and cheapest level of each gap, the matching with open issues, and drafts the new issue texts.

Read only their replies and output files. Re-run an entry that is not high confidence with the uncertainty in the brief.

## 4. Verify

Every claim that would stop or retire a manual test goes to fresh verifier agents with `references/verifier-brief.md`: each `FULLY_COVERED`, `NOT_AUTOMATABLE` and `OBSOLETE` verdict (contrib ones included) and each proposed close; about ten claims per agent, fewer than ten agents at a time. Give them the manual test and the claim only, never the checker's reasoning, so they judge the code rather than the argument. Where a verifier disagrees, the outcome becomes the gap it names (an issue, `Needs Automated Test`) and the plan's `disagreements` keeps both views, which the preview shows first for the user to settle.

## 5. Build the plan

```
node <skill>/tools/build-plan.mjs <batch> --checks <checker outputs> --verify <verifier outputs>
```

It writes `plan.json` (format and texts: `references/drafting.md`): one issue per `mergeGroup`, one rewrite per extended issue from its live JIRA text, its links re-pinned to `code-shas.txt` (its added sections moved to comments when it would exceed JIRA's length limit), comments, and each outcome's status object. It writes nothing and says why when judgment is missing: put each project's Affects Version and components, and one summary for an issue several tests extend, in `<batch>/plan-overrides.json` (`{"fields": {"XWIKI": {"affects", "components"}}, "summaries": {"<key>": "…"}}`); redo a merge group's differing drafts; re-check a test the verifier disagreed with, the verifier's missing parts in the brief, its output last. Pin each link it cannot re-pin in the overrides' `pins` (`{"<old link>": "<new link>"}`).

## 6. Preview and approval

```
node <skill>/tools/preview.mjs <batch>/plan.json
```

It escapes the JIRA texts, validates the plan, render-checks every text through JIRA, checks each rewrite's original is still live, computes every status object from the live one, and writes `PREVIEW.md` with the plan's hash (and `PREVIEW.json`, which apply checks). Fix every problem it lists and run it again, a text at its source (the checker output, then step 5 again): apply refuses a plan previewed with problems. Then give the user that one file for the whole batch, with the counts per outcome and the verifier disagreements first, and ask for approval of the hash. A change after approval means a new preview and a new approval.

## 7. Apply

```
node <skill>/tools/apply.mjs <batch>/plan.json --approved <hash>            # dry run
node <skill>/tools/apply.mjs <batch>/plan.json --approved <hash> --write
```

It writes the JIRA items first (created keys feed the status objects), then the status objects, reading each write back (JIRA texts rendered). It is idempotent and resumable through `apply.log.json`: after a failure, fix the cause and run the same command again; a write is never retried blindly, the next run checks the live state first. An item it refuses (an issue edited since the preview, an open issue already linking a test to create) goes back to step 5, in a new plan and preview.

## 8. Report

Tell the user, in a few lines: the counts per outcome; the issues filed or extended, as the list to hand to xwiki-automate-manual-test; for the QA team, the obsolete proposals and the stale expected results; the contrib trackers written to; anything left unapplied and why.
