---
title: Choosing the contrib parent POM version
stability: durable
summary: An xwiki-contrib extension's org.xwiki.contrib:parent-* version is its minimum XWiki version;
  on an LTS use the first version of the branch with its latest parent build (N.10.0-x), not the parent
  of a bugfix release, and check what a parent really builds against.
sources:
  - https://www.xwiki.org/xwiki/bin/view/Documentation/DevGuide/Tutorials/CreatingExtensions/#HChoosingtheParentPOMversion
provenance: official
last-confirmed: 2026-12-13
related: [processes/contrib-projects.md, processes/module-lifecycle.md, conventions/versioning.md]
applies-to: ["**/pom.xml"]
applies-when:
  - '<artifactId>parent-(platform|commons|rendering)[\w-]*</artifactId>'
---

# Choosing the contrib parent POM version

An extension's parent `org.xwiki.contrib:parent-*` is versioned `<minimum XWiki version>[-N]`, each
`-N` a new build of the parent for that XWiki version: the version chosen is the extension's minimum
XWiki version. Use the oldest XWiki version the extension works with, preferably not newer than the
current LTS, and on an LTS **its first version with the latest parent build**: `16.10.0-6`, not
`16.10.5`, which would require XWiki 16.10.5. The `N.10.0-N` line keeps getting fixes after the
branch is no longer supported.

Trap: a parent's name can differ from what it builds against (one `17.10` was built on XWiki
17.10.2), so check the `<version>` of its own `<parent>` before choosing it.
