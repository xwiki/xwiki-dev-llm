---
title: Manual tests on test.xwiki.org — data model and automation status
stability: durable
summary: Where a manual test's steps, results and automation status are stored on test.xwiki.org, how
  to find a release's runs, which automation fields are deprecated, and how to match a manual test to
  its automation issue (exact URL, open issues, contrib applications).
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/ManualTestStrategy
  - https://github.com/xwiki-contrib/application-testreporting
  - https://forum.xwiki.org/t/19170
provenance: official
last-confirmed: 2026-12-02
related: [testing/strategy.md, testing/test-value.md, servers/jira.md]
---

# Manual tests on test.xwiki.org

test.xwiki.org (wiki id `test`) runs the Test Reporting Application. It holds
the manual tests run at each release, one space per area (`Web Tests`, `Administration Tests`, …).
A manual test with no automated equivalent gets a `testneeded` JIRA issue to automate it ([[jira]]; a contrib application's own tracker for a test of that application, below), linking the manual test and its Matrix discussion, and naming the browsers, databases or servlet containers it must run on. How a test is
reviewed for automation, and what to record once it is automated: the "Manual tests migration
strategy" section of the Manual Test Strategy page.

- **A test** is a page with a `QA.TestClass` object. The steps are the page content; the object holds `expectedResult`, `userType`, `wikiType` and `deprecated` (a test dropped instead of automated). A dropped test often leaves the flag unset, saying `Deprecated` only in its or its space's title: treat that as deprecated.
- **The steps say who does what; `userType` is only a hint.** A test that needs a second user names it in its steps ("log in with another user", "create U2 and log in with it", "log out"), whatever its `userType`. Run each user with the least rights the steps need: a simple user, unless they use the administration or install an extension; then a real admin, never superadmin. `both`, the most common value, mostly means anyone: most `both` tests name no user.
- **A run** is a `QA.ExecutionClass` object, stored not on the test page but on
  `TestReportingExecutions.<test page full name><major version>`: one page holds every run of that
  test for one major version. `product` is a page reference whose dots are escaped, so a
  release's runs are Solr `property.QA.ExecutionClass.product_string:"QA.XWiki 18\\.4\\.5"`.
  The page suffix is not always the major: `<test>2016` pages hold 7.4 runs, so attribute runs to a version by their `product`, not the page name.

## Reading it over REST

Reads are anonymous. A test page `bin/view/<Space>/<Page>` is a terminal page, at
`https://test.xwiki.org/xwiki/rest/wikis/test/spaces/<Space>/pages/<Page>` (`Accept: application/json`:
`content` holds the steps); its objects at `<page>/objects/<Class>/<n>`, such as
`<page>/objects/QA.AutomatedTestStatusClass/0`, which answers 404 when the page has no status object.
The Solr endpoint `/rest/wikis/test/query?type=solr` searches the whole xwiki.org farm: only
`q=wiki:test AND <query>` restricts it to test.xwiki.org.

## Automation status

- **The `QA.AutomatedTestStatusClass` object on the test page is the record to trust**: `status`
  (`Automated`, `Not Automatable`, `Needs Automated Test`), `jira` (the issue for automating it),
  `tests` (GitHub links to the automated tests) and `notes`. `status` is a list property whose separators include the space, so a
  value written over REST escapes its spaces (`Needs\ Automated\ Test`) or is stored split; `jira` holds
  the issue's full URL, not its key; `tests` one GitHub link per line, pinned to a commit, with `#L<n>`.
  Before 18.10.0RC1 (the wiki's version is at `/rest/`) the object REST resources ignore `?comment=`.
- **A review of a test's automation coverage appends to `notes`** the line `Coverage reviewed on <YYYY-MM-DD> against xwiki-platform master <short sha>.`, creating the status object if needed: it tells reviewed tests apart, and a later review finds the tests created or changed since.
- **`QA.TestClass.automated` and `automatedLinkSourceCode` are deprecated: never fill them**; record
  automation only in the status object. They disagree with it on many tests, and most tests have no
  status object at all — so neither proves a test is *not* automated: search the code for an
  existing test before writing one.

## Matching a manual test to its automation issue

- **Match on the manual test's exact URL**, never its name: sibling tests share most of their name. Decode both URLs and compare them whole: a JIRA text search splits them into words, and a page may be written with `%20` or `+`. Only an open issue makes a new one unnecessary; a closed one whose gap remains is cited in the new issue.
- **A test of an xwiki-contrib application itself** (what it checks exists only in that application) is checked against that application's repository and filed in its tracker. A test that only uses a contrib application as an example of a generic feature (a structured page, an object property) is filed in `XWIKI` for the generic intent, tested without that application.
