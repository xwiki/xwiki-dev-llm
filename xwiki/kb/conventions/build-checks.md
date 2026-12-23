---
title: What a module's build output must not contain — reproducible builds
stability: durable
summary: The XWiki build is reproducible since 18.7.0 (it sets project.build.outputTimestamp), so a
  generated or filtered file must hold no other timestamp (no ${maven.build.timestamp}, no build date)
  and nothing that depends on the machine — absolute paths, the configured Maven repositories, the
  current user's name.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices
provenance: official
last-confirmed: 2026-12-23
related: [conventions/code-style.md, conventions/dependencies.md]
applies-when:
  - '\$\{(?:maven\.build\.timestamp|user\.name|user\.home)\}'
  - 'System\.getProperty\(\s*"user\.(?:name|home|dir)"'
---

# What a module's build output must not contain

Running the build, its profiles and the flags that skip a check are the `xwiki-build` skill.

## Reproducible builds: no build date, user name or local path in an output

Since XWiki 18.7.0 the build sets `project.build.outputTimestamp` so that it is reproducible: two
builds of the same sources produce the same artifacts. Anything a module generates or filters into an
artifact (a properties file, a manifest entry, a plugin's output) must therefore hold no timestamp
other than that configured one — no `${maven.build.timestamp}`, no current date — and nothing that
depends on the machine or the person building: absolute directories, the list of configured Maven
repositories, the current user's name.
