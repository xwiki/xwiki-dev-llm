# Writing a case's answer key (ground truth)

How the `gt` of `dev.json` and `heldout.json` was written, and how to add cases. A held-out case's key
is written by an agent other than the session that tunes the skill, and that session never reads it.

1. **Candidates:** `tools/mine.mjs <owner/repo> "<since> [more search terms]" <prefix>` lists merged PRs
   whose first human review comment was followed by new commits, and "LGTM-only" controls. `gh pr list`
   returns at most 400 PRs, so narrow the range with search terms (e.g.
   `"2026-01-01 merged:<2026-06-01 -author:app/renovate"`). Leave out every PR already in a case file.
2. **Re-read each candidate in full**, from its cached raw data (`<bench>/mine-cache/`): the miner
   drops comments of 40 characters or fewer, and a short one ("Missing Unstable") may be the first.
   Diffs come from `gh api repos/<repo>/compare/<base>...<pre>`.
3. **`pre`** is the last PR commit at or before the earliest non-author, non-bot comment of any length
   (review bodies and approvals with text included). **`cutoff`** is that comment's time, and
   **`first`** is the first PR commit. Reject the PR if `first^..pre` contains a merge commit, or if
   nothing reviewable is at `pre`.
4. **Ground-truth items** are human review points on code already present at `pre`:
   - `applied`: acted on;
   - `discussed`: debated and acknowledged without being refuted;
   - `question`: answered substantively. Use this one sparingly.

   A point posted on a later commit still counts if the code it targets was already at `pre`; check that
   in the diff.

   These are not ground truth:
   - points on code added after `pre`;
   - misreads the reviewer retracted;
   - points the author refuted and the reviewer accepted;
   - process remarks (backport, JIRA, CI);
   - "as you prefer" left open;
   - praise.
5. **`kind`** is one of `bug`, `design`, `tests`, `conventions` or `style`. The text is one or two
   self-contained sentences that name the file, class or method and say what is wrong and the expected
   fix. The judge matches findings against it.
6. Keep a case only if it has at least one solid item. Reject a PR whose review is mostly multi-round
   UX or visual tuning, or whose points are all on later commits. A control case has `"gt": []`.

Format: `{"id", "repo", "pr", "pre", "first", "cutoff", "jira": [...], "gt": [{"id": "G1", "kind",
"status", "text"}]}`, with `id` = `p`, `c` or `r` (platform, commons, rendering) followed by the PR number.
The held-out cases' ids start with `h`.

The agent writing a held-out key reports only counts (ids accepted, items per kind, ids rejected), never
item text, so the session driving the work never sees it.
