---
title: Manual tests on test.xwiki.org — data model and automation status
stability: durable
summary: Where a manual test's steps, results and automation status are stored on test.xwiki.org, how
  to find a release's runs, and which automation fields are deprecated.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/ManualTestStrategy
  - https://github.com/xwiki-contrib/application-testreporting
provenance: official
last-confirmed: 2026-10-17
related: [testing/strategy.md, testing/test-value.md, servers/jira.md]
---

# Manual tests on test.xwiki.org

test.xwiki.org (wiki id `test`) runs the Test Reporting Application. It holds
the manual tests run at each release, one space per area (`Web Tests`, `Administration Tests`, …).
A manual test with no automated equivalent gets a JIRA issue to automate it: project `XWIKI`, type
Task, component `Development Issues only`, label `testneeded`, linking the manual test and its Matrix
discussion, and naming the browsers, databases or servlet containers it must run on. How a test is
reviewed for automation, and what to record once it is automated: the "Manual tests migration
strategy" section of the Manual Test Strategy page.

- **A test** is a page with a `QA.TestClass` object. The steps are the page content; the object holds
  `expectedResult`, `userType`, `wikiType` and `deprecated` (a test dropped instead of automated).
- **A run** is a `QA.ExecutionClass` object, stored not on the test page but on
  `TestReportingExecutions.<test page full name><major version>`: one page holds every run of that
  test for one major version. `product` is a page reference whose dots are escaped, so a
  release's runs are Solr `property.QA.ExecutionClass.product_string:"QA.XWiki 18\\.4\\.5"`.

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
- **`QA.TestClass.automated` and `automatedLinkSourceCode` are deprecated: never fill them**; record
  automation only in the status object. They disagree with it on many tests, and most tests have no
  status object at all — so neither proves a test is *not* automated: search the code for an
  existing test before writing one.
