# Checking the facts of a conversion

A legacy page is evidence of what someone once believed, not of what XWiki does. A conversion therefore
fails in two opposite ways, and comparing the new page with the old one catches only the second:

- it **carries over** a legacy claim that is wrong or outdated, now looking freshly reviewed;
- it **changes** a claim that was right: a condition dropped, a "can" turned into a "must", an
  explanation the legacy page never gave.

So neither the legacy text nor the rewrite wins by default: **the code does**.

## What to check, and against what

**Every claim, whatever the topic**: any statement a reader could act on and be wrong, copied verbatim
or not. What a feature does, a default, a right that is needed, what a method returns, a version, a
recommendation, a protection said to be on by default, a code example. Reasons and "because" clauses are
where invention hides.

| Claim | Proof |
|---|---|
| Behavior, default, right, API, configuration | The source code of the **latest release** (`git show <release tag>:<path>` in an up-to-date clone), or the comments of the `xwiki.properties` / `xwiki.cfg` it ships. What only `master` has is unreleased: badge it with `{{version since}}` |
| UI label, step, what the user sees | The local instance the screenshots come from |

Read the implementation, not only the Javadoc, and follow **who can reach it**: which component manager,
which user, which right check. Another documentation page, legacy or new, is not proof, nor is your own
knowledge. This takes time, and is worth it: a wrong page costs its readers more.

## The verdict, in `conversion/claims.md`

One line per claim: the page, the claim, the verdict, the evidence (file and method, property,
or what was run).

| Verdict | What to do |
|---|---|
| **confirmed** | Keep it. |
| **corrected** | Legacy or draft is wrong: write what the code does. Record both wordings, since this is what a reviewer must see. |
| **unverified** | Not provable either way. Keep the legacy meaning without strengthening it, or leave the claim out if the legacy page does not have it. List it as a question for the developer. |

When legacy and code disagree, spend the time to find out why before correcting: a legacy warning may
describe a case the code path you read does not cover.

## Also compare

- **With the rest of the new tree, not only this set.** Search `/documentation` for the pages on the
  same subject, the other audiences' included, and compare the advice. Two pages recommending
  different things is a finding even when each reads well: settle it against the code, fix both.
- **The examples against the advice.** An example gets copied. It must not do what the page, or a
  sibling page, warns against, skip the error handling the text asks for, nor show as a normal step a
  setting that weakens a protection: that is an option with its consequence stated, never a step.
- **The severity of a risk.** Say what the attack or loss leads to **in XWiki**, not in general.

## The independent pass

The `fact-check` task gives the drafted pages, `conversion/source/` and the location of the code to a
**fresh sub-agent** (several for a large set, split by subject), with this file as its instructions
and **without `claims.md`**: whoever wrote a sentence is the worst placed to doubt it. It returns
findings with their evidence. Re-check each one against the code before changing a page, then merge
them into `claims.md`.

## Suggesting a reviewer

Before `publish`, suggest a review only when the check left something for a person to decide: an
**unverified** claim, or a **corrected** one that changes what the legacy page meant. Propose one or two
people who know that code: the main authors, over the last three years, of the files cited as evidence
(`git shortlog -sn --no-merges --since="3 years ago" origin/master -- <files>`), leaving out bots and
whoever only made bulk changes. Not the legacy page's history, where whoever converts it ranks high. The
developer chooses, and may publish without: this is the skill's own advice, not a project rule.
