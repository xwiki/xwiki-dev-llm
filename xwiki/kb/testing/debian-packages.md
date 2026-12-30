---
title: Testing a change of the Debian packages
stability: durable
summary: How to prove a change of the XWiki Debian packages (Tomcat, xjetty, systemd service) with their
  automated test, and the ways a run silently tests other packages than yours.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/Testing/DockerTesting/
provenance: official
last-confirmed: 2026-12-30
applies-to: ["**/xwiki-platform-distribution-debian/**"]
related: [testing/running-docker-its.md, testing/strategy.md]
---

# Testing a change of the Debian packages

The packages have their own Docker test (no `@UITest`, no browser), which installs them in a container
running systemd. Run it from `xwiki-platform-distribution/xwiki-platform-distribution-debian`, so that it
gets the packages you just built (a few minutes):

```bash
mvn clean verify -U -B -ntp -Plegacy,integration-tests,docker
```

This only tests the most recent Tomcat, with MariaDB: select what you changed, e.g.
`-Dxwiki.test.ui.servletEngine=jetty` for the xjetty packages. The other properties (database, Tomcat and Java
versions, `xwiki.test.debian.system` for the distribution) are in the "Debian Packages" section of the Docker
testing page.

- **Building only the `-test-docker` module tests the last published snapshots**, not your change. Without
  `-U` it can even mix two of them: `apt` then fails with `unmet dependencies … xwiki-common (= …)`.
- The WAR in the packages is resolved from `~/.m2` or Nexus: to test a change of another module, `install` that
  module and `xwiki-platform-distribution-war` first.
- The log of the service is in the test module's `target/service.log`.
