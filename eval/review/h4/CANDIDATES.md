# H4 — recurring committer review points → KB candidates (2026-12-12)

Nothing here is published. The developer decides what goes into a KB PR (EXTEND flow, `xwiki-knowledge`
gate, one fact per row of its review table).

## Data

- Merged PRs **created 2024-12-01 → 2026-12-12** of xwiki-platform, xwiki-commons, xwiki-rendering
  (GraphQL, `mine-reviews.mjs`; raw pages cached in `raw/`).
- Kept: review bodies + inline comments whose author is `MEMBER`/`OWNER`/`COLLABORATOR`, not a bot, not
  the PR author. **2,140 comments**, of which **1,699 top-level** (replies dropped for tagging); 13
  reviewers. Platform 2,003, commons 121, rendering 16.
- **All 46 benchmark PRs excluded** (`excluded.txt`, built from only the repo + pr fields of the four
  case files). No held-out ground truth was read.
- Tagging: 4 sub-agents tagged each top-level comment with a general theme + a ≤25-word gist
  (`tags-chunk*.jsonl`, 999 tags; PR-specific points skipped). `cluster.mjs` → `clusters.md` (41 themes);
  `fine.mjs` → `fine.md` / `fine.json` (the sub-clusters below, each with every evidence line: date,
  PR, reviewer, gist, comment URL).
- Each comment's date is in `comments-*.jsonl` (`at`); each candidate's evidence dates are in
  `fine.json` (`dates`, `evidence`).

**Leakage note.** Held-out cases span 2025-01-23 → 2026-12-02 (`case-dates.tsv`). Most evidence
postdates several of them; column *pre* counts evidence PRs before 2025-10-30 (the oldest original
held-out case, h1487). The facts drafted below are taken from **dev.xwiki.org text**, not from review
comments, so what leaks is only *which* upstream rules were picked. A strict per-case cutoff would
leave too little evidence for any candidate.

## Candidates

Status: **KB** = already in the KB · **UP** = gap, written upstream (draft below) · **REV** = gap, only
review-history evidence → needs a forum proposal + dev.xwiki.org text first.

| # | Cluster | #PRs | #rev. | dates | pre | Status | Upstream source | Draft / note |
|---|---|---|---|---|---|---|---|---|
| 1 | JS: `async`/`await`, not promise chains | 8 | 2 | 2025-06-13..2026-10-01 | 1 | **UP** | DevelopmentPractices#HJavaScriptBestPractices (agreed: forum 18966, history only) | D1 |
| 2 | Translation key whose meaning changes → new key | 4 | 2 | 2025-06-18..2026-11-25 | 2 | **UP** | L10N/Conventions §Updating translations | D2 |
| 3 | Template/JS translations go to `xwiki-platform-web-war`, not oldcore | 3 | 3 | 2026-06-18..2026-10-06 | 0 | **UP** | DevelopmentPractices#HTranslationPropertyNaming | D3 |
| 4 | HTML `class`/`id`, CSS property, LESS variable names in kebab-case | 4 | 3 | 2025-02-17..2025-11-03 | 3 | **UP** | CodeStyle/XhtmlCssCodeStyle | D4 |
| 5 | equals/hashCode/toString via builders (`XWikiToStringBuilder`) | 4 | 2 | 2025-05-12..2026-10-16 | 2 | **UP, weak** | JavaCodeStyle#HEqualsHashCodeandToStringimplementations | D5 — `code-style.md` summary already promises this topic, body has none; but tmortagne asked for `Objects.equals` over `EqualsBuilder` for one property (p4152): clarify upstream before writing |
| 6 | Keep unrelated changes (refactoring, reformatting, lockfiles, other issues) out of the PR / commit | 17 | 5 | 2025-06-05..2026-11-24 | 1 | **REV** | none (PR template, IssueTracker rules silent) | top proposal candidate |
| 7 | CSS: spacing, font sizes, radius from theme variables (`--spacing-*`, `--font-size-*`), no magic px | 12 | 4 | 2025-05-06..2026-11-16 | 1 | **REV** (colours + font weights are **KB**) | XhtmlCssCodeStyle mandates only colours/font weights, *recommends* relative sizes | proposal: extend the mandatory list |
| 8 | Use a library helper (commons-lang/io `Strings.CS`, `IOUtils`, `FileUtils`, `StandardCharsets`, `Comparator`) instead of hand-written code; non-deprecated `Strings.CS` over `StringUtils` | 11 | 4 | 2025-05-12..2026-11-02 | 3 | **REV** | none | likely fails *Needed* as a generic rule; H2 look-alikes already target it |
| 9 | JS: `const`/`let`, never `var` | 6 | 3 | 2025-05-22..2026-10-20 | 2 | **REV** | none (JS best practices, ESLint rules silent) | proposal, or an ESLint `no-var` rule |
| 10 | TODO/workaround names the issue tracking its removal (JIRA or upstream bug) | 7 | 2 | 2026-05-13..2026-11-12 | 0 | **REV** | CodeStyle §Comments only says links are optional | proposal |
| 11 | Build URLs/query strings with `$escapetool.url($map)` / URL API, never by concatenation | 5 | 3 | 2025-08-07..2026-12-02 | 1 | **REV** | not in xwiki.org Security/Scripting guides | proposal (or xwiki.org doc) |
| 12 | An internal type in a public/protected signature makes it API; protected = API | 3 | 3 | 2025-06-13..2026-12-03 | 1 | **REV** | DevelopmentPractices §Code That Is Not API silent | proposal |
| 13 | `List.of`/`Map.of` over `Collections.*`/`Arrays.asList` | 6 | **1** | 2025-05-15..2026-11-20 | 1 | **REV** | none | one reviewer only (manuelleduc) |
| 14 | No fallback value on a CSS variable that is always defined | 2 | 2 | 2026-07-23..2026-09-08 | 0 | REV, thin | none | drop for now |
| 15 | Mockito `mock()` / `captor()` without class argument | 2 | 2 | 2026-04-20..2026-08-05 | 0 | REV, thin | JavaUnitTesting examples use `mock(X.class)` | drop for now |
| — | `@since` (incl. page objects, Velocity macros, one per backport) | 39 | 6 | 2024-12-13..2026-12-03 | 11 | KB | versioning.md, velocity-code-style.md | recall problem, not KB |
| — | `@Unstable` on new API / new members | 12 | 5 | 2024-12-03..2026-10-12 | 8 | KB | backward-compatibility.md | idem (H1 check exists) |
| — | Page-object boundary (no `getDriver()`, logic in PO, `TestReference`) | 18 | 5 | 2025-08-12..2026-11-12 | 2 | KB | testing/strategy.md | |
| — | Logging (placeholders, `[]`, stack traces only at error) | 17 | 5 | 2025-05-15..2026-11-02 | 2 | KB | logging.md | |
| — | Escape Velocity output / translations (`$escapetool.xml`) | 16 | 3 | 2025-01-10..2026-09-16 | 8 | KB | security.md, xwiki-translations | |
| — | Comments describe the code now, not its history | 4 | 2 | 2024-12-24..2026-09-23 | 1 | KB | code-comments.md | |

Broad themes with no single general rule (comment-why, naming accuracy, reuse a specific helper,
component design, test intent/edge cases, a11y specifics) are in `clusters.md`; they are reviewer
judgement, not KB facts.

## Draft facts (gaps with an upstream source)

**D1** → `kb/conventions/frontend.md` § JavaScript modules (new bullet; add the anchor to `sources:`):

> - **New code awaits; it does not chain** — no `.then()/.catch()/.finally()`, nor jQuery
>   `.done()/.fail()/$.Deferred()` (jQuery promises are awaitable); errors go through `try`/`catch`.
>   Encouraged when modifying old code. Allowed: `new Promise` only to wrap a callback API;
>   `Promise.all/allSettled/race` for independent operations (never await them one by one); a commented
>   fire-and-forget call ending in `.catch()`; a commented queue chained on the previous promise.
>   Source: https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HJavaScriptBestPractices

**D2** → `kb/conventions/translations.md` § Deprecating, renaming, never moving (new bullet):

> - **A changed meaning, or new parameters, is a new key** — the other locales keep the old text and no
>   translator is alerted. Deprecate the old key as above; copy translations over only when the message
>   format is unchanged. Source: https://dev.xwiki.org/xwiki/bin/view/Community/L10N/Conventions/ (§ Updating translations)

**D3** → `kb/conventions/translations.md` § Where a translation resource lives (edit the `.vm` bullet):

> - `.vm` or Java content → `src/main/resources/ApplicationResources.properties` of that module; a
>   template of `xwiki-platform-web-templates` → `xwiki-platform-web-war`'s, **never oldcore's** (the old
>   location). Source: https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HTranslationPropertyNaming

**D4** → `kb/conventions/frontend.md` § HTML, CSS, accessibility (fold into the first bullet):

> …follow the HTML & CSS code style on the dev wiki: `class` and `id` values, CSS properties and LESS
> variables are **kebab-case**. Source: https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/XhtmlCssCodeStyle/

**D5** (hold until clarified) → `kb/conventions/code-style.md`, new § equals/hashCode/toString:

> Implement `equals`/`hashCode` with commons-lang `EqualsBuilder`/`HashCodeBuilder` and `toString` with
> `XWikiToStringBuilder` (XWiki's `ToStringBuilder`). Source: https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/JavaCodeStyle/#HEqualsHashCodeandToStringimplementations
> — open point: the page does not name `XWikiToStringBuilder`, and a committer prefers `Objects.equals`
> for a single field (p4152); get the page updated first.

## The H1 KB gaps (from INPUTS-H1-H2.md)

| H1 gap | Written source now? | Mined recurrence | Verdict |
|---|---|---|---|
| `List.of()` over `Collections.emptyList()`/`Arrays.asList` | **No** (only the `xwiki-convert-tests` skill) | 6 PRs, 1 reviewer | proposal needed; single reviewer |
| Velocity `#if ($x)` vs `"$!x" != ''` | **No** (VelocityCodeStyle only uses the idiom in an example) | none outside the excluded p7048 | drop |
| `Thread.sleep` in unit tests | **No** (DockerTesting "Don't pay the timeout" covers functional tests only) | 1 comment, functional | drop |
| Other `javax.*` → `jakarta.*` packages | **No**; and the existing KB `jakarta.inject` rule (code-style.md, xwiki-org.md) itself has no dev.xwiki.org source (JavaCodeStyle only lists `jakarta.*` in the import order; forum search found no agreement thread) | 1 comment (`jakarta.inject`, p4158) | flag the existing fact to the *Agreed upstream* gate |
| JIRA key without title in a code comment | **Yes, already** (CodeStyle § Comments; KB code-comments.md) | 1 comment (p6050) | nothing to add; not script-checkable |
