# What was tried, and what it showed

Every experiment run with this benchmark, so that a later attempt starts from here rather than redoing
it. Numbers are recall on the pooled key, unless a line says "committers' points" (the human ground
truth only). "False" is false findings per 10 PRs. n = 1 run per arm per PR. Two plain runs differ by
about ±4 key points on the 13 dev PRs.

## Where things stand (December 2026)

- **No version of the skill finds clearly more than a plain review on new PRs.** The best one is 1.11×
  on the held-out set. The target was 1.5×.
- **The skill's measured value is precision.** It makes 3.5× fewer false findings than plain, and it
  is better on written conventions. That costs 10× as much per review.
- **Most points that every version missed are never raised at all.** They need knowledge that is not in
  the diff, the code or the KB, such as intent, history or an agreed direction. Better filtering, more
  reviewers or more KB facts did not change that.
- **Any filter that removes false findings also removes real ones** (the `pv` arm below).
- **Gains on the dev set did not carry over.** inputs2 was 2.12× on dev and 1.11× on held-out. Only a
  held-out result counts.

## Before the benchmark (August–October 2026)

- **August 2026, first version.** Eleven narrow, rule-bound angles: conventions, architecture,
  backward compatibility, defensive, performance, tests, accessibility, i18n and UX, documentation, data
  and migration, and spec conformance. Every finding had to cite a written rule, and a skeptic tried to
  refute each one. In September it got a full security depth through `xwiki-security-review`.
- **2026-09-08, a run on 24 hours of xwiki-platform `master`.** It made 12 findings. The skeptic
  confirmed 5, all minor, and dropped 7: 5 false, 1 unverified and 1 nitpick. Five angles found
  nothing. A forum proposal was drafted from it to run the skill daily.
- **October 13–21: refinements.**
  - **#257 and #264:** what only the sub-agents read moved into reference files, and the comment is
    checked against the never-write list before posting.
  - **#269 and #278:** gaps found by a trial run were closed, and the nitpick, size-ceiling and
    zero-finding decisions were settled.
  - **#352:** load the KB topics no brief read.
  - **#353:** up to two non-blocking design suggestions, and a design lens for the Architecture angle
    (`kb/architecture/module-design.md`).
- **2026-10-21, a cost trial on one PR (xwiki-platform #7044, a dev case today).** The judge was
  neither blind nor independent: it knew the ground truth and which arm was which.

  | arm | what | committers' points |
  |---|---|---|
  | A | plain review | 1.5 of 3 |
  | B | A plus one batched skeptic | 0 of 3 (it dropped both hits as nitpick or unverified) |
  | C | the full skill: 8 angles, 3 skeptics | 0 of 3 (its one finding came from a leaked later commit) |
  | D | a "fast mode": 3 angles, 1 skeptic | 0 of 3 |

  B was already the `pv` result of December: a filter over plain review removes the real points with
  the noise.
- **2026-10-21, the suggestions trial (#353) on the same PR.** Old against new skill: the new
  suggestion path posted 1 of 3 points (partly), against 0. Cost was unchanged at about $3.5. Caveat:
  `module-design.md` was written knowing this PR's ground truth.
- **2026-10-24, the redesign (#360).** The narrow angles' low recall led to six senior roles with
  general judgement plus the KB, and an independent verifier per finding. That is the `new` arm below,
  and the skill as shipped today.

## October 2026: first benchmark (23 PRs, the October judge)

| arm | what | committers' points (dev / held-out / all) | false | $/PR |
|---|---|---|---|---|
| plain | "review this range as a committer", plugin loaded | 24% / 57% / 40% | 14 in 23 PRs | 0.56 |
| old | skill 1.20.23: 11 rule-bound angles and a skeptic | 7% / — / — | 0 | 4.30 |
| new / new2 | the redesign that shipped (PR #360): six senior roles and a verifier per finding | 33% / 48% / 40% | 1 in 23 PRs | 5.40 |

- **The old skill found almost nothing.** No angle looked for bugs or design fit, reviewers were told not
  to explore the code, and the skeptic dropped anything without a written rule.
- **The redesign matched plain** (40% each) with near-zero false findings, but didn't find more. The
  union of the two arms reached only 47%, so ensembling these two kinds of review can't double recall.
- **Caveat:** these runs loaded the user's own settings and plugins. Three runs reached dev.xwiki.org
  through another plugin. From December on, every run is isolated.

## December 2026: the plan

These goals were settled in a grilling on 2026-12-11:
- ≥1.5× plain's recall on the held-out set;
- ≤1 false finding per 10 PRs;
- ≤ about $10 and 15 minutes per run;
- the baseline is plain review with the plugin loaded.

A skill change ships if it beats plain on the same plugin version. A KB change ships if it raises the
skill's held-out score. The set grew to 46 PRs:
- 27 dev, of which the original 13 were used for tuning;
- 19 held-out, including 2 LGTM-only controls.

| step | arm | hypothesis | result | verdict |
|---|---|---|---|---|
| 1 | `plain2`, `plain2b` | Re-measure plain on the current CLI and plugin, isolated, and get the noise band | Same as October within noise. About 23% of key points flip between two identical runs. | Baseline |
| 1 | `six` vs plain (funnel) | Is the skill losing points it raised (verifier, caps, merging)? | 28 of 32 misses were never raised by any reviewer. The verifier, caps and merging lose 1–2 points per run. | Don't work on the filter stages |
| 2 | `six` vs `gen` (two generalist reviewers) | Does the precision come from the verifier, so that 2 generalists are as good and cheaper? | six 1.44×, gen 1.22× (within noise of each other). Same precision. gen is 20% cheaper and lost mostly on tests. | Keep six |
| 3 | `inputs` = six + H1 + H2 | H1: scripted checks of written rules (`javax.inject` where the module uses jakarta, `@since`, `@Unstable`, license header). H2: a lookup of existing look-alike helpers. | 1.56× dev, only +2 points over six. H1 was precise: all 6 of its checks posted. H2's two look-alikes matching committers' points were in the pack, but the Design reviewer argued both away. | Keep H1. H2 needs another route. |
| 4 | precision analysis | Why do skill arms post 8.5 false findings per 10 PRs? | 7–8 of 11 "false" per arm were judge errors, mostly rules the judge didn't know. Reviewer-caused false findings were 2.3–3.1 per 10 PRs, all kept by the verifier at nit level. | Judge reads cited rules. Four verifier rules drafted. |
| 5 | `inputs2` = inputs + look-alikes to the verifier | Let the verifier, not the reviewer, rule on reuse | 4 candidates in 13 PRs, 1 kept. 2.12× dev. | Promoted to held-out |
| 6 | `verify2` = inputs + four verifier rules | Drop "no concrete case" hardening, costs the code already accepts, and unwritten conventions. Keep written rules and concrete alternatives. | False findings 7.7 → 3.8, recall 53% → 44% on dev | Precision for recall. Not promoted. |
| 7 | H4: mine review history → KB | Recurring committer points become KB facts that reviewers read | 4 sourced facts went to the KB. 4 unwritten rules and the jakarta rule went to forum proposals (see [h4/](h4/README.md)). | Done. Not measured separately. |
| 8–9 | judge v3 → v4 | The judge must agree with itself ≥80% before more arms are judged | v3's "65%" was a bug: the recheck ran with another prompt. Re-measured, v3 reaches 93%. v4 (two yes/no questions) reaches 90% exact and 100% real vs not on a sample of 30. | v4 is the judge of record |
| 10 | `inputs2` on held-out | Does the dev gain hold? | **1.11×** (69% vs 63%). Committers' points 49% vs 47%. False 9.5 vs 33.7. $5.09 vs $0.52 per PR. | Fails 1.5×. Not shipped. |
| 11 | `lite` on held-out | One review pass with H1/H2, then one verifier agent: the precision at plain's cost? | 0.82×, false 2.6, $0.92/PR. The pass raised about 3 findings per PR against plain's 10, losing tests and bugs. | Most precise arm. Finds less. |
| 12 | `pv` on held-out | plain2's own reviews plus H1/H2, then one verifier: plain's recall without its noise? | 0.82×, false 7.9. Of plain's 186 findings, the verifier dropped 50 of the 64 false ones, but also 10 real ones and 5 committers' points. | The filter costs recall |

Dev numbers under the v4 judge (13 PRs): plain2 25%, six 43%, inputs 53%, inputs2 52%, verify2 44%, with
false findings 31.5 / 6.2 / 7.7 / 5.4 / 3.8. Earlier steps were scored with earlier judges, so compare only
within one step.

## Measurement lessons

- **Isolate runs:**
  - `--setting-sources ''` and `--strict-mcp-config`;
  - only the plugin under test;
  - a leak audit of every tool call, the sub-agents' included.
- **The review is the last main-session message containing `### Automated review`.** A run can end
  with a later check-in.
- **Copy sub-agent transcripts from the session directory,** `workflows/` included. October lost
  some.
- **Check the judge with the same prompt.** v3's agreement was misread because its recheck ran under
  another rubric.
- **The judge's policy on written rules changes the ratio a lot:** a rule-aware judge promoted the
  skill's convention findings. Report the committers' points column next to the pooled key.
- **Two runs stalled about 20 minutes** on a `ScheduleWakeup` in the main session. Compare medians for
  time.
- **Headless skill runs exhaust a 5-hour usage window after about 10 runs.** `queue.mjs` waits out the
  reset.

## Not tried yet

- **New held-out PRs** ([cases/GT-METHOD.md](cases/GT-METHOD.md)). The current held-out set has judged
  three arms (`inputs2`, `lite`, `pv`), so the next promoted idea needs fresh cases.
- **Knowledge the diff doesn't carry,** which is where most misses are:
  - the linked JIRA issue's discussion;
  - the module's recent history and reverted attempts;
  - design decisions on the forum.
- **H3:** one focused pass per changed file or added method (simpler construct, existing helper, test
  intent).
- **H5:** sampling. Run N independent reviews and take their union before verifying. October's union
  data suggests a small gain.
- **H6:** effort and model per role. This is mainly a cost lever.
- **A verifier that rules only on truth,** leaving severity to a separate ranker, so that real points
  aren't dropped as "noise".
- **Live committer feedback on posted reviews.** This was deferred until an offline win.

## Side results

- **KB facts from H4:** xwiki-dev-llm PR #594.
- **Forum proposals:**
  - [prefer `jakarta.*` in new code](https://forum.xwiki.org/t/new-code-uses-jakarta-rather-than-javax/19211);
  - [four review rules already applied but unwritten](https://forum.xwiki.org/t/document-4-rules-we-already-apply-in-code-reviews/19212).

  Once agreed, they go to dev.xwiki.org, then to the KB.
- **Checks H1 can't write until a rule exists:**
  - `List.of()` over `Collections.emptyList()`;
  - Velocity `#if ($x)`;
  - `Thread.sleep` in unit tests;
  - the list of fully migrated `jakarta` packages.

  [h4/CANDIDATES.md](h4/CANDIDATES.md) has these and the rest.
