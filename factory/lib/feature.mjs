// An issue that asks for something that XWiki does not do yet: no test can fail today for a good reason, so there is
// nothing to reproduce. What Triage expects takes that place: the operator approves how to do it, the tests come with
// the code, and each thing expected is then looked at in the result.

/** Whether the issue of the run asks for something new, as the Triage says. */
export const isFeature = ({ stages }) => stages?.triage?.result?.answer?.work === "feature";

/** What the stages after it get in place of the answer of the Reproduce stage, which has nothing to do. */
export const NOTHING_TO_REPRODUCE = { attempts: 0, refusals: [], result: { checked: { failures: [] }, answer: {
  outcome: "done", problem: "", scenario: "", result: "", watchOut: [], tests: [], why: "", laterChanges: "",
  needsAccess: [] } } };

/** What the new tests show, when the code without the change does not even build with them. */
export const NEEDS_NEW_CODE = "Without the change, the new tests do not build: they use what it adds.";
