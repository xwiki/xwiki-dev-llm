import assert from "node:assert/strict";
import { test } from "node:test";
import { expectations } from "../../factory/lib/expected.mjs";
import { startsAlone, toRead, whyLook } from "../../factory/lib/one-decision.mjs";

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
  assert.equal(startsAlone(config, { ...TRIAGE, waitFor: "Pull request 7645 already fixes it." }), false);
});

test("what the tester saw of a thing expected goes before what the reviewer found", () => {
  const triage = { result: { answer: { expected: ["A", "B", "C", "D"] } } };
  const found = (holds, how) => ({ holds, how, why: "" });
  const expected = [found(true, "read"), found(true, "read"), found(false, "ran"), found(true, "notChecked")];
  const marks = expectations({ stages: { triage }, reviewer: { expected } },
    { expected: [found(false, "ran"), found(true, "notChecked")] });
  assert.deepEqual(marks.map(({ mark, how }) => `${mark}: ${how}`), ["wrong: Seen in XWiki",
    "right: By reading the code", "wrong: By running it", "unknown: Not checked"]);
});

test("what was expected and is not true, or that nobody could check, needs a full review", () => {
  const triage = { result: { answer: { ...TRIAGE, expected: ["It works."] } } };
  const show = { result: { of: "p", answer: { outcome: "nothing", problem: "", views: [] } } };
  const why = (found, tried) => whyLook(config, data({ reviewer: { findings: [], expected: [found] }, stages: { triage,
    fix: { result: { answer: {} } }, show,
    try: { result: { of: "p", answer: { wrong: [], checks: [], notTried: [], expected: [tried] } } } } }), []);
  const [read, unknown] = [{ holds: true, how: "read" }, { holds: false, how: "notChecked" }];
  assert.deepEqual(why(read, unknown), []);
  assert.deepEqual(why(read, { holds: false, how: "ran" }), ["Something that was expected is not true with it."]);
  assert.deepEqual(why(unknown, unknown), ["Something that was expected could not be checked."]);
});

test("a rule that a fix silences is told first", () => {
  const silences = (line) => whyLook(config, data(), [{ path: "a/src/main/A.java", added: [line], removed: [] }]);
  assert.deepEqual(silences('  @SuppressWarnings("javabugs:S2259")'), ["It silences the rule `javabugs:S2259` of the "
    + "code analysis in `A.java`. The reason is in the comment above it."]);
  assert.deepEqual(silences("  return true;"), []);
  // It is what the operator wrote their own pull request for.
  const own = data({ taken: { noIssue: true, silences: ["java:S1"] } });
  assert.doesNotMatch(whyLook(config, own, [{ path: "a/src/main/A.java", added: ['@SuppressWarnings("java:S1")'],
    removed: [] }]).join(), /silences/);
  // A comment in the class of a migration is no migration, and one in a test changes no check.
  assert.deepEqual(whyLook(config, data({ raised: [{ kinds: ["migration"], why: "" }] }), [{ status: "M",
    path: "a/src/test/ATest.java", added: ["     * Why."], removed: ["     * Wy"] }], true), []);
  // A text that names the rule can ask to correct what it finds.
  const named = data({ small: { title: "[Misc] Fix java:S1", body: "" } });
  assert.match(whyLook(config, named, [{ path: "a/src/main/A.java", added: ['@SuppressWarnings("java:S1")'],
    removed: [] }]).join(), /silences the rule `java:S1`/);
});

test("a fix needs a full review for its size, its risk, the build or the people it answers", () => {
  const why = (changes, more) => whyLook(config, data(more), changes);
  assert.deepEqual(why([change("a/src/main/A.java", 3), change("a/src/test/java/ATest.java", 500)]), []);
  assert.deepEqual(why([change("a/src/main/A.java", 2), change("a/src/main/B.java", 2)]),
    ["It changes 4 lines of code outside the tests."]);
  const counted = (path, ...lines) => {
    const [size] = why([{ path, added: [...lines, "a", "b", "c", "d"], removed: [] }]);
    return Number(/changes (\d+) lines of code/.exec(size)?.[1]) - 4;
  };
  assert.equal(counted("a/src/main/A.java", "", "  /**", "   * Says why.", "   *", "   */", "// Why", "/* Why */"), 0);
  assert.equal(counted("a/src/main/A.java", "/* a */ x = 1;", "*/ foo();", "# x"), 3);
  assert.equal(counted("a/src/main/a.css", "* {", "#menu {", " * Why"), 2);
  assert.equal(counted("a/src/main/resources/A.xml", "* [[Page]]", "#set ($a = 1)", "## Why", "<!-- Why -->"), 2);
  assert.equal(counted("a/src/main/resources/A.properties", "# Why", "a=b"), 1);
  assert.equal(counted("a/README.md", "# Title", "* item"), 2);
  assert.match(why([change("a/pom.xml", 1)]).join(), /how the project is built/);
  const ratio = (value) => `    <xwiki.jacoco.instructionRatio>${value}</xwiki.jacoco.instructionRatio>`;
  const pom = (removed, added) => why([{ ...change("a/pom.xml", 0), removed, added }]).join();
  assert.equal(pom([ratio("0.91")], [ratio("0.94")]), "");
  assert.match(pom([ratio("0.94")], [ratio("0.91")]), /how the project is built/);
  assert.match(pom([ratio("0.91")], [ratio("0.94"), "<module>b</module>"]), /how the project is built/);
  const module = ["    <dependency>", "      <groupId>org.xwiki.rendering</groupId>",
    "      <artifactId>xwiki-rendering-syntax-xwiki21</artifactId>", "      <version>${project.version}</version>"];
  const forTests = [...module, "      <scope>test</scope>", "    </dependency>"];
  assert.equal(pom([], forTests), "");
  assert.equal(pom([], [...module, "      <type>pom</type>", "      <scope>test</scope>", "    </dependency>"]), "");
  assert.equal(pom([ratio("0.57")], [ratio("0.91"), ...forTests, ...forTests]), "");
  const commented = ["    <!-- Test dependencies. -->", ...forTests];
  assert.equal(pom([], commented.map((line) => line.replace("project.version", "commons.version"))), "");
  assert.match(pom([], ["<!-- a --><module>b</module><!-- c -->", ...forTests]), /how the project is built/);
  for (const [removed, added] of [[[], [...module, "    </dependency>"]], [[], [...forTests, "<module>b</module>"]],
    [[], forTests.map((line) => line.replace("org.xwiki.rendering", "org.other"))], [[], []], [[], [ratio("0.91")]],
    [[], forTests.map((line) => line.replace("${project.version}", "1.0"))], [["<scope>test</scope>"], forTests],
    [[ratio("0.91")], forTests], [[ratio("0.91")], [ratio("0.57"), ...forTests]]]) {
    assert.match(pom(removed, added), /how the project is built/);
  }
  const older = { ...change("a/src/test/java/ATest.java", 9), status: "M" };
  assert.match(why([older]).join(), /an existing test/);
  // Those that keep all their checks are read as one.
  const kept = (name) => `It changes an existing test, \`${name}.java\`, and keeps all its checks.`;
  assert.deepEqual(toRead(["It is new.", kept("ATest"), "It is big.", kept("BTest")]), ["It is new.",
    "It changes 2 existing tests, and keeps all their checks: `ATest.java`, `BTest.java`.", "It is big."]);
  assert.deepEqual(toRead([kept("ATest")]), [kept("ATest")]);
  assert.equal(toRead(undefined), undefined);
  // The operator is told when it only moves what is checked.
  const moved = (added) => why([{ ...older, removed: ["    assertEquals(1, a);", "a = 1;"], added }]).join();
  assert.match(moved(["  assertEquals(1, a);", "  a = 1;"]), /`\w+\.java`, and keeps all its checks\.$/);
  // The value that is expected can be set above, or be on a line of its own.
  assert.match(moved(["  assertEquals(1, a);", "a = 2;"]), /`\w+\.java`\.$/);
  const wrapped = why([{ ...older, removed: ["import a.B;", '      "&lt;b&gt;",'], added: ['      "<b>",'] }]);
  assert.match(wrapped.join(), /`\w+\.java`\.$/);
  assert.match(why([{ ...older, removed: ["import a.B;", "    // Why"], added: [] }]).join(), /keeps all its checks/);
  assert.match(moved(["  assertEquals(2, a);", "a = 1;"]), /`\w+\.java`\.$/);
  assert.deepEqual(why([{ ...older, grows: true }, { ...older, adds: true }, { ...older, status: "A" }]), []);
  assert.match(why([], { raised: [{ kinds: ["api"], why: "New method" }] }).join(), /high-risk/);
  const { stages, ...more } = data();
  const notRun = { ...stages, fix: { result: { ...stages.fix.result, checked: { notRun: ["AIT"] } } } };
  assert.match(why([], { ...more, stages: notRun }).join(), /could not run/);
  assert.match(why([], { respond: { replies: [{}] } }).join(), /replies/);
});
