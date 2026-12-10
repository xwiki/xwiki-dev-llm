---
title: WCAG validation in page tests — `@WCAG` traps the dev.xwiki.org page does not show
stability: durable
summary: What ViewUnitTesting does not say about @WCAG in a PageTest. disabledRules adds to the
  default disabled rules and, on a method, replaces the class value. Under jsdom, focusable elements
  hidden by CSS are reported (hide them with the hidden attribute) and partial fixtures can produce
  empty links. Node.js comes from the frontend-maven-plugin archive, extracted into target/wcag-node.
  The default rules mirror the Docker tests: change WCAGCustomizer, WCAGContext and assert-axe.ts
  together.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/Testing/ViewUnitTesting/#HWCAGValidation
provenance: official
last-confirmed: 2026-12-10
related: [testing/unit-test-framework.md, testing/strategy.md]
applies-to: ["**/*PageTest.java", "**/WCAGCustomizer.java", "**/WCAGContext.java", "**/assert-axe.ts"]
---

# WCAG validation in page tests

The `@WCAG` validation of a `PageTest` and `assertWCAG` are documented on
[ViewUnitTesting](https://dev.xwiki.org/xwiki/bin/view/Community/Testing/ViewUnitTesting/#HWCAGValidation).
All the page test classes of xwiki-platform carry `@WCAG`. This file holds what that page does not
show.

- **`disabledRules`** adds to the default disabled rules, and on a method replaces the class value.
  Prefer it to `@WCAG(enabled = false)` when only one rule cannot apply to a fixture's output (an
  escaping test putting markup in names that tab ids come from breaks `aria-controls`). Fix the output
  or the fixture first.
- **jsdom traps.** Focusable elements hidden by CSS (`display: none` radios inside `role="option"`) are
  reported here and not in a browser: hide them with the `hidden` attribute. A fixture loading partial
  data (one mid-category help section) can produce empty links the real page does not have.
- **Node.js archive.** Without `xwiki.testPage.wcag.nodeBinary`, the validation uses the archive the
  frontend-maven-plugin cached under `com/github/eirslett/node/<node.version>/` in the local Maven
  repository, extracted into the module's `target/wcag-node`.
- **Default rules.** `WCAGCustomizer` holds the tags and warn-only rules of the Docker
  `@UITest(wcag = true)` tests of the same branch. It stays in sync with `WCAGContext`
  (xwiki-platform-test-ui) and `assert-axe.ts` (xwiki-platform-node): change them together. An older
  branch's set may differ from master's; read that branch's `WCAGCustomizer`.
