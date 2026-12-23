---
name: xwiki-xar-pages
description: Edit wiki pages shipped inside an XWiki extension's XAR — the .xml files under src/main/resources/ of a xar-packaging module. Use when hand-editing or adding an extension wiki page and you need the conventions and the mvn xar:format / xar:verify workflow (page version stays 1.1, authors, license, encoding, hidden/language rules per page type). For the i18n string content inside those pages use xwiki-translations; for the Maven commands use xwiki-build; to deploy the built XAR to a running instance use xwiki-deploy-extension.
---

# Editing XAR wiki pages

XWiki extensions ship wiki pages as XML files under `src/main/resources/` (directories match space
names), packaged into a **XAR** by a module with `<packaging>xar</packaging>`. These files are
maintained with the **XAR Maven plugin** (`xwiki-commons-tool-xar-plugin`).

## Page version stays `1.1` — never bump it

The page's `<version>` is not a changelog: the extension's own (Maven) version tracks its changes.

## After editing: run `mvn xar:format`

Whenever you hand-edit a page XML, run `mvn xar:format` on that module (e.g.
`mvn -B -ntp xar:format -pl <the-xar-module>`). It normalizes the file so it stays canonical:

- Indents with 2 spaces.
- Sets `author`, `contentAuthor`, `creator` and attachment authors to `xwiki:XWiki.Admin`.
- Forces the document `<version>` to `1.1` and `minorEdit` to `false`.
- Empties `comment`; empties `defaultLanguage` for technical pages (kept for content/translatable pages).
- Removes `date` / `creationDate` / `contentUpdateDate` / attachment date fields (so users don't install
  pages carrying stale dates).
- Adds any missing LGPL license header (when `formatLicense` is enabled).
- Forces the XML declaration to version 1.1 and fixes malformed locales (`pt-BR` → `pt_BR`).

## The build verifies pages: `xar:verify`

`xar:verify` runs in the `verify` phase, so a normal `mvn install` on a xar-packaging module **fails the
build** when a page breaks the conventions; its message names the page and the problem, and `mvn xar:format`
fixes most of them. When a new platform version raises the XAR format version, raise (and backport)
`XWikiDocument.HIGHEST_KNOWN_FORMAT_VERSION`, or that check refuses the pages using it.

Skip it (rarely) with `-Dxar.verify.skip=true`.

## Page types (drive the format/verify language & hidden rules)

- **Technical** (default): `hidden`, empty `defaultLanguage`.
- **Content**: not hidden, non-empty `defaultLanguage`, can have translations.
- **Translatable**: technical page that can have translations — hidden, non-empty `defaultLanguage`
  (defaults to files matching `.*/.*Translations\.xml`).

## Related skills

- **xwiki-build** — the standard Maven commands and profiles for building a XAR module.
- **xwiki-translations** — editing `Translations` pages and i18n string content inside XAR pages
  (those pages are XAR pages, so this `xar:format` / `xar:verify` workflow applies to them too).
- **xwiki-deploy-extension** — deploy the built XAR/JAR to a running XWiki instance.
- **xwiki-rest-api** — read or change pages on a running XWiki instance, not the XAR source files.

## References

- XAR Maven plugin: https://dev.xwiki.org/xwiki/bin/view/Community/XARPlugin
