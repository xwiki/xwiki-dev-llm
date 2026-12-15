# H4: recurring points from XWiki's own review history

The experiment that mined committers' review comments for points they raise again and again, so that
the general ones could become KB facts the reviewers read. It ran once (December 2026), on merged PRs of
xwiki-platform, xwiki-commons and xwiki-rendering created from 2024-12-01 to 2026-12-12: 2,140 committer
comments, 1,699 of them top-level, from 13 reviewers.

**Outcome:**
- **4 facts with an upstream source** went to the KB through the EXTEND flow: `await` rather than
  promise chains, kebab-case CSS custom properties, translations in web-war rather than oldcore, and
  a new key when a key's meaning or parameters change.
- **4 rules that committers apply but that nobody wrote down** went to a forum proposal, together with
  a quick proposal on preferring `jakarta.*` in new code.
- [`CANDIDATES.md`](CANDIDATES.md) holds every cluster, the facts drafted and the gaps that remain.
  Read it before mining again.

**Leakage:** exclude every benchmark PR (the `repo` and `pr` fields of the case files) and, for a strict
held-out score, anything after each case's `cutoff`.

**Run it** in an output directory under the work directory (needs an authenticated `gh` and Node):

1. Write `excluded.txt` with one `owner/repo number` line per benchmark case.
2. Fetch the comments, 25 merged PRs per GraphQL page, resuming from `raw/`:
   `node <this dir>/mine-reviews.mjs xwiki/<repo> <since> .`. This writes `comments-<repo>.jsonl`, keeping
   comments by a `MEMBER`, `OWNER` or `COLLABORATOR` who is neither a bot nor the PR's author.
3. Put the top-level comments in `toplevel.json`, with ids `c<index>`, and split them into chunks.
   Have one agent per chunk tag each comment with a general theme and a gist of 25 words at most,
   skipping points specific to one PR. Write the results to `tags-chunk<N>.jsonl` (`id`, `theme`, `gist`,
   `quote`).
4. Cluster: `node <this dir>/cluster.mjs > clusters.md` writes `clusters.json`, then
   `node <this dir>/fine.mjs > fine.md` writes `fine.json`, with every evidence line's date, PR,
   reviewer and URL.
5. For each candidate, check whether dev.xwiki.org already states the rule (fetch the page source over
   REST) and whether the KB holds it (`xwiki/scripts/kb-search.mjs`). A rule with an upstream source goes
   to the KB through EXTEND. A rule without one goes to the forum first.
