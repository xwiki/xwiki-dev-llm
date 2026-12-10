---
title: Writing a unit test with XWiki's test frameworks — temp dirs, setup order, mocked Providers, logs, WCAG in page tests
stability: durable
summary: The XWiki JUnit 5 test framework mechanics a model cannot guess. A scratch directory is
  @XWikiTempDir, never @TempDir. A per-test @BeforeComponent("<test>") runs before initialize(), in a
  fixed annotation order. A mocked component the code's Provider does not return means fixing the
  Provider. Every captured log must be asserted, initialize() logs from a static extension in
  @AfterAll, one per test. @WCAG validates a page test's rendered HTML with axe-core in jsdom
  (markup only), and assertWCAG validates a fragment.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/Testing/JavaUnitTesting/
  - https://dev.xwiki.org/xwiki/bin/view/Community/Testing/ViewUnitTesting/#HWCAGValidation
provenance: official
last-confirmed: 2026-12-10
related: [testing/strategy.md, testing/test-value.md, architecture/component-system.md]
applies-to: ["**/src/test/java/**/*.java"]
---

# Writing a unit test with XWiki's test frameworks

What `@ComponentTest`, `@OldcoreTest` and `PageTest` do that their annotations do not show. Which test
to write is [[strategy]] and [[test-value]]; converting an old test is the `xwiki-convert-tests` skill.
Where this file and the dev.xwiki.org testing pages disagree, it follows the code
(`xwiki-commons-tool-test`).

## A scratch directory: `@XWikiTempDir`, never `@TempDir`

Neither the system temp directory nor JUnit 5's `@TempDir` (which uses it): data left in a shared
location makes other tests fail, and Jenkins errors on files a test creates or removes outside the
workspace. Annotate a
`File` with `@XWikiTempDir` for a fresh directory under the module's `target/`: a **static** field
gets one per class, an instance field one per test, a test-method parameter one for that test. It is
active under `@ComponentTest` and `@OldcoreTest`, elsewhere with `@ExtendWith(XWikiTempDirExtension.class)`.

## Setup for one test before `initialize()`

The component manager and the `@InjectMockComponents` component are rebuilt for **each test**, in
this order: `@InjectComponentManager` fields, `@MockComponent` fields, `@BeforeComponent` methods,
`@AllComponents` / `@ComponentList`, `@AfterComponent` methods, `@InjectMockComponents` fields (an
`Initializable` is initialized here), `@Inject` fields, then Mockito's `@Mock` / `@InjectMocks`.
So stub what `initialize()` reads in a `@BeforeComponent`, on `@MockComponent` fields, never on `@Mock`
ones. For one test's own fixture, `@BeforeComponent("<testMethodName>")` runs only
before that test, after the unnamed ones; `@AfterComponent("<testMethodName>")` exists too.

## A mocked component that the code's `Provider` does not return

When the code's `Provider` asks for a role other than the one a `@MockComponent` registered,
`@InjectMockComponents` silently mocked the role the provider asks for: fix the provider in the
production code ([[component-system]]), not the mock's type.

## Every captured log must be asserted

`LogCaptureExtension` fails the test with `Following messages must be asserted: […]` for each message
at or above its level that the test did not read (`getMessage(i)` / `getLogEvent(i)`). A message
logged by `initialize()` or in `@BeforeAll` is emitted before an instance-field extension starts
capturing: register it `static` and assert in a static `@AfterAll`. Under
`@ComponentTest`, `initialize()` runs again before every test, so that `@AfterAll` gets one such
message per test, unless each test asserts its own.

## Page tests: WCAG validation with `@WCAG`

`org.xwiki.test.page.accessibility`, in `xwiki-platform-test-page`, since 19.0.0RC1, 18.10.1, 18.4.10
and 17.10.16.

- **What `@WCAG` validates** — at the end of each test, every page rendered by `renderPage` or
  `renderHTMLPage` and every outermost template rendered or executed through the template manager (an
  executed XDOM in the test's output syntax). A template included by a page or another template is
  validated only as part of the outermost output; `renderJSONPage` never is. One failure per test
  lists all violations, each page once.
- **Scope** — on the class it is `@Inherited` but does not reach `@Nested` classes; on a method it
  replaces the class one. Every collected output is validated as HTML: a method rendering anything
  else needs `@WCAG(enabled = false)`. When only one rule cannot apply to a fixture's output (an
  escaping test putting markup in names that tab ids come from breaks `aria-controls`), keep the
  validation and set `@WCAG(disabledRules = "aria-valid-attr-value")`: it adds to the default
  disabled rules, and on a method replaces the class value. Fix the output or the fixture first.
- **A fragment** — `assertWCAG(html)` or `assertWCAG(html, WCAGCustomizer)` (`withDisabledRules`,
  `withTags`, `withPageLabel`) validates a string. A fragment valid only inside its includer's
  container (a sheet emitting `<li>` or `<dt>`) is validated wrapped in that container.
- **Markup only** — axe-core runs in jsdom, in a long-lived Node.js process: no CSS, layout or
  JavaScript-generated markup. Focusable elements hidden by CSS (`display: none` radios inside
  `role="option"`) are reported here and not in a browser: hide them with the `hidden` attribute. A
  fixture loading partial data (one mid-category help section) can produce empty links the real page
  does not have.
- **Every page test carries it** — all the page test classes of xwiki-platform have `@WCAG`, on
  every branch above; a new page test class gets it too. A method whose output still has a violation
  has `@WCAG(enabled = false)` after a comment naming the failing rule: fixing that output and
  removing the annotation is pending work, not a pattern to copy.
- **Rules** — the tags and the warn-only rules of the Docker `@UITest(wcag = true)` tests of the same
  branch. Off by default: the rules meaningless on a fragment in jsdom (`bypass`, `color-contrast`,
  `document-title`, `html-has-lang`, `html-lang-valid`, `html-xml-lang-mismatch`,
  `landmark-one-main`, `region`) and those the Docker tests only warn on. They differ per branch:

  | Branch | Tags | Warn-only rules, off |
  |---|---|---|
  | master | `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` | `label`, `link-in-text-block`, `target-size`, `td-has-header` |
  | stable-18.10.x | same | same, plus `scrollable-region-focusable` |
  | stable-18.4.x, stable-17.10.x | `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` | `label`, `scrollable-region-focusable`, `td-has-header` |

  `WCAGCustomizer` keeps them in sync with `WCAGContext` (xwiki-platform-test-ui) and, from 18.4,
  `assert-axe.ts` (xwiki-platform-node): change them together.
- **Node.js** — the `xwiki.testPage.wcag.nodeBinary` system property, else the archive the
  frontend-maven-plugin cached in the local Maven repository for the build's `node.version`
  (`com/github/eirslett/node/<v>/`, extracted into the module's `target/wcag-node`), else `node` on the
  PATH. Without one the validation fails; `-Dxwiki.testPage.wcag.skip=true` skips it.
- **Silent** — it prints nothing, so `CaptureConsole` stays green; incomplete checks are logged at
  debug and listed in the failure report.
