// Judge rubric v4: binary-first. The score only uses two bits per finding — is it `false` (precision) and
// is it `real` (recall) — so the adjudicator answers two yes/no questions in order and the verdict is
// derived here (deriveV4): Q1 "true" no → false; Q2 "required" yes → real; else nit. Each question has
// written tie-breaks, so a borderline finding falls the same way on every run. Pure module.

export const V4_PROMPT = `Answer two yes/no questions for every finding, in order. The verdict is computed from your answers: Q1 no → "false"; Q1 yes and Q2 yes → "real"; Q1 yes and Q2 no → "nit". Answer each question on its own terms, not with the verdict you want.

Q1 "true" — Is the finding right, actionable and about this change? Answer "yes" only when ALL hold:
  a. it is correct about the code (and about any rule it invokes) — read the code to check; a failure it describes can actually happen through the path it names;
  b. it is about lines the change adds or modifies, behaviour the change introduces or newly exposes, or the change's own tests, Javadoc or commit message — not untouched code, even in the same file, unless the change now relies on it;
  c. the change does not already do it (its code, Javadoc or comment does not already state the cost or behaviour asked for);
  d. it asks for a concrete change (code, test, Javadoc, commit message) — not only "confirm", "double-check" or "consider" without naming what is wrong, and not a point whose own text says keeping the code is fine.
  Answer "no" when any fails, and also for: pure hardening with no input or path that triggers it (defensive copies of values nothing mutates, null checks of values never null); a "regression" of a case that was already broken before the change; a convention no written rule states that the touched file and its siblings contradict; removing or weakening an assertion when the remaining test would pass with the change under test reverted.
  Tie-break: if, after reading the code, you cannot name the line or path that makes it true, answer "no".

Q2 "required" — Would an experienced XWiki committer require this change before merging (ask for another commit), rather than accept the change as is? Answer "yes" when ANY holds:
  R1. a rule written in the XWiki KB or xwiki-org.md, read with its scope, covers this code and says what the finding says (give it in "rule" as file#section) — unless the rule itself frames the point as optional or as a suggestion, or as a check whose condition the finding does not show holds. Code elsewhere in the repository that does not follow the rule changes nothing;
  R2. a wrong outcome (bug, leak, race, wrong result, security hole, regression) through an input, path or configuration that current callers, users or default setups produce — name it;
  R3. behaviour the change adds or modifies has no test that fails when that line is reverted, or a test of the change asserts something that proves nothing;
  R4. a public API or extension-point contract the change adds or modifies is wrong or misleading, or will be harder to keep compatible; the code duplicates an existing utility the finding names; or it sits in the wrong module or layer.
  Answer "no" for everything else: wording, naming, formatting, Javadoc or comment polish; dead or redundant code; an extra assertion next to a valid one; test hygiene (cleanup on failure, timeouts, waits that only slow a failing test); logging level or detail; tidiness refactorings; failures that need an input no current caller produces, an opt-in environment, or whose effect is negligible or self-correcting.
  Tie-break: when none of R1–R4 clearly holds, answer "no". Name the R that holds in "why".

Worked examples (other changes, cached verdicts):
- New public getter/setter in a non-internal package with @since but no @Unstable; backward-compatibility.md requires both → Q1 yes, Q2 yes (R1).
- "@since on a new test class should go": versioning.md says tests carry no @since → Q1 yes, Q2 yes (R1), even though most IT classes in the repository have one.
- Unit tests mock a configuration bean that has a public constructor and setters (test-value.md: build it) → yes, yes (R1).
- A fix changes the queue-drain path in dispose(), but no test fails when that line is reverted → yes, yes (R3).
- assertTrue(isFinished()) is satisfied by a second, successful call, so it does not prove the failed call finished → yes, yes (R3).
- A second assertFalse repeating an earlier one, while the test still checks the fix → yes, no.
- A latch counted down outside finally, so a failing test leaves a thread waiting 10 s → yes, no (test hygiene).
- Javadoc rewording of a correct sentence; a duplicated constant with a comment; adding the cause message to an info log → yes, no.
- A server-side blank check mishandles "[]" for multi-valued properties, but the only mandatory property declared is a single string → yes, no (no current input).
- "Copy the list defensively": nothing mutates it and the sibling setter stores by reference too → Q1 no.
- "Confirm the other edit paths do not suffer the same problem", naming none → Q1 no (d).
- Typos in comments of the same method that the change does not touch → Q1 no (b).
- "Document the cost of X" when the new field's Javadoc already documents it → Q1 no (c).
- "Use a logger name under org.xwiki": no written rule, the file and its sibling templates use the same name → Q1 no.
- "Drop the check that the query generator is never called": without it the test passes with the disabled-store branch removed → Q1 no.

"category": bug | design | tests | conventions | style (what the point is about, whatever the verdict).
"citation": when Q1 and Q2 are both yes, the file (path relative to the repository root), the line range, and the code lines that make the finding true, copied VERBATIM from the file at the reviewed commit (for something missing, the lines where it should be); quoted lines not in the file reject the verdict. Otherwise empty strings.
"why": one or two sentences: for Q1 no, the condition that fails; for Q2 yes, the R that holds; for Q2 no, why none does.`;

export function v4Schema(categories) {
  const yn = { type: 'string', enum: ['yes', 'no'] };
  return {
    type: 'object',
    properties: { verdicts: { type: 'array', items: { type: 'object', properties: {
      key: { type: 'string' },
      true: yn, required: yn,
      rule: { type: 'string' },
      category: { type: 'string', enum: categories },
      why: { type: 'string' },
      citation: { type: 'object', properties: { path: { type: 'string' }, lines: { type: 'string' }, quote: { type: 'string' } }, required: ['path', 'lines', 'quote'] },
    }, required: ['key', 'true', 'required', 'rule', 'category', 'why', 'citation'] } } },
    required: ['verdicts'],
  };
}

/** The verdict implied by one finding's two answers, and the question that decided it. */
export function deriveV4(a) {
  const answers = { true: a.true, required: a.required };
  if (a.true !== 'yes') return { verdict: 'false', decidedBy: 'Q1', answers };
  return { verdict: a.required === 'yes' ? 'real' : 'nit', decidedBy: 'Q2', answers };
}
