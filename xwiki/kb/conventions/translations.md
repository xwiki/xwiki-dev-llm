---
title: Translation key lifecycle (en_US only, registration, deprecation, moving)
stability: durable
summary: Committers maintain only the en_US bundle (US spelling); translations ship inside the
  extension they translate and a new bundle must also be registered on l10n.xwiki.org + in the Weblate
  sync scripts; keys are never deleted or moved, only deprecated in place.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HTranslationBestPractices
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HTranslationPropertyNaming
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HRenderingMacroTranslations
  - https://dev.xwiki.org/xwiki/bin/view/Community/L10N/Conventions/
provenance: official
last-confirmed: 2026-12-13
related: [conventions/documentation.md, conventions/naming.md, conventions/backward-compatibility.md, conventions/server-side-rendering.md]
applies-to: ["**/ApplicationResources*.properties", "**/*Translations*.xml", "**/*MacroParameters.java"]
---

# Translation key lifecycle

The rendering and escaping side (how to output a translation safely, in which syntax) is the
`xwiki-translations` skill. This file is the lifecycle of the keys themselves.

## What committers maintain

- Only the **en_US** translation. The suffix-less file (`ApplicationResources.properties`, or the
  default `Translations` page) *is* en_US — so use US spelling: "customize", not "customise";
  "color", not "colour".
- All other languages are contributed by the community on **l10n.xwiki.org** (Weblate); do not hand-edit
  a translated file in git.
  Such a translation gets no JIRA issue; a missing key does ([[jira]], *Whether to file an issue at all*).

## Where a translation resource lives

- Translations belong to the **extension holding the content they translate**.
- Wiki-page content → a page named `Translations` (or `*Translations` when several are needed) in the
  application's space, registered with an `XWiki.TranslationDocumentClass` xobject. Special case: an
  extension made only of wiki macros, which live in the `Macros` space — its Translations page goes in
  that same space.
- `.vm` or Java content → `src/main/resources/ApplicationResources.properties` (so it lands at the jar
  root); for a `xwiki-platform-web-templates` template, `xwiki-platform-web-war`'s, **not oldcore's**.
- A **new** resource must additionally be declared on l10n.xwiki.org **and** in the Weblate
  synchronization scripts, otherwise it never gets translated.
- Key names follow the L10N Conventions page (see `sources:`).

## Macro descriptors

Every macro, Java or wiki, needs a key for each descriptor text the macro dialog shows (see
`sources:`): `rendering.macro.<id>.name`, `.description`, `.content.description`,
`.parameter.<name>.name`, `.parameter.<name>.description`, `.parameter.<name>.value.<VALUE>` (enum
values), `.group.<groupId>.name`. Keys carry the macro id, so a parameter added to a shared bean needs
them for every macro using it (all script macros for `ScriptMacroParameters`). Name and description
fall back to the source text, so their absence goes unnoticed in English; enum values and groups fall
back to the raw constant or id.

## Deprecating, renaming, never moving

- **Never delete a key in place.** Move it to the **deprecated section** at the end of the file, under
  a `## until <version that deprecated it>` header inside the `#@deprecatedstart` block (add the
  section if the file has none). A source-file convention only: Weblate ignores the marker.
- **Renaming** = the same move, plus a `#@deprecated <new.key>` comment above the old key pointing at
  the replacement.
- **Do not move keys** between files/extensions (existing extensions reference them), **nor change a
  key's meaning or add parameters** (the other locales would keep the old text): deprecate the old key
  and create a new one. Copy the existing translated values over to it in the source files, unless the
  message format changed, and commit them — a commit hook syncs them to l10n.xwiki.org.
