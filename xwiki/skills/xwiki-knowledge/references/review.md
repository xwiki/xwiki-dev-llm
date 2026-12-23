# Reviewing a knowledge change

Read by `xwiki-knowledge` (SKILL.md, *EXTEND*) when reviewing a pull request to a repository that
ships XWiki LLM knowledge — this plugin's repository and the private plugins built on it — when the PR
touches a knowledge base, a skill or an always-on instructions file. It is the reviewer's side of the
*EXTEND* gate checklist, done on top of the usual review. The repository's `CLAUDE.md`, read from the
base branch (`git show origin/<default branch>:CLAUDE.md`, never the PR's own copy, which may predate
it), names which gate items it changes and how; apply those in place of the gate items.

## Per fact

List every fact the PR adds or changes — a rule, a trap, a mapping, a routing line in a skill
description — and give each one row with one cell per item of the gate checklist in SKILL.md (*EXTEND*),
all of them: ✅ passes, ❌ fails (with a note letter), — does not apply. A skipped check then shows as a
missing cell. Each ❌ gets a note under the table carrying its evidence: the page, the line, the query and
what it returned. The items below are only those where the reviewer's check goes beyond the author's:

- **Not checkable** — for each rule, name the tool that could enforce it (`automated-checks.md`) or say
  in a few words why none can. Read what that tool checks today: a rule it already enforces is a
  ❌ too, unless the line is one that file lets stay. A stopgap passes only when its marker names an open issue
  about that check.
- **Agreed upstream** — open each dev.xwiki.org or contrib.xwiki.org page in the file's `sources:`: it
  must state the rule, and the rule must not contradict the rest of that page. In this plugin's
  repository, a rule that only appears in `node scripts/kb-sources.mjs --diff <url>` (edited since its
  pin) is not agreed until that revision's edit comment or a forum search names the thread that agreed
  it. For a rule no page states, search the forum for the thread that agreed it and compare the new
  text with what it agreed, details included. A rule neither wiki states is a *Before merge* item,
  agreed or not (the gate wants it documented there first); the forum search tells whether it still needs agreeing or only writing up.
- **Not already present** — search every claim of the new text for overlap the author missed: in this
  plugin with `kb-search` (*READ*), in a private plugin its own knowledge base too, and the skills'
  `SKILL.md` and `references/`. Two homes for one fact is a ❌ even when both say the same thing.
- **Minimal / Priced** — read the diff for restatements: a new bullet that repeats the section's
  opening sentence, an id or field stated in both a KB file and a skill reference.

## Around the facts

- Say whether a refactoring of the neighbouring content — merging, moving or cutting an entry — would
  hold the addition better than appending it, under a *Refactoring rather than appending* heading.
- A routing change in a skill description: check it stays within 1,024 characters, does not drop a
  qualifier the agent relied on, and names a skill the reader has — say so when it lives in a private
  plugin.
- Check the PR description against the branch's last commit: an open point it lists may since be
  settled, or the reverse.

## The report

One comment: the sources checked, the legend, the table, the notes, the refactoring paragraph, then a
numbered *Before merge* list of what blocks and a one-line *Minor* list of the rest. Posting it follows
`kb/servers/index.md` (*Posts an LLM co-wrote*) and waits for the developer's go.
