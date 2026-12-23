---
title: Release and versioning process (outline)
stability: durable
summary: How XWiki versions and releases its projects at a high level, and which stable branches a
  fix may be backported to. The detailed steps and any current dates/plans/owners are volatile —
  follow the dev-wiki pointers.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/ReleaseProcess
  - https://dev.xwiki.org/xwiki/bin/view/Community/VersioningAndReleasePractices/
  - https://dev.xwiki.org/xwiki/bin/view/Community/SupportStrategy/
  - https://dev.xwiki.org/xwiki/bin/view/Community/SecurityPolicy/
  - https://www.xwiki.org/xwiki/bin/view/Main/Support/
  - https://github.com/xwiki/xwiki-docker#contribute
provenance: official
last-confirmed: 2026-12-02
related: [conventions/versioning.md, conventions/backward-compatibility.md, processes/security-policy.md, processes/release-notes.md]
---

# Release and versioning process (outline)

This is a durable orientation, not a step-by-step runbook. The runbook on the dev wiki is the source
of truth and changes over time — fetch it when actually releasing.

## Durable facts

- **Commons, Rendering and Platform release together** with the **same version number**.
- Version numbering and release cadence: [[versioning]].
- **Backport targets are the LTS branches.** Two LTS lines are maintained in parallel: the
  Intermediate LTS `N.4.x` (branched end of May) and the Cycle LTS `N.10.x` (branched end of
  November) — with master on `N.9`, `N.4.x` and `(N-1).10.x`. Derive them from the root `pom.xml`
  version rather than memorising them.
- **What may be backported** ([rules](https://dev.xwiki.org/xwiki/bin/view/Community/VersioningAndReleasePractices/#HWhattoBackport)):
  a **runtime** change only when it is a bug — `Blocker`s and all security fixes, whatever their score,
  must be, others at the committer's discretion; any other needs a forum proposal or vote, except a JDBC driver
  upgrade or one a backported fix needs. A **non-runtime** change is safe, since no user runs it:
  tests (to keep them aligned), dev scripts and dev code shared by the branches, and the tooling
  (build, test frameworks, quality checks), which goes to every LTS branch that can take it,
  bringing only runtime upgrades known safe.
- **The recent stable branches are not routine backport targets.** A new stable ships every month,
  so an ordinary fix rides the next release instead of paying for an extra one — a release is
  expensive and the wait is under a month. Backport to one only **on demand**: a mistake bad
  enough that a freshly released stable needs a bugfix release now.
- **Only the maintained LTS lines are supported.** A core committer may maintain another branch
  as a [Special Committer Version](https://www.xwiki.org/xwiki/bin/view/Main/Support#HSpecialCommitterVersions)
  (a VOTE per release; not advertised, but in advisories); XWiki SAS committers do so for
  `(N-2).10.x`, CVSS >= 7 security fixes only: their practice, not a project rule. A `backport
  stable-<old>.x` label does not make it a routine target. **Outside its release VOTE, never name
  such a line in public** (PR, JIRA issue or fix version, commit, forum), even to explain an exclusion:
  it implies support. List the targets and stop.
- Released artifacts and snapshots are published to **nexus.xwiki.org** (see [[index]] in
  `servers/`); the Extension Manager consumes them.
- The **official Docker images** ([xwiki/xwiki-docker](https://github.com/xwiki/xwiki-docker#contribute))
  ship with XWiki: a change goes out when the official tags are next updated for an XWiki release,
  in that version's release notes. Released tags are not rebuilt, except ASAP (no announcement
  needed) for a broken image or an important bugfix decided case by case among the committers.
- xwiki-contrib extensions follow their **own** release + documentation process — use the
  `xwiki-contrib-release` skill, which hands the release blog post off to
  `xwiki-contrib-release-blog-post`.

## Volatile — follow the pointer, do not cache

- The **detailed release steps** → https://dev.xwiki.org/xwiki/bin/view/Community/ReleaseProcess;
  performing them through the version's Release Plan → the `xwiki-xs-release` skill.
- **Current release plans / dates** → https://dev.xwiki.org/xwiki/bin/view/ReleasePlans/
- **The current dev version** → read the repo's root `pom.xml` (see [[versioning]]).
- **Role holders** (release managers, who rotate) → the same Release Plans page: its "Next Release
  Managers" section, and the "Release Managers" column of each plan.
