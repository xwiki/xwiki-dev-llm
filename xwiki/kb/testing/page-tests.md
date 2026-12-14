---
title: WCAG validation in page tests — `@WCAG` traps the dev.xwiki.org page does not show
stability: durable
summary: What ViewUnitTesting does not say about @WCAG in a PageTest. disabledRules adds to the
  default disabled rules. Under jsdom, focusable elements
  hidden by CSS are reported (hide them with the hidden attribute) and partial fixtures can produce
  empty links. Node.js is extracted into target/wcag-node. Change WCAGCustomizer,
  WCAGContext and assert-axe.ts together.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/Testing/ViewUnitTesting/#HWCAGValidation
provenance: official
last-confirmed: 2026-12-10
related: [testing/unit-test-framework.md, testing/strategy.md]
applies-to: ["**/*PageTest.java", "**/WCAGCustomizer.java", "**/WCAGContext.java", "**/assert-axe.ts"]
---

# WCAG validation in page tests

The `@WCAG` validation of a `PageTest` and `assertWCAG` exist since 19.0.0RC1, 18.10.1, 18.4.10 and
17.10.16, and are documented on
[ViewUnitTesting](https://dev.xwiki.org/xwiki/bin/view/Community/Testing/ViewUnitTesting/#HWCAGValidation).
This file holds what that page does not show.

- **`disabledRules`** adds to the default disabled rules. Prefer it to `@WCAG(enabled = false)` when
  only one rule cannot apply to a fixture's output (an escaping test putting markup in names that tab
  ids come from breaks `aria-controls`).
- **jsdom traps.** Focusable elements hidden by CSS (`display: none` radios inside `role="option"`) are
  reported here and not in a browser: hide them with the `hidden` attribute. A fixture loading partial
  data (one mid-category help section) can produce empty links the real page does not have.
- **Node.js** is extracted into the module's `target/wcag-node`, from the local Maven repository's
  `com/github/eirslett/node/<version without its v>/` when no `xwiki.testPage.wcag.nodeBinary` is set.
- **Default rules.** `WCAGCustomizer` changes together with `WCAGContext` and `assert-axe.ts`. An
  older branch's set may differ from master's; read that branch's `WCAGCustomizer`.
