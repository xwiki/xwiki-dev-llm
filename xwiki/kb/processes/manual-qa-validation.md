---
title: Manual QA Validation of a release — meaning, criterion and storage
stability: durable
summary: What it means for Manual QA to mark an XWiki version Validated or Not validated, which known
  issues block it (data loss, cannot start or upgrade, login broken, important feature unusable), where
  the status and date are stored on the release note, and the LTS branch signal it gives.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/ManualTestStrategy
  - https://dev.xwiki.org/xwiki/bin/view/Community/VersioningAndReleasePractices
  - https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/release-notes/set-manual-qa-validation/
  - https://forum.xwiki.org/t/when-to-drop-the-previous-lts-branches-when-a-new-cycle-lts-is-released/18085/30
provenance: official
last-confirmed: 2026-12-03
related: [testing/manual-tests.md, processes/release-notes.md, processes/release.md]
---

# Manual QA Validation of a release

After running a version's test plan, Manual QA records on its xwiki.org release note whether the version is validated, and tells the committers on the #xwiki Matrix chat. The rules are the "Manual QA Validation" section of the Manual Test Strategy page; the howto is the "Set the Manual QA Validation of a Release Note" page of the Release Notes Application documentation.

- **Stored on the release note's `ReleaseNotes.Code.ReleaseNoteClass` object** (Release Notes Application 2.9+): `qaValidation`, a static list `notTested` (default, no badge) / `validated` / `notValidated`, and `qaValidationDate` (the day testing ended, class format `dd/MM/yyyy`). `GET /xwiki/rest/wikis/xwiki/releasenotes?product=XWiki` lists both for every version. Older release notes may say "validated" only in their "Manual testing" prose, with the fields left `notTested`.
- **A validation is a snapshot of the version on its date.** A problem found later is listed under the release note's "Blocker issues" and the badge stays; a fixing bugfix version is tested and validated in its turn. The strategy page's one exception: whoever handles a later blocker that means people should not use the version switches it from Validated to Not validated. A Not validated version stays so.
- **What blocks it is a known issue that means people should not use the version**: data loss, XWiki cannot start or be upgraded, login broken, or an important feature unusable — whatever the issue's JIRA priority, since every regression of the last two years is a Blocker however small. Other issues stay visible in the release note's "Blocker issues" list; in doubt, ask on the issue or on #xwiki. This criterion is the proposal of the forum topic "When to drop the previous LTS branches when a new cycle LTS is released" (post 30, 2026-11-28): check the strategy page before relying on it.
- Fixes Manual QA cannot test — highly technical, or with no clear steps to reproduce — do not block validation: the release note's "Manual testing" section may list them as not manually tested. A known bug still present in the version is another matter: it blocks when it meets the criterion above, steps to reproduce or not.
- **The first validated N.10.x is a branch signal**: the previous Cycle LTS (N-1.10.x) and the Intermediate LTS (N.4.x) branches then get one last release and are dropped (VersioningAndReleasePractices, "Branch Lifecycle").
