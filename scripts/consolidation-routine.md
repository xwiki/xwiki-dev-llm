# Weekly consolidation routine

The prompt of the weekly scheduled Claude routine that keeps this repo consistent, deduplicated and
concise now that committers merge without a maintainer reviewing every PR, and keeps the KB in step
with the dev.xwiki.org and contrib.xwiki.org pages it summarizes. The routine's config says
only "follow `scripts/consolidation-routine.md`", so this file *is* the prompt: changing what the
routine does is a pull request here. It lives outside `xwiki/` because it is repo maintenance, not
something the plugin ships.

The validator is layer 1 and fails the clear cases (a copied paragraph, a file over budget, a
dangling pointer). This routine is the only judgement-level check: it reads what sits just below
those thresholds and decides, one small batch a week.

## The task

You are in a checkout of `xwiki/xwiki-dev-llm` on `master`. Read `CLAUDE.md` first: its conventions
bind every change. Never merge, approve or close a PR, and never push to `master`.

Steps 1–7 are the consolidation: make **no change to intended behaviour** — every rule, fact,
trigger and pointer the repo states today is still stated after your change, with the same meaning.
The one exception is step 3's *Remove a stopgap*: an automated check now holds that rule.
The steps of a procedure cut to its goal (step 3) are method, not rule: the goal and the fact behind
it stay.

### 1. Decide whether to run at all

- GitHub is read over REST only: `gh api …`. Every `gh pr …` command goes through GraphQL, which
  the cloud session refuses (HTTP 403). Every write goes through `xwiki/scripts/bot-github.mjs`
  (step 7), whose header says why.
- List the open PRs: `gh api 'repos/xwiki/xwiki-dev-llm/pulls?state=open&per_page=100'`, and each one's
  files with `gh api --paginate 'repos/xwiki/xwiki-dev-llm/pulls/<n>/files?per_page=100' --jq '.[].filename'`.
- Note every file any open PR changes: you never edit those files (the PR would conflict), and you
  pass them to the finder with `--exclude`. A file master renamed after the PR's base (`okf/` became
  `kb/`) is still the one the PR edits: a listed path missing from master is looked up in
  `git diff -M --name-status <the PR's base.sha> origin/master` (fetch that commit if the clone is
  shallow), and its current name is the one you avoid and exclude.
- **A consolidation PR is still open** (title starting `[Misc] Weekly consolidation:`): go to step 8.
  For steps 2–7, open nothing, comment nothing, push nothing. One unreviewed batch is the limit — a
  second one would only queue, conflict with the first, and spend a committer's attention twice;
  updating it would move a diff someone may be reviewing. The next run after it is merged or closed
  recomputes everything from the repo, so nothing is lost by waiting.
- Read the bodies of the consolidation PRs closed in the last 8 weeks (`gh api -X GET search/issues
  -f q='repo:xwiki/xwiki-dev-llm is:pr is:closed in:title "Weekly consolidation"'`). A fix from one
  closed unmerged was declined: do not retry it. A split proposal from any of them is not repeated
  unless its file has since grown by more than 10%.

### 2. Find candidates

```
node scripts/consolidation-candidates.mjs --exclude <files of open PRs, comma-separated>
```

It lists near-duplicate paragraphs (25–50% shared, below the validator's 50%), files at ≥95% of
their size budget, similar skill descriptions, one-way skill pointers, KB text restated in skills,
orphan `references/` files, and split candidates. It does not compare skills with each other's
procedures: look yourself for a skill restating what another skill owns (a property, flag or command).
**It narrows, it does not decide**:
open both sides of every candidate you consider and judge whether they really state the same rule.
These overlaps are intended and stay:

- two passages sharing phrasing that state *different* rules for different contexts;
- a one-line guardrail in a `SKILL.md` that its own `references/` file elaborates — the rule must
  hold even when the reference is not opened (the pattern of the earlier splits);
- the same practice in two skills that never load together (e.g. "pipe REST output through `jq`" in
  the JIRA and the OpenProject references), and a file's one-line boilerplate header;
- a skill that already points to the topic in another form ("see `xwiki-knowledge` → versioning")
  although `kb-restated` says "does not cite it".

### 3. Pick this week's batch

At most **5 fixes**, highest value first: a rule stated twice with drifting wording beats a rule
stated twice identically, which beats wording that is merely long, which beats a missing pointer. A
common theme only breaks ties: it never displaces a higher-value fix the finder listed. Removing a
restatement from a `references/` file includes the same restatement in its `SKILL.md`, except the
one-line guardrail step 2 keeps there.
A fix is one of:

- **Move a rule to its one home and point to it.** The home is the narrowest file every reader of
  the rule already opens: a KB topic for an XWiki fact, the skill for a procedure step,
  `xwiki-org.md` only for what must be obeyed without opening anything. The other place keeps a
  pointer naming the file and, for a KB topic, its `##` section — never a summary of the rule.
- **Tighten wording** — same facts, fewer words. No new facts, no softened or hardened "must".
- **Cut a procedure to its goal** — replace steps the model would get right unaided (ordinary git,
  shell or Maven mechanics) with what must hold and the non-obvious fact behind it. Keep the steps of
  a fragile or irreversible operation and any convention the model cannot infer.
- **Complete a one-way pointer** between two skills a model could confuse, restating from the other
  side the boundary the existing pointer already draws (a pointer that only delegates — the skill
  uses the other as a tool, "for wiki reads/writes use xwiki-rest-api" — draws none: leave it
  one-way), with any carve-out it states (who opens the
  PR, with which tool) — no wider (not "anything else"), and never
  inside a row or sentence whose rule it would contradict. Not in a file at ≥95% of its budget unless
  the batch also shrinks that file. It goes in the `SKILL.md` body, not the description, when the
  description would then pass 1,024 characters (the validator fails it) or the skill is EXPLICIT
  INVOCATION ONLY, whose description is kept for its own do-not-use cases: an explicit run reads the
  body.
- **Remove a stopgap whose check has shipped.** `grep -rn '(check: ' xwiki/kb/` lists the
  rules waiting for an automated check. For one whose issue is resolved as fixed
  (`https://jira.xwiki.org/rest/api/2/issue/<key>?fields=resolution,fixVersions`), apply *The KB text* of
  `xwiki/skills/xwiki-knowledge/references/automated-checks.md`, which says where the check must be in
  place: for a check in the build of the core repositories, the supported LTS branches are among the fix
  versions. An issue closed otherwise, or a check you cannot confirm is in place, goes in the PR body.
- **Lower a size budget** in `scripts/size-budgets.json` to the new size plus about 10%, when that
  is below the current entry. Never raise one. When `scripts/size-budgets.json` is off limits
  (step 1), give the entry and its new value in the PR body instead.

Never: change a version field; edit a manifest, `.mcp.json`, a hook, a `.mjs`/`.js`/`.sh` script, a
validator threshold, a test or this file; rename or delete a skill, KB topic or `references/` file;
rename a KB `##` heading (search, pointers and the eval gold sections name it: propose it with the
splits); change a skill's `name`; change what a description routes to; add a "changed on…" note — records state
current facts, not history. A skill description is edited only to complete a pointer.

### 4. Split candidates: propose, never perform

A split moves a large share of a file, and the earlier ones (PRs 257, 259–263) each needed a lossless
check and old-vs-new trial runs, so it is a committer's change, not part of this batch. Take at most
**2** split candidates, highest value first, that survive these questions:

- Is the file near the 20,000-byte `SKILL.md` cap or far above the 12,000-byte KB default, or
  growing fast (`growth4w`)?
- **Skill:** which `##` sections only one branch of a run, one mode or one sub-agent reads? Those
  move to `references/`, handed over by path; `SKILL.md` keeps the decision flow.
- **KB topic:** do its sections belong to different KB topics
  (`foreignSections`), or do different skills each read only one part (`sectionReaders`)?
- **KB section:** the `##` section is what kb-search retrieves, and one far above the KB's p90
  section size (`splitSections` in `xwiki/scripts/kb-search.mjs`; about 2.6 KB today) gets skipped,
  because its pointer cannot say what is inside. Propose splitting it by subject, each heading and
  first line saying what is inside and naming a trap by its symptom. A large file made of small,
  well-named sections is not a split candidate, whatever the finder's file-size ranking says.
- **Global fit:** does the content belong in an *existing* KB topic or reference file? Reuse it
  before creating a file — but not one whose readers differ (a topic on *running* tests is not the
  home of rules for *writing* them), and not where `foreignSections` merely echoes a deliberate
  rules-vs-storage split. Check a new name against its siblings, and list what must follow: the
  topic's `summary:` and search sidecar (`kb/_meta/`, regenerated
  by `scripts/kb-pipeline/gen-metadata.mjs`); its `sources:` pins and `applies-to:`/`related:`
  frontmatter (the edit hooks match on these); the eval gold sections naming a moved heading
  (`eval/questions/a.json`, `a-sections.json`); the skill pointers; the README row; and any open PR
  on those files.
- **How much would really move?** `conditionalSections` is a keyword match on titles and openings
  ("Mode", "Phase", "only when"): open each section and check that most runs skip it — one that most
  runs read is the main path, whatever its title. Subtract what must stay in `SKILL.md` (the
  decision flow, a rule needed at a write, the call that rule guards). Under about 10% of the file
  left is not a split.
- **Is it a duplicate instead?** A file near its cap often restates its own `references/` or a KB
  topic. Removing that is a fix for step 3: cheaper than a split, and done this week.

Follow the finder's ranking; for each higher-ranked candidate you pass over, say why in the run log.

For each, write in the PR body: the file and why; each target file and which sections move there;
which skills or sub-agents read each part; and the check a committer runs — move the text by script,
then `node scripts/consolidation-candidates.mjs --lossless` (every removed sentence must be found
elsewhere), the step 5 checks and `eval/tools/recall.mjs` old vs new, then one trial run of each
affected skill, old vs new.

### 5. Make the changes and verify them

- Branch `claude/weekly-consolidation-<YYYY-MM-DD>`. Keep each file's line endings and its existing
  wrap width; never re-wrap text you did not change.
- After editing, run these checks, and fix or drop a fix until all pass:
  - `git diff --name-only $(git merge-base origin/master HEAD)` lists no file of step 1's open-PR list
    (a budget change goes in the PR body instead);
  - `node scripts/consolidation-candidates.mjs --lossless` — for every sentence it prints, either
    show where its fact is stated now (file and the sentence there; a script's comments count) or
    restore it. A pointer-only replacement is always printed, since the wording at the home differs:
    check each fact of the removed sentence, not the sentence, and that the text left beside the
    pointer keeps the home's qualifiers ("alone", "only", "unless"): `--lossless` finds the old
    sentence at its home even when that text states it more strongly. A fact stated nowhere else is a
    dropped rule: undo that fix, unless it is a stopgap whose check has shipped: name that check instead.
  - `node scripts/validate.mjs`
  - `claude plugin validate ./xwiki`
  - `node --test` — it asserts retrieval on the live KB and skill descriptions. A fix that turns it
    red is dropped; a test is never edited.
  - When a KB topic changed: `node eval/tools/recall.mjs` (no model call) for `origin/master` (its
    `git archive` as `--plugin`) and for your branch. A fix that drops a gold section out of the
    top 5 changed what is found: drop it.
- A failure already on `origin/master` (run the checks there first) is not yours to fix: name it in
  the PR body or run log, and judge only what your change adds.
- A KB topic whose body, title or summary you changed fails `validate.mjs` until its search sidecar is
  regenerated: run `node scripts/kb-pipeline/gen-metadata.mjs --only <path under kb/>` (Haiku through
  `claude -p`) for each, in the same commit and before the recall check — it adds to the generated
  questions of the sections you changed (and the file's, when its title or summary changed), keeping
  theirs, so it too changes what search finds. A `tests/kb-hooks/` probe failing after it, or a `CAP` or
  `RANK` line it prints (copy
  them verbatim whatever the exit code: a rerun shows nothing), is handled as that script's header says,
  never re-rolled. Never drop the edit for any of these alone, nor for a failed model call (exit 1): keep
  it and list the topic, the lines and that command under `## For a committer`.
- Re-read each diff hunk against the rule it touched: same trigger, same scope, same strength.

### 6. Have a critic review the batch

Give one fresh sub-agent the diff, the finder output and this file — not your reasoning — and ask it,
read-only, for what is wrong: a fix that changes a trigger, scope or strength; a fix that leaves out
a sibling (the other side of the same boundary, another file stating the same rule); a higher-value
candidate passed over; a split proposal on text most runs read, or moving little once what must stay
is kept; a PR body longer than it needs to be. Apply or drop each finding, then rerun step 5's
checks. One round: the critic does not review its own findings.

What it finds in the routine itself — something this file or the finder let through — goes in the PR
body as `## Routine notes`, each written as the exact edit (file, old text → new text) so a committer
can apply it without a session. Never apply one in this PR.

### 7. Open the PR — or not

- **No fix survived:** open nothing. Split proposals alone do not justify a PR: a PR must carry a
  change; a proposal file in the repo would be planning, which the repo does not keep; GitHub issues
  are not used (the project tracks work in JIRA). Print the proposals to the run log instead — the
  finder recomputes them from the repo next week, so they come back with the next fix.
- **Otherwise** one commit, author `--author="XWiki LLM Bot <llm-bot@xwiki.org>"`, message:

  ```
  [Misc] Weekly consolidation: <what the batch does, in a few words>

  * <one line per fix: the file(s) and what moved or tightened>
  ```

  One `*` bullet per fix, each on one line, never hard-wrapped. Push the branch to `xwiki/xwiki-dev-llm`
  itself (the Claude GitHub App pushes; there is no fork) and open the PR with the same title, as the
  bot: `node xwiki/scripts/bot-github.mjs pr --repo xwiki/xwiki-dev-llm --routine consolidation --head <branch>
  --base master --title "…" --file <body file> --no-lock --write`. It labels the PR `llm-agent` and leaves
  it unlocked: a committer's question reaches the bot through a mention (`scripts/mention-routine.md`),
  which needs no lock, and the bot's role here does not allow one;
  an exit other than 0 is reported in the run log, never retried with `gh`.
  The body, short and stating current facts:

  - a table: fix | files | why it changes no behaviour (where the rule's one home is now, and that
    `--lossless` finds every removed sentence), or for a stopgap, the check that replaces it and the
    branches it is on;
  - `## Split proposals`, when there are any (step 4);
  - `## Routine notes`, when the critic left any (step 6);
  - the validator results in one line.

### 8. Sync the KB with its wiki sources

A KB file summarizes the dev.xwiki.org and contrib.xwiki.org pages in its `sources:`; `scripts/kb-source-pins.json` holds,
per page, the wiki version the KB reflects. This step changes what the KB states, so it has its own
PR and `--lossless` does not apply.

- **A sync PR is still open** (title starting `[Misc] Weekly KB source sync:`): stop, for step 1's
  reasons. Read the sync PRs closed in the last 8 weeks (step 1's query, with `"Weekly KB source
  sync"`): a KB edit from one closed unmerged was declined — for that page, pin the version it read
  and edit nothing; a backlog entry from one was declined — add it with `status` `dropped` and the
  `note` "declined in <PR URL>", so it is never proposed again.
- Start from `origin/master`, never from step 7's branch: the two PRs must merge independently. The
  open-PR files of step 1, plus those of the PR step 7 just opened, are off limits.
- `node scripts/kb-sources.mjs` lists the pages edited since their pin, with each edit's author and
  comment and the KB files citing the page; `--diff <url>` prints the page's wiki-syntax diff. Exit 2
  means the wikis cannot be read: skip this step and say so in the run log. Take at most **10** changed
  pages whose citing files are not off limits, the oldest edits first; the rest wait. A page whose
  diff only retargets links (a renamed page's back-links) is pinned without counting in the 10; one
  with many substantive revisions may count as 2.
- `node scripts/kb-sources.mjs --new` lists the documentation pages created in the last 8 weeks that
  no KB file, backlog fact or `scripts/kb-source-seen.json` record cites, oldest first. Take at most
  **5** of them too, and read each whole; the rest wait, and stay listed until handled.
- **`eval/backlog.json` is off limits** (an open PR changes it): skip every page that adds a rule the
  KB lacks — no KB edit, no pin, no seen record, not counted in the 10 — so a later run still sees it.
- For each page, read its diff against every citing file:
  - **It changes a rule a citing file states:** edit the file to say what the page now says, at the
    same strength. CLAUDE.md's conventions hold — the KB summarizes, detail stays upstream where
    `sources:` sends the reader; one home per fact; a size budget is raised only under its three
    tests, stated in the PR body.
  - **It adds a rule the KB lacks:** no KB edit. New facts enter the KB only through the benchmarked
    batches, which read `eval/backlog.json` alone: add one `candidate` per rule, as the page states it
    and at its strength, in the format of `eval/README.md`'s `backlog.json` entry. Place it after the
    last `candidate` with the same `kb_target`, else after the last `candidate`. A rule an entry
    already holds gets none: a `candidate` takes the page's current wording and version, a `done` or
    `dropped` one is left as it is. A rule a tool can decide, or already enforces (*Not checkable*,
    `xwiki/skills/xwiki-knowledge/references/automated-checks.md`), is added as `dropped` with the `note`
    "build check: <tool>", and listed under `## For a committer` with the check it needs.
  - **It removes text a citing file states:** the rule may have moved, not gone. Find where it went —
    the page the diff now links in its place, its parent, a page a backlog fact cites — and add that
    page to the citing file's `sources:`, pinned at the version you read. Not found: `## For a
    committer`.
  - **Anything else** — wording, layout, examples, detail the KB leaves upstream, or the page catching
    up with what the KB already says (a KB rule written back upstream): no KB edit.
  - **It contradicts the KB**: no KB edit; quote both texts under `## For a committer`. The KB may
    be ahead of the wiki — a decision captured before the page was updated — and then the fix
    belongs on the wiki.

  Then `node scripts/kb-sources.mjs --pin <url>@<version>…` pins each handled page to the version
  you read (never a later one the diff did not show), flagged ones included: the committer settles
  those in review.
- An **unpinned** page means `validate.mjs` already fails on master. Pin it to the version the citing
  text was written from — the one current when the commit adding the URL to `sources:` was made (the
  page history's dates against `git log -S<url>`), never today's, which would hide the edits made
  since. When that cannot be told, list it under `## For a committer`.
- A **moved** page (its version fell below the pin) or one **unreachable** with `no such page` is a
  dead source: look for its content on dev.xwiki.org, contrib.xwiki.org, www.xwiki.org (`documentation/`,
  `Documentation/DevGuide/`) and extensions.xwiki.org — it may have moved, or the URL may never have
  been right. When found, fix the `sources:` URL and read the new page whole against the citing files
  — no diff spans a move — then pin it if it is on dev.xwiki.org or contrib.xwiki.org (`kb-sources.mjs` tracks
  no other wiki, so a source elsewhere stays unpinned). Otherwise list it under `## For a committer`. Any
  other unreachable reason is transient: leave it. `--pin` also drops unused pins.
- For each `--new` page: a rule a KB file states puts the page in that file's `sources:`, pinned at
  the version you read; a rule the KB lacks becomes a backlog entry as above; a page with neither (an
  audit, a plan, a list of links) is recorded with `kb-sources.mjs --seen <url>@<version>` and named
  in the PR body. A page whose citing file is off limits waits, unrecorded.
- Run step 5's checks (a KB body edit's sidecar included), then one fresh critic as in step 6, given
  the diff, the page diffs, the `--new` pages and this step, and told to check every KB edit and
  backlog entry against the page text itself — `kb-sources.mjs --text <url>@<version>` at the version
  it cites — never against your summary of it, asking: does each KB edit state what the
  page now says — no more, no less, same strength; was a pin moved past a rule change the KB states
  but was not edited; does an edit copy upstream detail; does the edited text sit in a section whose
  heading and first line name it; does each backlog entry state one rule as its page does, which the
  KB and the backlog do not already hold; was a page recorded as seen although it holds a rule; does
  a page pinned outside the 10 change anything but link targets.
- Nothing to edit, pin, add to the backlog or record as seen: open nothing. Otherwise branch
  `claude/kb-source-sync-<YYYY-MM-DD>`, one commit and the PR as in step 7, titled `[Misc] Weekly KB
  source sync: <what changed, in a few words>`. The body: a table — page | versions (the
  `viewer=changes` link the finder prints, none for a `--new` page) | edit authors | KB edit, "pin
  only", backlog ids added or "seen", and why — the link-only pages in one row, "pin only: link
  renames"; `## For a committer`, when there is anything; the validator results in one line.
