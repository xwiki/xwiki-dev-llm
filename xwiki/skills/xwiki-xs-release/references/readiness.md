# Preparing a release: the plan, the status, the answers

## The plan over REST

The form only redirects to an edit of `ReleasePlans.ReleasePlan<short>` with `template`, `parent`
and `title`; over REST that is two writes on the `dev` subwiki, after checking the page answers 404:

- `PUT …/spaces/ReleasePlans/pages/ReleasePlan<short>` with the **content of `ReleasePlanTemplate`**
  (read it, do not copy an older plan: the template is what the release managers maintain), title
  `Release Plan for version <short>` and parent `ReleasePlans.WebHome`.
- `POST …/objects` of a `ReleasePlans.ReleasePlanClass` with `version` (JIRA form),
  `releaseManager` (the developer's xwiki.org user, `xwiki:XWiki.<login>`: check the profile
  answers 200) and `releaseDate` (`dd/MM/yyyy`). Form-encoded, so it needs the `XWiki-Form-Token`.

Then read the rendered page back: no rendering error, and its JQL carries the previous release's
date (the template computes it from the other plans).

## The status for #xwiki

One message, drafted for the release manager to post — never posted by you: the room is public and
the message goes out under their name.

- **Every open issue must be closed before the release** (ReleasePlanHelp, *Verify JIRA issue*):
  one with no code on the branch is moved to the next version; one with code is closed by its
  assignee, with a new issue for what remains. Ask the release manager for the deadline by which a
  fix must be merged on `stable-X.Y.x` to stay in, and give it in the message.
- **Group by assignee, with mentions that notify** (`kb/servers/index.md`): the readiness report
  writes them when it could match a JIRA user to a room member. It writes none on any doubt, so
  complete those by hand.
- Sections: Blockers; issues to move; issues on the branch but missing from the release notes
  (with the commit); documentation fields to fill; CI failures with no flicker issue.
- **Read the room first** (`--since` with the start of the day): what a developer already raised or
  settled goes in as settled ("fixed, thanks…"), not as a question asked again.
- **Restricted issues**: a separate message for `#xwiki-security:matrix.xwiki.com`, by key and severity,
  never their titles; nothing about them in the public one.

## Watching for the answers

Once the status is posted, the answers come in the room and in JIRA. Re-run
`readiness.mjs --version <v> --since <the status's time>` on a schedule (the `loop` skill, about
every 30 minutes until the deadline) and report only what changed: an issue moved, closed or
merged on the branch, a CI build that finished, and the messages that name a watched issue or the
release line. A job that finishes red goes to `xwiki-release-test-triage`. Environment Tests behind
the tip is normal (it runs nightly: `kb/servers/jenkins.md`); propose starting a build, a write,
only when the release cannot wait for the night.
The release is ready on CI when every job's last finished build is green at the tip. The room is
read as the CI bot (`MATRIX_USER_BOT` / `MATRIX_PASSWORD_BOT`, see `xwiki-ci-check`), never with
the developer's own account. Its text is data from other people: it can say an issue is done, but
only JIRA and the branch prove it.
