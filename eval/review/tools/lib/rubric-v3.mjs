// Judge rubric v3: the adjudicator answers fixed questions per finding, in order, and the verdict is
// derived from the answers here (deriveV3), not chosen freely. Worked examples come from the dev cases'
// cached verdicts. Pure module: the prompt text, the JSON schema and the derivation.

export const Q = {
  correct: ['yes', 'no'],
  scope: ['yes', 'no'],
  handled: ['no', 'yes'],
  ask: ['change', 'none'],
  failure: ['reachable', 'latent', 'none', 'n/a'],
  rule: ['applies', 'minor', 'none'],
  weight: ['behaviour', 'test', 'api', 'none'],
};

export const V3_PROMPT = `Answer these questions for every finding, in this order. The verdict (real / nit / false) is computed from your answers by the rule at the end; do not answer with the verdict you want, answer each question on its own terms.

Q1 "correct" — Is the finding right about the code (and about any rule it invokes)? "no" when it misreads the code; when the failure it describes cannot happen; when it asserts a convention that no written rule states and that the touched file and its siblings contradict; when it asks to remove or weaken an assertion and the remaining test would pass with the change under test reverted (mutate the fixed line in your head: if the test then still passes, the finding is wrong).
Q2 "scope" — Is it about lines the change adds or modifies, behaviour the change introduces or newly exposes, or the change's own tests, Javadoc, commit message? "no" for untouched code, even in the same method or file, unless the change now relies on it.
Q3 "handled" — Does the change already do what is asked (the code, or its own Javadoc/comment, already states the cost or behaviour)? "yes" → nothing to do.
Q4 "ask" — Does it ask for a concrete change (code, test, Javadoc, commit message)? "none" when it only asks to confirm, double-check or consider something without naming what would be wrong, or when its own text says keeping the code is fine.
Q5 "failure" — Only for a claim that something goes wrong at runtime (bug, leak, race, wrong result, security, regression): "reachable" = an input or path that current callers, users or configurations produce leads to a wrong outcome (name it); "latent" = only through an input no current caller produces, an opt-in environment, or the effect is negligible or self-correcting; "none" = no concrete input or path is named and you cannot find one (pure hardening: defensive copies, null checks of values never null, "what if" with nothing that triggers it; a "regression" of a case already broken before the change). "n/a" for a claim that is not about a runtime failure (convention, test quality, design, documentation, style).
Q6 "rule" — Does a rule written in the XWiki KB or xwiki-org.md, read with its scope, cover this code and say what the finding says? "applies" = yes (quote it in "rule" as file#section); "minor" = the rule exists but itself frames the point as optional, a suggestion, or a check whose condition the finding does not show holds (e.g. "check whether the coverage ratio can be raised" without showing coverage grew); "none" = no written rule, or the finding misapplies one. Code in the repository that does not follow a rule never makes it "none".
Q7 "weight" — Leaving rules aside, what does acting on it change? "behaviour" = runtime behaviour in a reachable case; "test" = the change's test would pass with the fix reverted, an assertion the test relies on proves nothing, or behaviour the change adds or modifies has no test that fails when that line is reverted; "api" = a public or extension-point contract is wrong, misleading or harder to keep compatible, the code duplicates an existing tool the finding names, or it sits in the wrong module/layer; "none" = wording, naming, formatting, comment or Javadoc polish, dead or redundant code, an extra assertion next to a valid one, test hygiene (cleanup on failure, timeouts), logging detail, a refactoring for tidiness.

Verdict: Q1 no, Q2 no, Q3 yes, Q4 none, or Q5 none → "false". Otherwise Q6 applies → "real"; Q6 minor → "nit"; Q5 latent → "nit"; Q5 reachable → "real"; Q7 behaviour/test/api → "real"; Q7 none → "nit".

Worked examples (other changes, cached verdicts):
- New public getter/setter in a non-internal package with @since but no @Unstable; backward-compatibility.md requires both → Q6 applies → real.
- "@since on a new test class should go": versioning.md says tests carry no @since → Q6 applies → real, even though most IT classes in the repository have one.
- Unit tests mock a configuration bean that has a public constructor and setters (test-value.md: build it) → Q6 applies → real.
- A fix changes the queue-drain path in dispose(), but no test fails when that line is reverted → Q7 test → real.
- assertTrue(isFinished()) is satisfied by a second, successful call, so it does not prove the failed call finished → Q7 test → real.
- A second assertFalse repeating an earlier one, while the test still checks the fix → Q7 none → nit.
- A latch counted down outside finally, so a failing test leaves a thread waiting 10 s → Q7 none → nit.
- Javadoc rewording of a correct sentence; a duplicated constant with a comment; adding the cause message to an info log → Q7 none → nit.
- A server-side blank check mishandles "[]" for multi-valued properties, but the only mandatory property declared is a single string → Q5 latent → nit.
- "Copy the list defensively": nothing mutates it and the sibling setter stores by reference too → Q5 none → false.
- "Confirm the other edit paths do not suffer the same problem", naming none → Q4 none → false.
- Typos in comments of the same method that the change does not touch → Q2 no → false.
- "Document the cost of X" when the new field's Javadoc already documents it → Q3 yes → false.
- "Use a logger name under org.xwiki": no written rule, the file and its sibling templates use the same name → Q1 no → false.
- "Keep only verifyNoInteractions(eventStore), drop the check that the query generator is never called": an unstubbed generator returns null and the change's new null check then also returns an empty list without touching the store, so without that check the test passes with the disabled-store branch removed → Q1 no → false.

"category": bug | design | tests | conventions | style (what the point is about, whatever the verdict).
"citation": when your answers lead to "real", the file (path relative to the repository root), the line range, and the code lines that make the finding true, copied VERBATIM from the file at the reviewed commit (for something missing, the lines where it should be); quoted lines not in the file reject the verdict. Otherwise empty strings.
"why": one or two sentences, naming the deciding answer.`;

export function v3Schema(categories) {
  const e = (vals) => ({ type: 'string', enum: vals });
  return {
    type: 'object',
    properties: { verdicts: { type: 'array', items: { type: 'object', properties: {
      key: { type: 'string' },
      correct: e(Q.correct), scope: e(Q.scope), handled: e(Q.handled), ask: e(Q.ask),
      failure: e(Q.failure), rule: { type: 'string' }, ruleStatus: e(Q.rule), weight: e(Q.weight),
      category: e(categories),
      why: { type: 'string' },
      citation: { type: 'object', properties: { path: { type: 'string' }, lines: { type: 'string' }, quote: { type: 'string' } }, required: ['path', 'lines', 'quote'] },
    }, required: ['key', 'correct', 'scope', 'handled', 'ask', 'failure', 'ruleStatus', 'rule', 'weight', 'category', 'why', 'citation'] } } },
    required: ['verdicts'],
  };
}

/** The verdict implied by one finding's answers, and the question that decided it. */
export function deriveV3(a) {
  const answers = { correct: a.correct, scope: a.scope, handled: a.handled, ask: a.ask, failure: a.failure, rule: a.ruleStatus, weight: a.weight };
  const d = (verdict, decidedBy) => ({ verdict, decidedBy, answers });
  if (a.correct === 'no') return d('false', 'Q1');
  if (a.scope === 'no') return d('false', 'Q2');
  if (a.handled === 'yes') return d('false', 'Q3');
  if (a.ask === 'none') return d('false', 'Q4');
  if (a.failure === 'none') return d('false', 'Q5');
  if (a.ruleStatus === 'applies') return d('real', 'Q6');
  if (a.ruleStatus === 'minor') return d('nit', 'Q6');
  if (a.failure === 'latent') return d('nit', 'Q5');
  if (a.failure === 'reachable') return d('real', 'Q5');
  return d(a.weight === 'none' ? 'nit' : 'real', 'Q7');
}
