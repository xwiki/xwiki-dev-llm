---
title: Security severity & disclosure process
stability: durable
summary: How XWiki rates security issues (CVSS 4) and the rule that a vulnerability is never revealed
  publicly until disclosure — obfuscated commit messages and restricted JIRA security issues.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/SecurityPolicy/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices
verify: |
  Every CVSS metric value and the Critical/Major threshold are set by policy and can be refined by
  the community. Do not score from this file: read the Security Policy's "Best practices for
  computing CVSS" section (linked in the scoring section) and take each metric from it. What is kept
  below is XWiki's *interpretation* — how its rights map onto the scale, and the traps — not values.
provenance: official
last-confirmed: 2026-11-20
related: [conventions/security.md, conventions/commit-messages.md, servers/jira.md, servers/index.md]
---

# Security severity & disclosure process

## Do not disclose a vulnerability publicly until it is disclosed (durable rule)

XWiki repos are public, so a fix can be a zero-day signpost. Until the issue is officially disclosed:

- **Never describe the vulnerability in anything public** — commit messages, code comments
  ([[code-comments]]), branch names, PR titles/descriptions, GitHub issues/comments, public
  forum/chat. Use an **obfuscated** commit message that says *what* changed mechanically, not *that
  it closes a security hole* or *how it was exploitable*. A pushed branch is public at once
  (ci.xwiki.org names a job after it) and its name stays on its PR for good: name it neutrally
  before the first push.
- Track the real issue as a **JIRA issue with a restricted security level** (visible only to the
  security group), not as a public ticket. Security discussion happens in the
  private Security forum category; security@xwiki.org stays the address where anyone can report
  (see [[index]] in `servers/`).
- The **published advisory** carries no PoC either (no exploit request, payload or reproduction
  steps — only the affected feature, attack vector, requirements and impact), even after
  disclosure: scanners import advisories and replay their PoCs. The PoC stays in the JIRA issue.
  The Security Policy's "Security Advisory template and information" section has required this
  since October 2026, so past advisories (often with one) are no model for it. Drafting details:
  the `xwiki-security-advisory` skill.
- **Release notes and announcements never list a release's security issues, but their summary
  gives the highest CVSS score among them** (Security Policy, "How do I know if I need to
  upgrade?"), so administrators can decide to upgrade. The Policy words it for XWiki Standard; it
  holds for xwiki-contrib extensions too (version page notes and blog post). The sentence, on one line:

  ```
  This release contains security fixes, with the [[highest severity being N/10>>doc:dev:Community.SecurityPolicy.WebHome||anchor="HSeverity"]].
  ```

  N is the max of JIRA's **CVSS Score** over the `labels = security` issues of the version,
  cross-checked with the repository security advisories; an unscored one is usually solved by
  another issue (its "Solved By" link) or not confidential at all. OpenProject has no confidential
  work packages, so a project there tracks the vulnerability in the GHSA only, behind a work package
  that does not reveal it: take N from the GHSA. Confidential JIRA issues get no change-list bullet.

## One vulnerability per confidential JIRA issue

Removing the Confidential level makes the issue's whole history public: description, comments,
field changes and attachments. Editing a detail out does not remove it from the history. So a
confidential issue holds only what is disclosed together:

- One vulnerability per issue, as defined by
  [CNA rules 4.1.9 and 4.1.10](https://www.cve.org/ResourcesSupport/AllResources/CNARules#section_4-1_Vulnerability_Determination):
  problems that cannot be fixed independently, or that only occur together, are one vulnerability.
  An independently fixable one found later gets its own confidential issue, never a comment on an
  existing one.
- **Splitting** an issue whose history covers several: one new self-contained confidential issue per
  vulnerability, crediting the original reporter and linked to the original ("is related to"). Close
  the original as Duplicate, with a comment saying it was split and stays confidential until every
  split issue is disclosed. It is then made public on a best-effort basis.

## Merging a non-committer's security pull request

Such a PR lives in the **temporary private fork** of the GitHub security advisory, and it is **not
merged through the GitHub UI** — the UI gives too little control over the merge message (which must
stay obfuscated, per the rule above). Do it by hand:

```
git remote add ghsa-xxxx-xxxx-xxxx git@github.com:xwiki/xwiki-platform-ghsa-xxxx-xxxx-xxxx.git
git fetch ghsa-xxxx-xxxx-xxxx
git merge --squash ghsa-xxxx-xxxx-xxxx/<branch>
# adjust what needs adjusting (e.g. @since tags), then:
git commit --author="Contributor Name <contributor@example.org>"   # credit the contributor
git push origin <branch>
git remote remove ghsa-xxxx-xxxx-xxxx
```

The squash commit's message defaults to every original message concatenated — replace it with one
clean (obfuscated) message. Finish with **"Delete temporary private fork"** on the GitHub advisory.

## Severity scoring — CVSS 4 (read the source before scoring)

XWiki **fixes several metric values by policy**, and they do not match a calculator's defaults or
generic CVSS instinct. So never score from memory: read
[Best practices for computing CVSS](https://dev.xwiki.org/xwiki/bin/view/Community/SecurityPolicy/#HBestpracticesforcomputingCVSS)
first and take **every** metric from it, then compute with a CVSS 4 calculator. What follows is only
which metrics are constrained and where the traps are — never a substitute for that read.

- **Attack Vector** is fixed by policy for every XWiki vulnerability — take it from the source
  rather than reasoning about the exploit path.
- **Privileges Required** maps CVSS's discrete scale to XWiki's continuum of rights:
  *None* = doable by Guest (incl. Guest with Comment right); *Low* = a registered user with standard
  rights; *High* = needs more than standard rights (e.g. Script right on 14.10+, space admin, wiki
  Delete). "Standard rights" means the bundled XWiki Standard scheme.
- Some **vulnerability classes fix their impact metrics outright** (XSS and SSRF both do), on the
  subsequent system as well as the vulnerable one. The trap: asserting high *subsequent* impact
  claims the finding is code execution rather than XSS, so it has to be established, never assumed.
- A **right required to exploit** can cap the impacts (Script right does): escalating from a right
  that is already powerful is not scored as critical. The trap: a right the attack *yields* never
  caps.
- Score the impacts from what the attacker **can achieve**, never from what the PoC printed: a
  Guest gaining script execution is scored by what that execution reaches, not lowered for lacking
  programming right, and a probe proving that code runs says nothing about its reach. An unassessed
  impact is an open question to raise, not a default *Low*.
- **Attack Complexity**, **Attack Requirements** and **User Interaction** have no XWiki best practice
  — use the official CVSS definitions. Merely *viewing* a page is **passive** interaction, not none.
- The trap with **Attack Complexity**: it describes a protection the attacker must defeat (e.g. a
  secret to guess), never the fact that the attacker holds a privilege — Privileges Required
  already encodes that, and counting it twice understates the finding.
- The trap with **Attack Requirements**: before setting it to *Present* because of the wiki's access
  setup, check the usual setups — public wiki, Guest view denied in the global rights, and "Prevent
  unregistered users from viewing pages". They differ, since some bundled pages carry their own
  rights for Guest.
- **Critical** vs **Major** is split by the CVSS score (Critical at the higher band); a committer may
  raise to Critical below the threshold for high system impact or another strong argument, and an
  actively-exploited issue may be classed **Blocker**.

The JIRA issue records the result in **"CVSS Vector"** (`customfield_11870`) and **"CVSS Score"**
(`customfield_11871`, a **number** — `8.7`, not `"8.7"` or `8.7 High` — the one the vector computes
to), updated with `PUT /rest/api/2/issue/<KEY>` and `{"fields": {"customfield_11870": "CVSS:4.0/…",
"customfield_11871": 8.7}}`. The ids are instance-specific: if one is rejected, find it with `GET
/rest/api/2/field`.

## JIRA security labels

`security`, plus one `attacker_*` label (what the attacker needs) and one or more `attack_*` (what
they achieve), per the policy's "Types of attackers/attacks":

- `attacker_guest` no login; `attacker_account` logged in; `attacker_view` view right on the target;
  `attacker_comment` logged in with comment right; `attacker_edit` edit right; `attacker_script`
  script right; `attacker_socialeng` physical access to the device.
- `attack_stability` (DoS), `attack_escalation` (permanently gaining rights), `attack_login` (logging
  in as another user), `attack_xss` (any code injection), `attack_impersonation` (acting with another
  user's rights), `attack_dataleak` (reading what should not be viewable), `attack_spam`.
- **Exactly one** `attacker_*`: the lowest privilege the whole chain needs. A case the policy does not
  name maps onto these: admin is `attacker_script` (it implies script right); RCE, HQL/XWQL and
  template injection are `attack_xss`; resource exhaustion is `attack_stability`; session fixation and
  account takeover are `attack_login`; SSRF is usually `attack_dataleak`; CSRF, author restamping and
  confused deputies are `attack_impersonation`.
- `security_external_report` — reported by someone outside the security team (security@, a GHSA
  private report, a forum message…), including an issue a committer filed on their behalf.

## Who can read a confidential issue

The **Security Level** field (`security`) set to the confidential level restricts the issue to the
security group. An outside person is given access through **Special Allowed Users**
(`customfield_11570`, a user list) — for a later reporter of the same vulnerability, only when the
issue reveals nothing beyond what they reported themselves. Whether being the issue's **Reporter**
is enough on its own is unconfirmed: ask before relying on it. The level's exact name and the
security group's name are visible only to an authenticated member; the `xwiki-jira` skill's REST
reference says how to look them up.

## Related

- [[security]] — the secure-coding conventions (escaping, untrusted input, right checks) that prevent
  these issues in the first place.
- [[commit-messages]] — the normal commit convention; security fixes are the obfuscated exception.