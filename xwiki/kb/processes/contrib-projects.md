---
title: xwiki-contrib projects — requesting, naming, creating, committers
stability: durable
summary: How a new xwiki-contrib project is requested on the forum and named (repository name, the
  org.xwiki.contrib.<name> groupId), what an organization owner creates for it (GitHub repository from
  the template, committers through xwiki-committers, JIRA project copied from LATEX, Matrix room), and
  how committer changes are applied, with the jira.xwiki.org key-length trap.
sources:
  - https://contrib.xwiki.org/xwiki/bin/view/Main/RequestingAProject
  - https://contrib.xwiki.org/xwiki/bin/view/Main/Administration
  - https://contrib.xwiki.org/xwiki/bin/view/Main/Committers
  - https://contrib.xwiki.org/xwiki/bin/view/Main/ReleasingAProject
provenance: official
last-confirmed: 2026-12-09
related: [conventions/naming.md, processes/module-lifecycle.md, servers/jira.md, conventions/versioning.md]
---

# xwiki-contrib projects

The `xwiki-contrib` GitHub organization hosts the extensions anyone can start. Its administrators are
the organization owners, who are the core committers. The `xwiki-contrib-create-project` skill does
the creation; this file holds the rules it applies.

## Requesting a project

A forum topic in the Development category with the `contrib` tag. It gives:

- the project name and a short description, plus its extensions.xwiki.org page if it already has one;
- the tools wanted: GitHub repository, JIRA project, CI job, Sonar report, l10n translations;
- the committers, each with a GitHub username and, when a JIRA project is wanted, a JIRA username.

The people named become the repository's committers **without a vote**. The request is not a vote
either, so there is no waiting period: an administrator creates the project once the request is
complete.

## Choosing the name

- One short "business" word (`forum`), else joined words (`filemanager`) or dash-separated ones
  (`multiselect-suggest`). Not tied to the extension type: other module types may be added later, so
  not `figure-macro`.
- No `xwiki-` prefix (it marks the `xwiki` organization's core repositories), nor as a suffix.
- No type prefix (`application-`, `macro-`, `api-`): repositories created before 16 May 2023 use one,
  and are not a model.
- A name already taken: add the code to that repository as a sub-module when it is the same domain
  and release lifecycle, else choose another name.
- Reserved: `icon-themes` and `color-themes` hold every theme of their kind, each in an
  `icon-theme-<yyy>` / `color-theme-<yyy>` directory, all released together with one version.

## groupId and Java packages

A new project's groupId is **`org.xwiki.contrib.<name>`**, where `<name>` is the repository name
without its dashes (`app-launcher` → `org.xwiki.contrib.applauncher`), **even with a single
module**, so that adding modules never renames the groupId. Java packages use the same prefix.
Projects created before this rule keep their groupId. A project of a certain size and visibility can
get one outside contrib, `org.xwiki.<name>`.

## Creating a project

An organization owner creates what the request asks for:

- **GitHub repository**: public, owned by `xwiki-contrib`, created from the
  `xwiki-contrib/github-template-repository` template, named and described per the rules above. In its
  settings, Wiki, Issues and Projects are off, and "Email notifications" sends to the
  notifications address of xwiki.org (written `notifications AT xwiki DOT org` on the wiki). No
  access is given by hand.
- **Committers**: a pull request on `xwiki/xwiki-committers` adds the repository to
  `xwiki-contrib.yaml` with the requested GitHub usernames as committers, adds anyone missing to
  `people.yaml` with their JIRA username, records the JIRA project's key (`jira:`) when one is
  created, and links the forum request. Once merged, the team sync
  (below) creates `<repository>-committers` with Admin on the repository, `core-committers` gets Admin
  on it too, and the ruleset sync protects its `master`, `stable-*` and default branches against
  force-pushes and deletion.
- **JIRA project**, if requested: "Create with shared configuration" from the **LATEX** project, a
  first version **`1.0.0`** (three parts, `conventions/versioning.md`), the contributed-projects
  category (the one LATEX is in), and a committer as the mandatory Project Lead, which means nothing
  else: the project has a group of committers, no lead. The JIRA sync (below) gives that group the
  project's Committers and Administrators roles, so that they release versions, administer the project
  and handle confidential issues (`processes/security-policy.md`). It finds the project through
  the repository's `jira:` key in `xwiki-contrib.yaml`, which is why a new project's is recorded
  there: a new repository has no `pom.xml` naming it yet. The LATEX configuration also gives these roles to the `contrib-committers`
  and `xwiki-committers` groups.
- **Matrix room**, only if requested and the project is large enough: public, with the address agreed
  in the request.

Trap: **a jira.xwiki.org project key has at most 10 characters** (every key there does; JIRA's
default limit), so a requested `APPLAUNCHER` cannot be created: ask for a shorter one.

## Committer changes

Every committer, emeritus and core committer is in `xwiki/xwiki-committers`: `xwiki-contrib.yaml`
(per repository; a repository missing from it has no committers), `xwiki.yaml` (core) and
`people.yaml` (each person's usernames on our servers, keyed by GitHub login). Every change is a pull
request linking the vote, or for a move to emeritus the forum notice; an organization owner checks
the link, merges it, then runs the syncs of that repository, each a dry run unless `--apply` is passed:
`scripts/sync-github-teams.mjs` and `scripts/sync-github-rulesets.mjs` with an owner token in
`GH_TOKEN`, `scripts/sync-jira-groups.mjs` with a JIRA administrator token in `JIRA_API_TOKEN`. The
team sync makes the GitHub teams match the lists, and reverts access changes made outside them. The
JIRA sync gives each project a `contrib-<key>-committers` group of its committers' JIRA usernames; its
dry run prints the project it found for each repository (its `jira:` key, else its `pom.xml`, else its
commits), which is what grants them administration: check it.

Core committers have access to every repository through `core-committers`, without a vote, and are
**listed** on a repository only when they worked on it in the past 3 years. A new committer is
proposed by one of the repository's committers in a private forum message to its committers and the
`core-committers` group, under the Committership voting rules with that repository's committers
binding (fewer than 3 committers: one +1 and no -1 passes; a core committer's -1 is binding).
