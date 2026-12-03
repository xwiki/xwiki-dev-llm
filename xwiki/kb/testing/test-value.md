---
title: Writing a test worth having — level, outcome assertions, mocks
stability: durable
summary: Which level a change's test belongs at (unit, oldcore/page, rendering, functional) by the
  kind of code changed and when an IT beats a cheaper level, what makes two tests duplicates,
  asserting outcomes rather than calls, when verify() is legitimate, the
  signals that a unit test is working around a design problem, what needs no test of its own, and
  why coverage is never the reason for a test.
sources:
  - https://abseil.io/resources/swe-book/html/ch12.html
  - https://abseil.io/resources/swe-book/html/ch13.html
  - https://kentbeck.github.io/TestDesiderata/
  - http://xunitpatterns.com/Fragile%20Test.html
  - https://enterprisecraftsmanship.com/posts/when-to-mock/
  - https://martinfowler.com/bliki/TestCoverage.html
provenance: official
last-confirmed: 2026-12-02
related: [testing/strategy.md, testing/manual-tests.md, servers/jenkins.md, architecture/module-design.md, architecture/component-system.md, sonarqube/test-code-rules.md]
applies-to: ["**/src/test/java/**/*.java"]
---

# Writing a test worth having

[[strategy]] requires a test with every change; this topic is what makes that test worth its
maintenance. A test is worth what it catches times how well it survives refactoring (Khorikov, *Unit
Testing Principles, Practices, and Patterns*, ch. 4): one that fails when the code is restructured
without any behaviour change is a *change-detector* (Software Engineering at Google, ch. 13) and costs
more than it protects, however much coverage it adds.

## Pick the level by the kind of code changed

- **Logic** (a parser, a filter or query builder, an escaper, a computation, a rule deciding
  something) — a unit test calling it and asserting what it returns. Feed it the hostile and edge
  inputs; this is where unit tests pay most.
- **Code that loads, changes and saves documents or xobjects** — an `@OldcoreTest` (MockitoOldcore's
  in-memory store) that asserts the stored document, its objects and authors afterwards. Not a
  `@ComponentTest` with mocked `XWikiDocument`/`BaseObject`/`XWiki`, which can only check that `set`
  and `saveDocument` were called.
- **Wiki pages, templates, Velocity** — a page test (`PageTest`) asserting the rendered output; a
  rendering macro — a `.test` rendering test.
- **Orchestration** (a REST resource, a listener, a script service that mostly calls other
  components) — test its contract (status, entity, errors, rights) and the logic it holds; when it
  holds none worth isolating, the functional test of the feature is the test. Don't replay its calls
  with mocks.
- **UI flows and cross-component behaviour** — a functional test, when "Choosing a level for a functional check" allows it ([[strategy]]).
- **Configuration** (a Live Data JSON, a default value, a mapping) — test it where it takes effect,
  never by asserting the value itself.

## Choosing a level for a functional check

A Docker functional test (`*IT`) is the most expensive level: each one runs on every commit and again in every environment of the nightly matrix ([[jenkins]]), costs minutes per run and can flicker. A check, new or already in an IT, belongs there only when no cheaper level gives the same confidence; methods chained by `@Order` or shared state are judged as one scenario.

- **Only an IT observes it** — a flow across pages, real JavaScript behaviour in a browser, an asynchronous job, real Solr or database behaviour, rights enforced end to end through the UI: keep it an IT.
- **A cheaper level fails on the same regressions** — a unit test, an `@OldcoreTest`, a page test, a rendering `.test` or a JavaScript unit test exercising the real code: test it there. A page test renders the real page or template and can inspect its HTML, but runs no JavaScript, no browser, no real Solr or database and no asynchronous job.
- **A cheaper level gives only partial confidence**, the usual case — it covers the logic and markup but not the wiring (the page actually using that template, the script bound to the button, the listener registered): test the logic and markup at the cheaper level and check the wiring with one assertion in the feature's existing main-flow IT method (its `*-test-docker` module), not a new IT method, since what an IT costs is its fixtures ([[strategy]]). That main-flow scenario (the feature as a user runs it end to end) stays an IT whatever else moves.

For each check moved down, name the mutation of the real code the cheaper test must catch, and run it as "Coverage is a floor, not a target" says.

## Assert outcomes, not calls

Assert what a caller or user can observe: the returned value, the stored state, the rendered output,
the HTTP status and entity, the logged message. `verify()` is legitimate only for:

- an **outgoing command to something outside the code under test** whose effect the test cannot
  observe otherwise — sending a mail, calling a remote API, scheduling a job, firing an event,
  starting an OAuth authorization;
- a **call count or absence that is the requirement** — a cache hit not reaching the backend, a
  refused request performing no write, a check that must not leak whether a page exists.

Never verify a query (a getter, a resolver, `getDocument`, `exists`) — stub it and assert the
result. When what matters is the argument sent to a remote API (the filter of a search), stub the
call with the exact expected argument and assert the output it produces; a mismatch then surfaces as
missing output, so make that assertion readable. A `verify(save…)` next to assertions on the saved state duplicates them; drop it.

Don't mock value objects (`DocumentReference`, `LocalDocumentReference`, model POJOs, connection or
configuration beans with a constructor): build real ones.

## A hard-to-write unit test is design feedback

Stop and reconsider when a unit test needs any of:

- more than about three stubbed collaborators;
- an `ArgumentCaptor` to reach the actual result (the result is only visible as an argument);
- a `doAnswer` simulating a side effect of another component (e.g. a displayer mutating the model);
- `InOrder`, or a `verify` inside an answer;
- reflection to set fields, or mocking a static.

These mean the logic is tangled with plumbing. Prefer extracting the logic into a class or method
whose output can be asserted (the persistence or orchestration left around it becomes thin enough
for an oldcore, page or functional test), or testing at that higher level directly. Extracting
code the change already touches is in its scope; beyond that, say so to the developer rather than
writing the call-replaying test. Don't add an interface or indirection *only* so something can be
mocked. Extracted logic tested on its own doesn't prove its caller still uses it: also check the
caller's output once, at the level where it is visible.

Real components wired with `@ComponentList` instead of stubs cost setup (missing component lists,
test-jar dependencies) but are not "stubbed collaborators". The first `@OldcoreTest` of a module needs
the `xwiki-platform-test-oldcore` test dependency (type `pom`) and, to create xobjects, the
reference component lists (`@ReferenceComponentList`). A legacy plugin reached through
`XWiki#getPluginManager()` (the scheduler) is stubbed on MockitoOldcore's spied `XWiki`.

## What needs no test of its own

Name the reason in the commit or PR instead:

- trivial code — accessors, constructors, pure delegation, wiring, logging;
- a change whose only possible test would replay its implementation with mocks; the behaviour is
  then covered at the level that observes it (often the feature's functional test);
- what an existing test already covers ([[strategy]]; what counts as covered: "When two tests check the same thing");
- a behaviour only a new functional scenario could observe, when that scenario is out of proportion
  to the change (a hardening of a JS URL builder no IT reaches) — the PR names the gap.

Existing mock-heavy tests the change doesn't need to touch are left as they are; one the change does
touch is the moment to move it to the right level.

## When two tests check the same thing

- **A variant for another user type or another wiki is not a duplicate** — a simple user and an admin get different UI and different rights checks, and a subwiki resolves references and rights differently. Extending the existing test to also run as that user or on that wiki is the cheap way to cover it; never remove a test, or close a `testneeded` issue, on that ground. Superadmin does not stand for an admin here: it bypasses the rights checks, so a test run only as superadmin leaves the admin (a member of XWikiAdminGroup) variant uncovered.
- **A test differing from another only by its fixture** (page reached by URL rather than through the menu, its pages created over REST rather than through the UI) checks the same intent, but duplicates it only if the UI action that fixture replaces is itself covered by some automated test; otherwise that UI path loses its only coverage.
- **Removing a test, or closing a `testneeded` issue as already covered, needs the proof**: for each regression the test guards against, the remaining test and assertion that fails on it (quoted, with a permalink), and why any remaining difference does not matter. A test of the same page or with a similar name is not that proof.

## Coverage is a floor, not a target

The JaCoCo ratio ([[strategy]]) catches untested code; it doesn't measure whether tests detect bugs
(Fowler, *TestCoverage*: "high coverage numbers are too easy to reach with low quality testing").
Never add a test whose only purpose is the ratio. Replacing a mock-based test by one at the right
level can lower the ratio: the mocks were reaching paths real runs don't — cover the real ones.

When a test's worth is in doubt, mutate the line it is meant to protect: the test must fail. Check
the mutant really changes behaviour (a rewritten compound condition can still hold), and that the
test fails for the right reason: mock defaults (`false`, `null`) make a "denied" test pass whatever
the code checks, so grant in the fixture what the old code checked.
