---
title: When to ask for the other committers' agreement (proposal, vote, lazy consensus)
stability: durable
summary: >-
  When a change deserves a forum proposal or a vote before the work starts, and when lazy consensus is
  enough. The developer judges.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices
  - https://dev.xwiki.org/xwiki/bin/view/Community/Committership
provenance: official
last-confirmed: 2026-12-24
related: [processes/release.md, processes/contrib-projects.md, conventions/backward-compatibility.md]
---

# When to ask for the other committers' agreement

**The developer judges** ([Roadmap](https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HRoadmap),
[Voting](https://dev.xwiki.org/xwiki/bin/view/Community/Committership#HVoting)):

- **A forum proposal is recommended** before introducing something important. Examples, not a complete
  list: a new public API (especially for a new module), a new UI design, a new feature, a change that
  breaks an existing behavior.
- **Otherwise lazy consensus applies**: no proposal when the author judges that everyone would agree, but
  they must be ready to revert if someone objects.
- **A vote** is for big changes, and is mandatory to add or remove a committer.

What may go to a stable branch has its own rule: [[release]]. Writing the topic: the `xwiki-forum` skill.
