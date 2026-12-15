# Review benchmark

Measures what the `xwiki-review` skill finds on real XWiki pull requests compared with a plain review by
the same model, so a change to the skill or to the KB it reads can be checked before it is proposed. Like
the [KB benchmark](../README.md), it is not shipped and not indexed. Its runs cost API usage: about
$0.50 per PR for a plain review, $5 for the skill, plus about $0.80 per PR for judging.

Everything tried so far, what each experiment showed and what is left to try is in
[EXPERIMENTS.md](EXPERIMENTS.md): read it before starting a new one.

## Layout

- `cases/dev.json`: the PRs a change may be tuned on. 13 of them are judged; the other 14 are ready to
  run.
- `cases/heldout.json`: 19 PRs, 17 reviewed and 2 "LGTM" controls. **A session that tunes the skill
  must not read this file or its pool entries.** It is the only check that a gain is not tuned to the dev
  PRs.
- `cases/GT-METHOD.md`: how a case and its answer key are written, to grow either set.
- Each case has the PR's `repo`, `pr` and `pre` (the commit the review saw), `cutoff` (the first review's
  time, so that nothing later can leak in) and `gt`: what committers actually asked for, each with a
  `kind` and whether it was `applied`.
- `pool/<id>.json`: the judge's cached verdicts per case. They are committed because they are the pooled
  answer key every later arm is scored against. `_agree-sample.json` is the fixed sample used for the
  judge's self-agreement.
- `arms/<arm>.diff`: the skill variants measured, as diffs of the plugin. `gen`, `inputs` and `verify2`
  apply to 2.5.16, `inputs2` on top of `inputs`, and `lite` and `pv` on top of `inputs2`.
- `tools/`: `setup.mjs` (blind checkouts), `run.mjs` (one arm on one case), `queue.mjs` (many runs,
  waiting out usage limits), `judge.mjs` (the pooled judge), `score.mjs`, `funnel.mjs` (the stage where
  the skill lost each missed point), `agree.mjs` (judge self-agreement) and `mine.mjs` (candidate PRs
  for new cases). Each file's header gives its
  usage. The tests are in `tests/eval-review/`.
- `h4/`: the review-history mining experiment (H4), its tools and the candidates that remain.

Checkouts and runs go to `xwiki-dev-llm/eval-review` in the plugin's work directory (`--bench`,
`--out`), never the repo. Only the judge's `--pool` defaults to `pool/` here.

## How it works

- **Blind runs.** Each case is checked out with its history cut at `pre`. Each arm runs headless
  (`claude -p`) with only the plugin under test loaded, and with no `gh`, no web and no git network
  access. Every tool call, the sub-agents' included, is audited for leaks afterwards.
- **Arms.** `plain2` is the prompt "review this range as a committer" with the plugin loaded. Any other
  arm runs `/xwiki:xwiki-review` from its `--plugin` copy.
- **Pooled key.** An arm's score counts both what committers asked for and the findings of any arm that
  the judge rates `real`. A real point a committer missed still counts, and an arm is not rewarded for
  echoing the human review.
- **Judge** (rubric v4, `tools/lib/rubric-v4.mjs`, Opus at high effort). The judge does not know which
  arm raised a finding, and judges each finding once by answering two questions:
  - Is it true about the code and in scope? If not, the finding is `false`.
  - Would a committer require it before merging? A written KB rule that applies, a reachable wrong
    outcome, an untested change or a wrong API/layer each make it `real`; otherwise it is a `nit`.

  A `real` verdict must quote the code it rests on. The judge agrees with itself 90% of the time on the
  exact verdict and 100% on real vs not real (stratified sample of 30). A random 10% recheck agrees
  85% and 95%.
- **Target and noise.** A change ships if, on the held-out set, it finds ≥1.5× the real points plain
  does, with at most 1 false finding per 10 PRs (a precision bar no arm has met yet). Between two runs of the same arm, scores vary by
  about ±4 points.

```
node eval/review/tools/setup.mjs eval/review/cases/heldout.json --arms plain2,myarm --src <dir of clones>
node eval/review/tools/run.mjs eval/review/cases/heldout.json <id> myarm --plugin <patched copy>/xwiki
node eval/review/tools/judge.mjs eval/review/cases/heldout.json --arms plain2,myarm
node eval/review/tools/score.mjs eval/review/cases/heldout.json plain2 myarm
```

## Results (December 2026, Opus 5.5, plugin 2.5.16)

Dev set (13 PRs, 53 real points):

| arm | what changes | recall | committers' points | false / 10 PRs |
|---|---|---|---|---|
| `plain2` | plain review | 25% | 26% | 31.5 |
| skill as shipped | six reviewers and a verifier | 43% (1.77×) | 22% | 6.2 |
| `inputs` | + mechanical rule checks, + existing-helper lookup | 53% (2.15×) | 30% | 7.7 |
| `inputs2` | + look-alike helpers given to the verifier | 52% (2.12×) | 33% | 5.4 |
| `verify2` | `inputs` + four stricter verifier rules | 44% (1.81×) | 28% | 3.8 |

Held-out set (19 PRs, 80 real points):

| arm | what changes | recall | committers' points | false / 10 PRs | nits | $/PR | time/PR |
|---|---|---|---|---|---|---|---|
| `plain2` | plain review | 63% | 47% | 33.7 | 89 | 0.52 | 1 min |
| `inputs2` | see above | 69% (1.11×) | 49% | 9.5 | 67 | 5.09 | 12 min |
| `lite` | one review pass with the mechanical checks and look-alikes, then one verifier agent | 51% (0.82×) | 42% | 2.6 | 25 | 0.92 | 3 min |
| `pv` | `plain2`'s own reviews (`run.mjs --prior-run plain2`) with the mechanical checks and look-alikes, then one verifier agent | 51% (0.82×) | 42% | 7.9 | 65 | 0.86 (+ plain) | 3 min |

The dev gain did not hold on the held-out PRs. **Compared with a plain review, the skill finds about as
much, makes 3.5× fewer false findings, and costs 10× more.** Its edge is precision, plus conventions
(71% against 50% on the held-out set). It finds no more on bugs, design or tests. `lite` is the most
precise arm at plain's cost, but it raises about 3 findings per PR against plain's 10 and loses
recall on tests and bugs. `pv` isolates the verifier: from plain's 186 findings it dropped 50 of the
64 false ones, but also 10 real ones and 5 of the points committers asked for. A filter that removes
false findings also removes real ones; none of the variants escapes that trade-off. A skill change to raise recall needs a new idea, checked on the held-out set; tuning
the dev set's misses did not carry over.
