---
name: xwiki-contrib-create-project
description: Create a new xwiki-contrib project from its forum request — "handle the contrib project request in forum topic 19194", "create the contrib project X asks for", "set up a new xwiki-contrib repository". For an xwiki-contrib organization owner. Checks the request against the contrib rules (name, groupId, JIRA key, committers' usernames), then, after one approval of the plan, creates the GitHub repository from the template, opens and merges the xwiki-committers pull request and runs the syncs, creates the JIRA project copied from LATEX, lists what has no API, and answers the request on the forum, asking for what is missing and marking the reply that completes it as the solution. Not for releasing a contrib extension (xwiki-contrib-release), nor for moving existing code into xwiki-contrib (kb/processes/module-lifecycle.md). For the forum post mechanics it relies on xwiki-forum; for JIRA access on xwiki-jira.
---

# Create an xwiki-contrib project

The rules — what a request holds, the naming and groupId rules, what is created and how committers are
recorded — are in `kb/processes/contrib-projects.md`: read it first, it is the reference this skill
applies. Its upstream is contrib.xwiki.org (RequestingAProject, Administration): when the two
disagree, the wiki wins, and say so.

Everything created here is public and hard to undo (a repository name, a JIRA key, a forum post), so
nothing is written before the developer approves the plan, and no post goes out before they approve
its exact text.

## 1. Preconditions

- The developer is an **owner of the `xwiki-contrib` organization** (`role: admin` in
  `gh api orgs/xwiki-contrib/memberships/<login>`): creating repositories, merging in
  `xwiki/xwiki-committers` and running the team sync need it.
- A JIRA project is requested: the developer is a **JIRA administrator** (`ADMINISTER` in
  `/rest/api/2/mypermissions`, with the `xwiki-jira` skill's token).
- The forum credential is set, to retag and post (`xwiki-forum`).

A missing one: say which, and stop before planning what it would block.

## 2. Read and check the request

Read the whole topic, replies included: the requester may have corrected their post. Check it against
the KB topic:

- the repository name follows the naming rules and is free on GitHub;
- the groupId and Java packages, when the request states them, follow the topic's rule;
- the JIRA key, when one is wanted, fits the topic's limit and is free;
- every committer has a GitHub login that exists, and a JIRA username when a JIRA project is wanted.

A groupId or package that breaks the rule is **flagged in the reply, never a reason to wait**: it lives
in the requester's pom. A name, key or username that is missing or unusable blocks only what needs it.
Create as soon as the request is complete (the topic says why there is no waiting period).

If the topic is not tagged `contrib`, retag it (`proposal` replaced by `contrib`) without mentioning it.

## 3. Plan — first approval

Show, in one message: each resource with its exact name (repository and description, the
xwiki-committers changes, JIRA key, name, lead and category, Matrix room), what is held back and why,
and the draft reply. One approval covers creating everything in the plan.

## 4. Create

- **Repository**: `gh repo create xwiki-contrib/<name> --public --template
  xwiki-contrib/github-template-repository --description …`, then Wiki, Issues and Projects off
  (`gh api -X PATCH repos/xwiki-contrib/<name>` with `has_wiki`, `has_issues`, `has_projects` false).
- **Committers**: the pull request on `xwiki/xwiki-committers` that the KB topic describes (link the
  forum request, and the JIRA key once the project exists); merge it once its check passes, then run
  the team and ruleset syncs — dry run first, and their `--apply` only when the dry run shows the
  changes for this repository and nothing else (the team sync counts a pending organization
  invitation as a missing member, so it shows again until accepted).
- **JIRA project**: jira.xwiki.org is Jira Server 9.3, whose UI's "Create with shared configuration"
  is `POST /rest/project-templates/1.0/createshared/<LATEX project id>` with `{"key", "name",
  "lead"}` (an internal endpoint, not the public REST API: send `X-Atlassian-Token: no-check`). Then
  the `1.0.0` version (`POST /rest/api/2/version`) and the category, matching LATEX's
  (`PUT /rest/api/2/project/<key>` with its `categoryId`). If the endpoint refuses, create it in the
  browser as the Administration page describes, and say so. Then record its key as the repository's
  `jira:` in `xwiki-contrib.yaml` (in the committers pull request, or a follow-up one when the
  project is created later) and run the JIRA sync the same way.
- **No API**: the repository's "Email notifications" address (GitHub has no REST endpoint for it) and
  the Matrix room are a checklist the developer does by hand; the reply waits for neither.

Then read each result back (repository settings, the team and ruleset on the repository, the JIRA
project's key, lead, category, version and committer group) before reporting it created.

## 5. Reply — second approval

One reply per round, in the request topic, following `xwiki-forum` (exact text approved before
posting, attributed as `kb/servers/index.md` "Posts an LLM co-wrote" says):

- **Something missing**: what was created, then the one list of what the requester must give (e.g. a
  JIRA key of at most 10 characters, a JIRA username), with suggestions where they help. Create the
  rest once they answer, and reply again.
- **Request complete**: what was created, with links; any groupId or naming advice; and the
  requester's next steps — the JIRA key in their pom (`xwiki.issueManagement.jira.id`), a
  `README.md` following the RequestingAProject template, CI and l10n
  through DevelopingAProject, publishing on extensions.xwiki.org once ready. Mark that reply as the
  topic's solution (`xwiki-forum` holds how).
