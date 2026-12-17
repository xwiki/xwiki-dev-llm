---
title: Backward compatibility policy
stability: durable
summary: Revapi enforces binary/semantic compatibility of public APIs, though not uniformly per module;
  @Unstable marks not-yet-stable API with a max 1-cycle lifetime; evolve interfaces with default
  methods, not new interfaces; main code never uses another project's `internal` packages; test
  code, test frameworks and page objects are not API.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HBackwardCompatibility
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HCodeThatIsNotAPI
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#H40UnstableAnnotation
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HRevapiIgnores
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HDeprecationRules
  - https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/JavaCodeStyle/#HPackagenames
provenance: official
last-confirmed: 2026-12-17
related: [conventions/versioning.md, conventions/code-style.md, processes/release-notes.md, decisions/check-binary-not-source-compatibility.md]
applies-to: ["**/*.java", "**/*.aj", "**/pom.xml"]
applies-when:
  - '@Unstable\b'
  - '^\s*default\s+(?!:)[\w<>?,.\[\] ]+\s+\w+\s*\('
  - '@Deprecated\b'
  - '<revapi\.differences\b'
  - '<xwiki\.revapi\.skip>'
  - '\bdeclare\s+parents\b'
---

# Backward compatibility policy

The **Revapi** Maven plugin (default build) fails the build on a **binary** or **semantic**
incompatibility of a public API, never on a source one
([[check-binary-not-source-compatibility]]).

## Who may use `internal` packages

`internal` packages are not API: Revapi ignores them, so they can change or vanish in any release. Main
code may only use the `internal` packages of its **own project** — xwiki-commons, xwiki-rendering and
xwiki-platform count as one project and may use each other's. Anything else (a contrib extension) must
not import theirs: when no public API covers the need, ask for one in the core project. Test code may
use any `internal` class.

## Test code is not API

Test code (`src/test`, test-jars included), test frameworks (the `src/main` of modules meant to help
write tests: `xwiki-commons-tool-test-*`, `xwiki-rendering-test`, `xwiki-platform-test-*`,
`*-test-utils`…) and page objects (`*-test-pageobjects`) are not API: no `@Unstable`, no Revapi, no
deprecation or legacy cycle, and changing them needs no JIRA issue. Contrib extensions use test
frameworks and page objects, though: prefer deprecating over removing when it's cheap. They still carry
`@since` ([[versioning]]).

## `@Unstable` annotation

New public API **must** be marked `@Unstable` (in addition to `@since`), signalling it may change at
any time. It goes where `@since` goes ([[versioning]]), even on a new member of an existing type that
is already `@Unstable`. Lifecycle rules:

- An API may stay `@Unstable` for at most **one full release cycle**. E.g. an unstable API added in
  N.1 must come out of unstability before N+2 Milestone 1.
- Removing it earlier, once the API is considered stable, is encouraged; deprecation then applies.
- The build **enforces** both halves automatically: it fails when an `@Unstable` has outlived its
  cycle, and it checks that a correctly-formatted `@since` is present (that tag is what dates the
  annotation).

## Evolving an interface without breaking it

When you need to add a method to an existing interface, **prefer Java default methods** over a new
interface plus deprecation of the old one, which forces callers to support both:

- A default method preserves binary compatibility for existing implementors.
- The default implementation should generally **not** throw (e.g. avoid
  `throw new UnsupportedOperationException(...)`), since callers of the default would then fail — that
  is not backward compatibility. Two exceptions: the new method **declares a checked exception**, or it
  documents a runtime exception the call chain is supposed to handle; throwing those from the default
  is fine.

## Deprecation

Deprecating happens in **two steps**:

1. Add `@Deprecated(since = "<version>")` **and** the `@deprecated` Javadoc tag giving why and the
   replacement. The version goes in the annotation only ([[versioning]]). The code stays where it is.
2. Once no XWiki code uses the deprecated API any more — which can be immediately — move it to the
   repo's `-legacy` module.

APIs are **never removed from a legacy module** by default; doing it anyway is decided case by case with
a VOTE. Never put new logic in a legacy module (see [[code-style]]).

### How `-legacy` modules work

Each repo hosts its legacy modules in one place: `xwiki-commons-core/xwiki-commons-legacy/`,
`xwiki-platform-core/xwiki-platform-legacy/`, `xwiki-rendering-legacy/`.

A `-legacy` module is the backward-compatibility companion of a main module. When it only adds
classes, it depends on the main module and declares no feature of it. When it must keep an API that
the main module has dropped, it **weaves the main artifact's bytecode with AspectJ**
(`aspectj-maven-plugin` + `<weaveDependency>`) so the produced legacy jar is a full *replacement* of
the main jar:

- A removed **whole type** is re-added as a plain `.java` file in the legacy module (same package).
- A removed **member** is re-added by an aspect: an inter-type declaration for a concrete class, or a
  companion interface with a `default` method plus `declare parents : <Iface> implements <Companion>`
  for an interface method — each delegating to the replacement.
- A weaving legacy module merges its own `META-INF/components.txt` onto the woven one, excludes the
  main jar from the test classpath, and declares the main artifact once as `<type>pom</type>` (trigger)
  and once as `provided` (weaving source). Because it now bundles the main classes, its
  `xwiki.jacoco.instructionRatio` is pinned low.
- A weaving legacy module, and only a weaving one, declares the main artifact's id
  (`<groupId>:<artifactId>`) in `xwiki.extension.features`. Without it, the Extension Manager does not
  see the main module as installed: an extension depending on it gets a second copy installed, or
  fails to install offline. A non-weaving one that declares it cannot be installed next to a core main
  module, and replaces (uninstalls) an installed one.
- Because the woven legacy jar *replaces* the main jar, the WAR must never contain both: the
  xwiki-platform `xwiki-platform-distribution-war-legacydependencies` pom **bans** the main artifact
  (enforcer `bannedDependencies`) and **excludes** it from the clean dependency tree. So the first
  time a legacy module becomes a weaver, that pom must be updated too.

**Moving an API to legacy needs no Revapi ignore.** A main module wrapped by a weaving legacy module
sets `<xwiki.revapi.skip>true</xwiki.revapi.skip>`, and Revapi runs on the legacy module instead,
comparing the woven jar with its previous release — so the check is on what extensions actually get,
and a failure there means the re-add is not faithful (fix the re-add, never ignore it). Never add an
ignore pre-emptively; the only exception is a downstream consumer (see the last section). The procedure
is `xwiki-fix-deprecation`, then `xwiki-legacy`.

## Choosing the `<criticality>` of a Revapi ignore

**Never add a Revapi ignore without the developer's explicit approval** — the goal is never to break
existing users or extensions, so show them the reported break and why it is acceptable first.

Every ignore added to a repo's `<revapi.differences>` carries a criticality, and **it feeds the release
notes** (`allowed` items are not listed there), so it is not cosmetic:

| Criticality | When |
|---|---|
| `highlight` | a real break we still want to do — existing code using the API will or may fail at runtime, so users must be warned |
| `documented` | a real break, but on `@Unstable` code |
| `allowed` | not a break in our opinion: a semantically-"breaking" but harmless change (e.g. adding an annotation), a Revapi bug/limitation, or an API moved to another Maven module that a downstream consumer still reports (see the last section) |

**Where the ignore goes** — centrally, in the plugin's `<analysisConfiguration>` of the repo's parent pom,
next to the existing ignores, never in the pom of the module that changed: `xwiki-commons-core/pom.xml`, the
root `pom.xml` of xwiki-rendering, `xwiki-platform-core/pom.xml`, and the root `pom.xml` of an extension. An
ignore found in a module pom moves there. When that pom inherits ignores from its own parent (an extension's
root pom does), put `combine.children="append"` on `<analysisConfiguration>`, or Maven silently merges your
`<item>`s *positionally* into the inherited ones and each takes on their `<old>`/`<ignore>`, matching nothing.

**Which releases it targets** — each difference lists the releases first containing the change, one per
branch it is backported to (`19.0.0-rc-1,18.10.2`), in an `observedInVersions` entry of the `<attachments>` of
its `<item>` or of its `<revapi.differences>` group (the item's wins). The Enforcer fails the build when one
lists none, a non-release version, or none above `xwiki.compatibility.previous.version` and up to the project
version (stale, or missing this branch).

## Where Revapi does and does not look

Revapi analyses the primary artifact **and its transitive dependencies**, but only reports differences
on dependency classes the primary artifact's own API *reaches*. Its coverage is **not uniform
per module**: a module can opt out with `<xwiki.revapi.skip>true</xwiki.revapi.skip>`
(every main module wrapped by a weaving `-legacy` module does, the legacy module checking the woven jar
in its place; a non-weaving one checks only its own classes, so its main module keeps its own check).
A downstream module that depends on the **clean** main jar still sees the dropped API as removed when
its own API *reaches* the class, and fails far from the change. The fix is **not** a per-method ignore: exclude the wrapped main
artifact from the Revapi analysis of its dependents, in the `<revapi.filter><archives><exclude>` of the
parent pom they share (e.g. `<item>org\.xwiki\.platform:xwiki-platform-oldcore:.*</item>` in
`xwiki-platform-core/pom.xml`), with a comment saying its API is checked by the legacy module that wraps it.
Per-method `java.method.removed` ignores for moved methods are then useless — remove them. A green build on the changed
module therefore never means "compatible": build the modules depending on it before pushing.
