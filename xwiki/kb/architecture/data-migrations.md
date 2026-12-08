---
title: Data migrations and the document-queueing pattern
stability: durable
summary: A Hibernate data migration runs once per wiki at startup; AbstractDocumentsMigration only
  queues documents into the async indexing queue and a TaskConsumer does the work later. Three rules
  keep such a pair from being a silent no-op, and only a real cross-engine upgrade proves it works.
sources:
  - https://github.com/xwiki/xwiki-platform/blob/master/xwiki-platform-core/xwiki-platform-oldcore/src/main/java/org/xwiki/internal/migration/AbstractDocumentsMigration.java
provenance: official
last-confirmed: 2026-12-08
related: [architecture/wiki-application-data.md, architecture/component-system.md, testing/strategy.md]
applies-to: ["**/src/main/java/**/*Migration*.java"]
---

# Data migrations and the document-queueing pattern

A Hibernate data migration is a component named `R<version>XWIKI<issue>` declaring a
`XWikiDBVersion`; `HibernateDataMigrationManager` runs those above the stored version **once per
wiki** at startup, when `xwiki.cfg` sets `xwiki.store.migration=1`. A migration of wiki pages
shipped by an application is a different thing: see `wiki-application-data`.

Put it in the module whose data it changes — `xwiki-platform-oldcore`
(`com.xpn.xwiki.store.migration.hibernate`) for the core store, else the feature's own module, in a
`migration` package — extending `AbstractHibernateDataMigration`, and register it in that module's
`META-INF/components.txt`. The class is `R<version>XWIKI<issue>DataMigration`, and `getVersion()`
returns the same `<version>`: the release introducing it, two digits each for major, minor and
bugfix, then a 3-digit counter for several migrations in one release (`R180900001XWIKI25211`: the
second one of 18.9.0).

`AbstractDocumentsMigration` subclasses change **no document**: `selectDocuments()` feeds
`TaskManager.addTask(...)`, which only writes rows into the async indexing queue, and a
`TaskConsumer` registered under the task type does the real work later. So the migration reporting
success does not mean the data changed, and the two halves fail independently.

Three rules keep such a pair from being a no-op:

1. **Pass `""`, never `null`, as the locale of `resolveDocumentReference(reference, locale)`.**
   `LocaleUtils.toLocale(null)` *returns* null instead of throwing, so the reference resolves to
   `Optional.empty()` and the document is not queued (symptom: a `Failed to resolve document reference
   [...] with locale [null]` WARN per document, then `[0] documents queued`). `""`/ROOT is also the
   right target: only the original document holds XObjects, and `XWikiDocument.getId()` appends the
   locale to the hashed key only when it is not ROOT.
2. **A `TaskConsumer` comparing resolved references must inject `@Named("current")`.** Given a
   *locally* serialized reference the default resolver uses the default wiki, so on a subwiki nothing
   ever matches and every subwiki is skipped — invisible on the main wiki, where the two coincide.
   `TaskExecutor` sets the context wiki from the task before calling `consume()`.
3. **Guard possibly-empty strings in HQL with `length(x) > 0`, not `<> ''`** — Oracle stores the
   empty string as NULL, so `<> ''` never matches there.

Unit tests cannot catch rules 1 and 2 (a mocked resolver behaves the same whichever implementation is
injected), so only a **real upgrade** from the previous version proves the migration — run on a
**subwiki as well as the main wiki**, asserting only once the **task queue is drained**, and on
**Oracle**.
