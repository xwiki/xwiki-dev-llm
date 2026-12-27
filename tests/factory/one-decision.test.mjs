import assert from "node:assert/strict";
import { test } from "node:test";
import { startsAlone, whyLook } from "../../factory/lib/one-decision.mjs";

const config = { oneDecision: { codeLines: 3 } };
const TRIAGE = { tier: { level: "low", kinds: [] }, agreement: { recommended: false } };
const data = (more = {}) => ({ stages: { triage: { result: { answer: TRIAGE } },
  fix: { result: { answer: {} } } }, ...more });
const change = (path, lines) => ({ path, added: Array(lines).fill("x"), removed: [] });

test("only a low-risk issue without a proposal to make starts alone, and only when the configuration says so", () => {
  assert.equal(startsAlone(config, TRIAGE), true);
  assert.equal(startsAlone({}, TRIAGE), false);
  assert.equal(startsAlone(config, { ...TRIAGE, tier: { level: "high" } }), false);
  assert.equal(startsAlone(config, { ...TRIAGE, agreement: { recommended: true } }), false);
});

test("a fix needs a full review for its size, its risk, the build or the people it answers", () => {
  const why = (changes, more) => whyLook(config, data(more), changes);
  assert.deepEqual(why([change("a/src/main/A.java", 3), change("a/src/test/java/ATest.java", 500)]), []);
  assert.deepEqual(why([change("a/src/main/A.java", 2), change("a/src/main/B.java", 2)]),
    ["It changes 4 lines of code outside the tests."]);
  const written = (added) => why([{ path: "a/src/main/A.java", added, removed: [] }]).length === 0;
  assert.equal(written(["a", "b", "c", "", "  /**", "   * Says why.", "   *", "   */", "// Why", "## Why", "# Why",
    "<!-- Why -->"]), true);
  assert.equal(written(["a", "b", "#set ($a = 1)", "#menu {"]), false);
  assert.match(why([change("a/pom.xml", 1)]).join(), /how the project is built/);
  const ratio = (value) => `    <xwiki.jacoco.instructionRatio>${value}</xwiki.jacoco.instructionRatio>`;
  const pom = (removed, added) => why([{ ...change("a/pom.xml", 0), removed, added }]).join();
  assert.equal(pom([ratio("0.91")], [ratio("0.94")]), "");
  assert.match(pom([ratio("0.94")], [ratio("0.91")]), /how the project is built/);
  assert.match(pom([ratio("0.91")], [ratio("0.94"), "<module>b</module>"]), /how the project is built/);
  const older = { ...change("a/src/test/java/ATest.java", 9), status: "M" };
  assert.match(why([older]).join(), /an existing test/);
  assert.deepEqual(why([{ ...older, grows: true }, { ...older, status: "A" }]), []);
  assert.match(why([], { raised: [{ kinds: ["api"], why: "New method" }] }).join(), /high-risk/);
  const { stages, ...more } = data();
  const notRun = { ...stages, fix: { result: { ...stages.fix.result, checked: { notRun: ["AIT"] } } } };
  assert.match(why([], { ...more, stages: notRun }).join(), /could not run/);
  assert.match(why([], { respond: { replies: [{}] } }).join(), /replies/);
});
