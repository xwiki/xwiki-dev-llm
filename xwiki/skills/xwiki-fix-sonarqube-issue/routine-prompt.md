# The routine prompt

What the SonarCloud routine is given, and the environment it runs in. The routine lives in
a config box in the Claude web UI, which nobody else can read, review or restore — so it is recorded
here, where a change to it is a pull request. **If you edit one, edit the other in the same
sitting**, or this becomes a plausible-looking record of something that no longer exists.

The behaviour itself lives in the `xwiki-fix-sonarqube-issue` skill and in `kb/sonarqube/`, both
versioned and reviewed. Only what cannot live there is below.

**Schedule: none, run on demand. Model: Opus 5. Auto-fix PRs: off**, as for `xwiki-ci-check`: a
committer asks the bot about one of its PRs by mentioning it (`scripts/mention-routine.md`).

## The prompt

```
Fix SonarQube issues in xwiki-platform, xwiki-commons and xwiki-rendering — all three already cloned locally — using the xwiki-fix-sonarqube-issue skill. Open a separate PR per repository, in the same session. Fix at least 30 issues this session where the fixes are safe; put the fixes you are unsure about in their own PR, so that the easy ones can be merged without waiting for the hard ones.

Memory — the xwikiorg-llm-bot/sonarcloud-routine-memory repo:
* Read sonarqube/learnings.md first, every run: it holds the always-load core and the Rule index. Then, for each rule you decide to fix this run, read that rule's detail file under sonarqube/rules/ as the Rule index points to it. Do not read the detail file of a rule you are not fixing.
* Record generic learnings only, each in the smallest file that owns it: a rule-specific gotcha in that rule's file under sonarqube/rules/, a cross-cutting technique or a build/PR/process fact in the matching section of sonarqube/learnings.md. Merge and trim in place — never append dated anecdotes — and re-synthesize only the files you changed, not the whole set. A new rule detail file gets its row in the Rule index table.
* Record in sonarqube/dropped-issues.md every issue you analysed and decided not to fix, whatever the reason, and skip those issues when analysing new ones.
* Commit and push on main.

Per-run overrides on top of the skill:
* Use llm-bot@xwiki.org (xwikiorg-llm-bot) as the commit author/co-author email.
* Open each PR as the bot, never with gh: push its branch, then run `node <xwiki-dev-llm checkout>/xwiki/scripts/bot-github.mjs pr --repo xwiki/<repo> --routine xwiki-fix-sonarqube-issue --head <branch> --base master --title "…" --file <body file> --assignee xwikiorg-llm-bot --write`. It opens, labels, assigns and locks the PR to collaborators; report any exit but 0 rather than retrying another way.
```

## Environment

### Variables

| Variable | What it is |
|---|---|
| `GH_TOKEN_BOT` | The bot's GitHub token, read by `bot-github.mjs` alone, which opens, labels, assigns and locks the pull requests with it. It is **not** what pushes a branch — see below — nor the memory repo, an attached checkout pushed like the other checkouts. |
| `SONARQUBE_TOKEN` | The SonarCloud token for the `sonarqube` MCP server. `.mcp.json` declares it `${SONARQUBE_TOKEN}` with no default, so an unset token is a *missing* MCP server, not a degraded one. |

### Checkouts

`xwiki-platform`, `xwiki-commons`, `xwiki-rendering`, `xwiki-dev-llm`, and
`sonarcloud-routine-memory`.

### Network access

**Full**, not "trusted" — the header of `routine-setup.sh` says why.

### Setup script

`xwiki/scripts/routine-setup.sh`, fetched by the one-line setup field its header gives, with no
module, and **shared with the `xwiki-ci-check` routine**. Its header says what each module installs
and why.

### How the PRs are opened

The head branch (`claude/<slug>`) is pushed by the **Claude GitHub App** installed on the `xwiki`
org, into the upstream repo itself: no fork, and no personal access token pushes anything. The PR is
then opened, labelled, assigned and locked by `xwiki/scripts/bot-github.mjs` as `xwikiorg-llm-bot`,
which holds the Write role on all three repos for the lock; its header says why never `gh`.

## The memory repo

`xwikiorg-llm-bot/sonarcloud-routine-memory` (public, default branch `main`) — read before acting,
written back after, which is the whole of how the routine improves between runs. `xwikiorg-llm-bot`
owns it, so `push: true` and `admin: true`.

| Path | What it holds |
|---|---|
| `sonarqube/learnings.md` | The always-load core and the **Rule index** — read first, every run |
| `sonarqube/rules/<rule>.md` | One file per rule, read **only** for the rules being fixed this run |
| `sonarqube/dropped-issues.md` | Issues analysed and deliberately not fixed, so they are skipped next time |
| `sonarqube/pool-state.md` | The sweep's working state between runs |

The `sonarqube/` prefix is redundant against the repository name and stays anyway: flattening it
would rewrite the paths inside `learnings.md`'s Rule index and every cross-reference under `rules/`,
which is churn in the one place whose value is that it accumulates.

`xwiki-ci-check` needs no memory repo: every fact its next run relies on is recomputed from a
durable system — Jenkins, JIRA, and the comment left last time.
