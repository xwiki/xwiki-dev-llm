---
title: Code style and structural conventions
stability: durable
summary: Line length, license headers, import order, Javadoc form, file encoding, Optional and JSpecify
  nullability, clone/equals/hashCode/toString, the component system, the javax→jakarta migration, the
  -legacy module rules, and suppressing Checkstyle or Sonar warnings in XWiki Java code.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle
  - https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/JavaCodeStyle/#HAlwayswriteJavadoconseverallines
  - https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/JavaCodeStyle/#HImports
  - https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/JavaScriptCodeStyle
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HCopyrightheaderinsourcefiles
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HFileencoding
provenance: official
last-confirmed: 2026-12-23
related: [conventions/backward-compatibility.md, architecture/component-system.md, conventions/code-comments.md, sonarqube/index.md]
applies-to: ["**/*.java", "**/pom.xml"]
applies-when:
  - '^import\s+(?:static\s+)?[\w.]+\.\*;'
  - '^import\s+javax\.(?:inject|annotation|servlet|ws\.rs|validation)\.'
  - '@SuppressWarnings\(\s*"java:'
  - '^\s*/\*\*\s*\S.*\*/\s*$'
  - '\bsonar\.issue\.ignore\b'
  - '\bCloneable\b'
  - '\bToStringBuilder\b'
  - '//\s*CHECKSTYLE:'
---

# Code style and structural conventions

The concise, always-on version of these rules is injected into every XWiki session via
`instructions/xwiki-org.md`. This is the expandable home; the dev wiki `CodeStyle` page is the
authoritative source of truth.

## Formatting

- **Lines must not exceed 120 characters** in source files — enforced by Checkstyle, which runs in the
  default build. Prose outside source files is never hard-wrapped (`instructions/xwiki-org.md`).
- **LGPL license headers** are required on **every** file, configuration files and dotfiles (e.g.
  `.editorconfig`) included, unless its format has no comment syntax (e.g. JSON). `license-maven-plugin`
  only checks the files its includes match (POMs and some `src/**` types), so add a header by hand to
  any other file; `mvn license:format -B -ntp` adds the missing ones it checks. The comment syntax
  depends on the file type: `/* … */` for Java & JavaScript, `<!-- … -->` for XML & Vue, `#` for shell
  scripts, `.properties` and YAML, `REM` for `.bat`, `##` for Velocity.

## Imports: order and grouping

One import per class or interface, never `.*`, in groups separated by a blank line, in this order:
`java.*`, `javax.*`, `jakarta.*`, `org.*`, `com.*`, any other package, then all `import static` last.
Checkstyle fails the build on a wrong order, and on a `.*` import in main sources (test sources are
checked for the order only). The IDE settings that follow it are `codestyle-idea.xml` (IntelliJ) and
`eclipse.importorder` (Eclipse) in `xwiki-commons-tool-verification-resources`.

## Comment formatting

- **A Javadoc comment is always multi-line, never the one-line `/** text */` form** — even for a
  single sentence on a private constant, and even in a test:

  ```java
  /**
   * Characters that might break the layout.
   */
  private static final Pattern BAD_CHARACTERS = …;
  ```

  Checkstyle fails the build on the one-line form (`RegexpSinglelineJava` in `checkstyle.xml` and
  `checkstyle-test.xml`). Where the parent POM predates that check (an older contrib extension),
  **convert the one-line comments of the files you touch as part of your change.**

## File encoding

- **Java sources (main, test, AspectJ): UTF-8, non-ASCII allowed** — except invisible or ambiguous
  characters (controls other than tab/LF/CR, U+00A0, U+00AD, zero-width, bidi controls, BOM), which
  must be written `\uXXXX`: they hide bugs or malicious code from review. Checkstyle enforces it.
- **`.properties` files, translation bundles included: ISO-8859-1**, the encoding they are loaded
  with; anything outside it is written `\uXXXX`. Checkstyle fails the build on a UTF-8 one. The
  repos' `.editorconfig` declares both rules, but agents do not honor it.
- **Wiki document sources: UTF-8.**
- Other XML files declare their encoding in the `<?xml?>` header, UTF-8 whenever possible; all other
  textual resources are UTF-8 with as few non-ASCII characters as possible.

## Rendering macros

A macro for XWiki Platform is written **in Java**, not as a wiki page (wiki macros lack most of what a
platform macro needs — see the comparison table on the dev wiki).

## Use the component system, not context passing

Use the XWiki **Component system** (`@Component`, `@Inject`, `@Role`, declared in
`META-INF/components.txt`) rather than passing context objects around in new code. See
[[component-system]] for how it works.

## Null and `Optional` in APIs

- A method that can return nothing returns **`Optional`** (a deviation needs a reason) — **except one
  callable from Velocity** (a script service, anything a script reaches): Velocity cannot handle
  `Optional` until XCOMMONS-1930 is fixed, so it returns `null`, annotated `@Nullable`.
- Nullability is annotated with **JSpecify** (`org.jspecify.annotations.Nullable`), never
  `javax.annotation.*` (JSR-305) nor `jakarta.annotation.*`: the jakarta rule below does not cover it.
  `@Nullable` goes on the API contract (the interface or abstract method), not again on the
  implementation; no `@CheckForNull` (Sonar already takes JSpecify's `@Nullable` as strong).
  `@NullMarked` (usually in `package-info.java`) is adopted one module at a time, never blanket on a
  legacy module such as oldcore.

## Copying an object: no `clone()`

- Never implement `clone()`/`Cloneable` (Sonar `java:S2975`): write a copy constructor or a `copy()`
  method. Deprecate an existing `clone()` in favour of one progressively, where compatibility
  allows. Its Sonar findings are marked Accepted.

## javax → jakarta migration

The project is **migrating away from `javax.*` in favour of `jakarta.*`**. In new code prefer the
`jakarta.*` namespaces — e.g. `jakarta.inject.*` (not `javax.inject.*`) for `@Inject`, `@Named`,
`Provider`, and likewise for other migrated `javax`→`jakarta` packages.

## -legacy modules

`-legacy` modules only **re-export deprecated APIs** for backward compatibility:

- Never add new logic in a `-legacy` module.
- Non-legacy modules must **not** depend on legacy ones.
- The `legacy` Maven profile includes these modules and is almost always needed in a build.

## Backward compatibility

Public API changes are checked for binary/semantic compatibility by **Revapi**, which runs in the
default build. See [[backward-compatibility]] for the policy, the `@Unstable` lifecycle, the
default-method pattern for evolving interfaces, and who may use `internal` packages.

## Suppressing a static-analysis warning

When a SonarQube/SonarCloud rule genuinely does not apply to a piece of code, **retire it in the code,
not in the analysis tool**: add `@SuppressWarnings("java:SXXXX")` with a `//` comment immediately
above the annotation stating *why*. Marking the issue *Accepted* in SonarCloud alone hides the
reasoning from the next developer, who will try to "fix" it again.

Conventions (all verifiable with `grep -rn -B4 '@SuppressWarnings("java:S'`):

- The annotation argument is the **rule key**, e.g. `@SuppressWarnings("java:S5785")`.
- The justifying `//` comment goes **directly above the annotation**, which is placed last before the
  declaration (after `@Override` / `@Test` if present).
- **Prefer method-level scope over class-level**, so the rest of the file stays covered by the rule.
- The comment states the reason as it applies to the code now — see [[code-comments]].

A Checkstyle suppression is a different mechanism and does not affect Sonar: a class-level
`@SuppressWarnings("checkstyle:MultipleStringLiterals")` does **not** suppress `java:S1192`. Where no
annotation is allowed (a statement), `// CHECKSTYLE:<Rule>` skips the next line and
`// CHECKSTYLE:<Rule>(n)` the next n, below the `//` comment stating why. A Sonar issue on such a
statement, where `@SuppressWarnings` cannot go, is an exception: it is marked in the SonarCloud UI.

When the same reason would be repeated at many sites, silence the rule once instead: declare it in the
`<properties>` of the xwiki-commons **root** `pom.xml` (SonarQube only honours issue exclusions on the
analysis root; rendering and platform inherit them) as a `sonar.issue.ignore.multicriteria` entry, with
the reason in an XML comment — never in the SonarCloud UI, where it would apply silently to every branch:

```xml
<sonar.issue.ignore.multicriteria>e1,e2</sonar.issue.ignore.multicriteria>
<sonar.issue.ignore.multicriteria.e1.ruleKey>java:S1133</sonar.issue.ignore.multicriteria.e1.ruleKey>
<sonar.issue.ignore.multicriteria.e1.resourceKey>
  **/xwiki-*-legacy-*/**/*.java
</sonar.issue.ignore.multicriteria.e1.resourceKey>
```

`verify:` `grep -A3 'sonar.issue.ignore' pom.xml` lists the current entries and their reasons — mostly
rules scoped to the `-legacy` modules, which exist to keep publishing an old API shape unchanged.
Adding an entry has to be merged to every maintained branch, or those branches keep reporting it.

Which rules are worth suppressing rather than fixing is in [[index]] (the SonarQube corpus); the
procedure is the `xwiki-fix-sonarqube-issue` skill.

## Related

- [[code-comments]] — what to write (and never write) in code comments.
- [[versioning]] — `@since` / `@Deprecated(since=…)` rules.
- [[naming]] — Maven/npm/configuration-property/UIXP/skin/icon naming.
- [[frontend]] — the JavaScript, HTML/CSS and accessibility equivalents of this file.
