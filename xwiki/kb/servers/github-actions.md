---
title: GitHub Actions — the pull_request_target Actions policy
stability: durable
summary: GitHub blocks pull_request_target on public repositories that no Actions policy covers, so
  the xwiki pull request workflows on it depend on an organization policy; a blocked run ends as
  startup_failure with no job and cannot be re-run.
sources:
  - https://github.com/xwiki/.github#which-repositories-use-this
  - https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target
  - https://docs.github.com/en/actions/how-tos/administer/control-workflow-execution
provenance: official
last-confirmed: 2026-12-16
related: [servers/index.md]
applies-to: [".github/workflows/*.yml", ".github/workflows/*.yaml"]
applies-when:
  - '\bpull_request_target\b'
---

# GitHub Actions: the pull_request_target Actions policy

The pull request workflows of xwiki-commons, xwiki-rendering and xwiki-platform are stubs calling
the shared workflows of [xwiki/.github](https://github.com/xwiki/.github), whose README documents
them. Two of them, `quality-pr-sonar.yml` and `backport.yml`, run on `pull_request_target`.

## Blocked by default

- Since 2 December 2026, GitHub blocks `pull_request_target` on **public** repositories that no
  Actions policy covers. Private repositories, such as the GHSA forks, are not affected.
- **Symptom:** the run ends as `startup_failure` with no job, and the run page (not the API) says
  "GitHub restricts `pull_request_target` on public repositories by default". Such a run **cannot be
  re-run**: the pull request needs a new event, such as a push or a close and reopen.
- The `xwiki` organization allows those two workflows in those three repositories through one Actions
  policy, described in the xwiki/.github README. A repository or workflow added on that trigger needs
  a policy, or every run fails at startup. A policy's event rule is an allowlist, so it covers only
  workflows that trigger on nothing else. It allows each of its workflows in each of its
  repositories, so a workflow of another repository gets a policy of its own rather than widening
  one. `xwiki-contrib` has no such policy.
- Read the policies with `gh api -H 'X-GitHub-Api-Version: 2026-03-10' orgs/<org>/actions/policies`
  (organization admin).
