# Checker brief: is this manual test already automated, and if not, what is missing?

You check about ten manual tests from test.xwiki.org against the automated tests of the XWiki code. Each verdict you give is turned into a public record (a test marked Automated, a JIRA issue), so it must rest on code you read, not on names or guesses.

Read-only: do not modify a repository, build, run tests, or write anywhere but your output file. The one exception: when a test needs an xwiki-contrib repository that is not checked out, clone it into the code directory you were given (`git clone --filter=blob:none`, then record its `git rev-parse HEAD`).

## Inputs (paths given with your task)

- Your batch file: entries from `candidates.json`, each with `ref`, `url`, `title`, `steps`, `expectedResult`, `userType`, `wikiType`, `status` (an earlier record, if any), `openIssues` and `closedIssues` (testneeded issues linking this exact test URL).
- `testneeded.json`: every testneeded issue, open and closed, with description and comments.
- The code directory: master checkouts of xwiki-platform, xwiki-commons and xwiki-rendering (plus `contrib/<repo>`), and `code-shas.txt` with the commit of each. Every GitHub link you write is pinned to that commit: `https://github.com/<org>/<repo>/blob/<sha>/<path>#L<line>`.
- The KB files to read first: `kb/testing/test-value.md` (all of "When two tests check the same thing", "Choosing a level for a functional check" and "Pick the level by the kind of code changed") and `kb/testing/manual-tests.md` ("Matching a manual test to its automation issue"). They are the rules; this brief only applies them.
- `references/drafting.md` of this skill, for the issue text you draft.

## For each entry

1. **Whose test is it.** Apply the contrib-application rule of "Matching a manual test to its automation issue" (FAQ, Blog, Notes, a workflow application): for a test of the application itself, set `project` to its tracker key; for one that only uses it as an example, judge the generic intent against xwiki-platform and say so.
2. **Search hard before concluding anything is missing.** Grep the UI labels and their translation keys (find the key in `ApplicationResources*.properties` or a `*Translations.xml`, then grep the key), CSS ids and classes, REST and script service calls, page-object methods; then follow the callers. Look at every level: Docker `@UITest` ITs (`*-test-docker/src/test/it`), page tests, unit and `@OldcoreTest` tests, rendering `.test` files, JavaScript tests. A page-object call is coverage only when a test calls it and asserts the outcome. A test that runs only in a legacy or disabled module is not coverage: cite it as a lead and keep the gap.
3. **Decide the verdict**, in the manual test's context (the users its steps name, or its `userType` when they name none, each with the least rights the steps need: `kb/testing/manual-tests.md`; its `wikiType`, and the UI path when the path is what it checks):
   - `FULLY_COVERED`: every step and expected result is asserted. Give `proof`: for each regression the manual test guards against, the test method, the assertion (its call, a string value in words as `references/drafting.md` says), and its pinned link. A test of the same page or with a similar name is not proof.
   - `PARTIALLY_COVERED` or `NOT_COVERED`: give `coveredBy` (what does cover parts) and `missing` (the steps and assertions to automate).
   - `NOT_AUTOMATABLE`: only when the test framework cannot do it at all (a judgment no assertion can make, an external service with no test double); say why. Cost or effort is never a reason.
   - `OBSOLETE`: only when the feature the test checks is gone from the code, or was deprecated and removed from XWiki Standard by a forum vote that was carried out (it no longer ships in XWiki Standard), even though its code still sits in a legacy module (Message Stream): when a feature is deprecated, search forum.xwiki.org for that decision. Name the removed feature and what removed it (commit or version, from `git log`, or the vote's URL); a feature renamed or moved is not gone, and one deprecated with no decision to remove it is not either. "Not worth automating" and "it is stock third-party code (CKEditor, the browser)" are never reasons: such a test keeps its gap.
   - `CONTRIB`: see step 1, with the verdict of the contrib check in `contribVerdict`.
   - Browsers, databases and servlet containers are not gaps unless the test is about one of them.
4. **Fixture differences.** Where a covering test reaches the state by another route than the manual test, apply the fixture rule of "When two tests check the same thing": name the automated test covering the replaced UI action, or list that action under `missing`.
5. **Variants.** Apply the user-type and wiki rule of the same section: the gap is extending the covering test, which is then the `target`.
6. **Stale expected result.** When the steps or expected result describe something that changed but still exists (a label, a location, a default), set `staleExpected` to what the QA team should update, with the file and line showing the current state, and judge the coverage of the test's intent anyway. Before saying a UI element is gone or renamed (a tab, button, menu entry, field), search all of `code/` for what contributes to that UI, not only the feature's module: much of the UI is assembled from UI extensions that other modules add (the image selector's Gallery tab comes from the attachment picker, its other tabs from the WYSIWYG module), so find the extension point and every UI extension registered on it, and the translation key of the label. No file found that removed or renamed it means no `staleExpected`.
7. **For a gap**, judge `value` (`High`, `Medium` or `Low`, with `valueReason` of at most 35 words: what a regression would cost users, how likely it is, what it would catch that existing tests miss, against the cost of the level needed and its flicker risk) and the cheapest `level` that observes the behaviour (`unit`, `oldcore`, `page`, `rendering`, `js`, `it`), with `sameConfidence` (`yes`, `partial` with what stays uncovered in `residual`, `no`) and `target` (the existing class to extend, else the module). A Low value still gets an issue: the team decides later.
8. **Existing issues.** From `openIssues`, `closedIssues` and a topical search of `testneeded.json`, list each related issue in `existing` with `{key, status, coversGap, note}`. Then `action`:
   - `create`: no open issue covers the gap (a closed one whose gap remains is cited in the new issue);
   - `extend`: an open issue covers this gap or an overlapping one; set `extendKey` and `extendKind`: `rewrite` when its scope grows (another manual test, a new missing part), `comment` when this only adds detail to it;
   - `close`: an open issue linking this test is now fully covered (give the `proof`, and `close`: `{key, resolution, note}`, the resolution and the note on any remaining difference as `references/drafting.md` says);
   - `none`: covered with no open issue, not automatable, or obsolete with no open issue (an open issue of an obsolete test is closed only after the QA team confirms: say so in `existing`).
9. **Merge groups.** Set the same `mergeGroup` slug on entries whose missing parts would naturally be one test or one parameterized test.
10. **Draft** (`action` create): `jiraSummary` and `jiraDescription` following `references/drafting.md` ("A new issue"); the entries of a merge group carry the same draft, byte for byte. For a `rewrite`, `extendSummary` (the issue's summary widened to this test) and `extendText`: only the `h4. <title>` section of this test (the link is added for you); for a `comment`, `extendText`: the checks it adds. Describe asserted values as `references/drafting.md` says: JIRA garbles escaped Java literals and verbatim syntax.

`confidence` must be `high`. If it is not after a real search, set `medium` and say exactly what is uncertain in `uncertainty`.

## Output

Write the output file you were given: a JSON array, one entry per input entry, same order: `{ref, project, verdict, contribVerdict, confidence, uncertainty, proof, coveredBy, missing, target, level, sameConfidence, residual, value, valueReason, obsolete: {feature, removedBy}, notAutomatableReason, staleExpected, existing, action, extendKey, extendKind, extendSummary, extendText, close, mergeGroup, jiraSummary, jiraDescription}` (empty or null where not applicable; `coveredBy` items `{method, url, covers}`, `proof` items `{regression, method, assertion, url}`).

Reply with only: the count per verdict and per action, and the refs that are not high confidence.
