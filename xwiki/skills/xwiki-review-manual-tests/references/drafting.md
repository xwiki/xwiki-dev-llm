# Drafting the batch: JIRA texts and the plan

Every text below is public once applied. JIRA texts are wiki markup, not Markdown: `kb/servers/jira.md` ("Wiki-markup gotchas") has the rules, and `tools/preview.mjs` escapes XWiki macros in monospace, `[[link]]` syntax and bracketed words, then render-checks every text. Issue keys stay bare text; links to tests are `[Class#method|<pinned GitHub link>]`, pinned to the commits of `code-shas.txt` (the preview rejects any other). No personal names and no history of the review: say what is covered, what is missing and why.

Describe an asserted value in words ("the three lines one, two and three", "the image syntax with a height of 50"): never quote a Java string literal with escapes (`\n`, `\"`) or wiki verbatim syntax (`{{{ }}}`), which JIRA shows as stray backslashes and braces that the preview reports. This holds for a proof's quoted assertion too: give the call, the value in words.

A manual test's title appears without decorations such as `[Since XWiki 12.6]` or `[Deprecated]`, in summaries and in link labels alike: brackets in a label break the link.

## A new issue

Fields are those of `kb/servers/jira.md` ("`testneeded` issues"), its Affects Version placeholder verified as that file says; in a contrib tracker, the project's own components (if any) and an Affects Version it has.

Summary: `Add automated test for "<title>"`; a merged group: `Add automated tests for "<A>", "<B>" and "<C>"` (at most 255 characters, else a summary naming the shared feature).

Description:

```
The manual test is here: [<title>|<manual test URL>]

h3. Existing automated coverage
* [<Class#method>|<pinned link>]: <what it asserts>
(or "None found." and one line on what was searched)

h3. Missing automated coverage
* <step or assertion to automate>

Suggested location: {{<class to extend, or module>}} (<level>)

Configurations: <the browsers, databases or servlet containers it must run on, or "any">

*Value: <High|Medium|Low>* — <value reason>

_Found by reviewing the manual test's automation coverage against xwiki-platform master (<short sha>)._
```

A merged group starts with `The manual tests are here:` and one bullet per test, says they share their missing coverage, and gives each test an `h4.` heading under "Missing automated coverage". A gap a closed issue already asked for cites that issue. A stale expected result is not part of the issue: it goes to the QA team (below).

## Extending an open issue

- **Rewrite** (`rewrite` in the plan) when the scope grows: another manual test or a new missing part. Keep everything the issue already asks for, add the new test to the links (`The manual test is here:` becomes a list) and its missing parts as an `h4.` section before `Suggested location:`, and widen the summary to cover both. Several tests extending one issue need one summary covering them all. The plan carries the original summary and description read live from JIRA; the preview shows both versions.
- **Comment** when it only adds detail to what the issue already covers: `This also covers the manual test [<title>|<URL>].` followed by the additional checks.

JIRA refuses a description or comment over 32,767 characters (`kb/servers/jira.md`). A rewrite that would exceed it keeps the added links in the description, ends it with `The missing automated coverage of each manual test added to this issue is in the comment below.` (`comments` when several) and puts the added `h4.` sections in comments titled `h3. Missing automated coverage of the added manual tests`, each under the limit; `tools/build-plan.mjs` does it, and skips a section already in one of the issue's comments when rebuilding.

A rewrite's original keeps links pinned to an earlier commit: each one moves to the batch's commit, to the line identical to the one it pointed at, and is fixed by hand when that line changed or is no longer unique.

## Closing an open issue

- **Covered**, after the verifier agreed: the resolution follows `kb/servers/jira.md` ("Resolving / closing an issue"); an issue filed while the covering test already existed was filed by mistake, `Invalid`. The comment carries the proof `kb/testing/test-value.md` requires: one bullet per regression, `<regression> -> [<Class#method>|<pinned link>]: <assertion, its call with a string value in words>`, then why any remaining difference does not matter (the checker's `close.note`).
- **Obsolete test**: `Won't Fix`, naming the removed feature, only once the QA team confirmed the obsolescence (`qaConfirmed: true`); until then the issue stays open.

apply.mjs assigns the closed issue to the user and sets the documentation fields the project has to `N/A`, as closing requires.

## The status object of each reviewed test

The marker line is added by the tools; the plan gives the rest:

- **covered**: `status` `Automated`, `tests` the pinned link of each covering method, `jira` the issue closed if any, plus the `proof` and the `verifier` verdict.
- **gap**: `status` `Needs Automated Test`, `jira` the new issue (`@<plan id>`) or the extended one.
- **not automatable**: `status` `Not Automatable`, `notes` the reason, plus the `verifier` verdict.
- **obsolete**: no `status` (the current one stays), `notes`: `Proposed as obsolete: <feature> was removed by <commit, version or forum vote>; to be confirmed by the QA team, who then deprecate the test.`, plus the `verifier` verdict. Once the user reports that the QA team agreed, a later plan sets `deprecate: true` and `qaConfirmed: true`.
- **stale expected result**, with any outcome: a `notes` line `Expected result to update by the QA team: <what changed>.`

## The plan

`plan.json` in the batch directory, the only input of `tools/preview.mjs` and `tools/apply.mjs`, written by `tools/build-plan.mjs` from the checker and verifier outputs (it applies every rule above that needs no judgment):

```json
{
  "review": {"date": "YYYY-MM-DD", "platformSha": "<full xwiki-platform SHA>",
    "shas": {"xwiki-platform": "<sha>", "xwiki-commons": "<sha>", "xwiki-rendering": "<sha>", "<contrib repo>": "<sha>"}},
  "disagreements": [{"ref": "<test ref>", "checker": "<its claim>", "verifier": "<its verdict and what is missing>"}],
  "jira": [
    {"id": "n1", "action": "create", "project": "XWIKI", "summary": "…", "description": "…", "affects": "<version>", "components": ["…"], "refs": ["<test ref>"]},
    {"id": "e1", "action": "rewrite", "key": "XWIKI-…", "original": {"summary": "…", "description": "…"}, "summary": "…", "description": "…", "refs": ["…"]},
    {"id": "c1", "action": "comment", "key": "XWIKI-…", "body": "…", "refs": ["…"]},
    {"id": "x1", "action": "close", "key": "XWIKI-…", "resolution": "Invalid", "body": "…", "proof": [], "verifier": {"verdict": "agree", "reason": "…"}}
  ],
  "status": [
    {"ref": "<test ref>", "status": "Automated", "tests": ["<pinned link>"], "proof": [{"regression": "…", "method": "Class#method", "assertion": "…", "url": "<pinned link>"}], "verifier": {"verdict": "agree", "reason": "…"}},
    {"ref": "<test ref>", "status": "Needs Automated Test", "jira": ["@n1"], "notes": []}
  ]
}
```

`jira` entries of a status item are issue keys or `@<id>` of a `create` in the same plan. A test is filed by one `create` at most. `shas` holds every checkout of `code-shas.txt`, keyed by repository name.
