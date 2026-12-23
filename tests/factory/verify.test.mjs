import assert from "node:assert/strict";
import { test } from "node:test";
import { pipe } from "../../factory/lib/sbx.mjs";
import {
  addedTests, checkNewTests, modulesOf, problemWithBuild, problemWithFix, raisedTier, testFiles, verify,
} from "../../factory/lib/verify.mjs";

const change = (path, more = {}) => ({ path, status: "M", id: path, added: [], removed: [], ...more });
const PROOF = change("ui/src/test/java/a/ManagePageTest.java", { status: "A" });
const PAGE = change("ui/src/main/resources/Blog/CategoriesCode.xml");
const IT = "blog-test/blog-test-docker/src/test/it/org/xwiki/blog/BlogCategoriesIT.java";
const ANSWER = {
  tier: { level: "low", why: "" },
  changedTests: [{ path: IT, why: "It expected the bug" }],
  functionalTests: [{ module: "blog-test/blog-test-docker", select: "AllIT$NestedBlogCategoriesIT" }],
  noFunctionalTest: "",
};
const problem = (changes, answer = {}) =>
  problemWithFix({ changes: [PROOF, PAGE, ...changes], proof: [PROOF], answer: { ...ANSWER, ...answer } });

test("a fix that corrects the test that expected the bug is accepted", () => {
  const lines = { removed: ['    assertEquals("{x}", parent);'], added: ['    assertEquals("x", parent);'] };
  assert.equal(problem([change(IT, lines)]), undefined);
  assert.equal(problem([change("ui/pom.xml", { removed: ["<xwiki.jacoco.instructionRatio>0.80</x>"],
    added: ["<xwiki.jacoco.instructionRatio>0.81</x>"] })]), undefined);
});

test("every way to weaken a check is refused", () => {
  const java = "ui/src/test/java/a/OtherTest.java";
  for (const [changes, reason, answer] of [
    [[change(java, { status: "D" })], /A test was deleted/],
    [[change(java, { added: ['    @Disabled("later")'] })], /turns a test off/],
    [[change(java, { added: ["    assumeTrue(false);"] })], /turns a test off/],
    [[change(java, { removed: ["    @Test"] })], /fewer tests/],
    [[change(java, { removed: ["    @Test"], added: ["    // @Test"] })], /fewer tests/],
    [[change("ui/pom.xml", { added: ["  <include>**/OneTest.java</include>"] })], /chooses which tests run/],
    [[change("ui/pom.xml", { added: ["  <excludedGroups>slow</excludedGroups>"] })], /chooses which tests run/],
    [[change(java)], /without saying why/],
    [[change("ui/pom.xml", { added: ["<xwiki.checkstyle.skip>true</xwiki.checkstyle.skip>"] })], /skips a check/],
    [[change("ui/pom.xml", { added: ["  <skipTests>true</skipTests>"] })], /skips a check/],
    [[change("ui/pom.xml", { added: ["  <xwiki.revapi.ignore>"] })], /Revapi/],
    [[change("ui/pom.xml", { removed: ["<xwiki.jacoco.instructionRatio>0.80</x>"],
      added: ["<xwiki.jacoco.instructionRatio>0.79</x>"] })], /lowers the coverage/],
    [[change("ui/pom.xml", { removed: ["<xwiki.jacoco.instructionRatio>0.80</x>"] })], /lowers the coverage/],
    [[change("api/src/main/java/A.java", { added: ["  x(); // NOSONAR"] })], /silences a check/],
    [[change("Jenkinsfile")], /cannot change/],
    [[change(".github/workflows/ci.yml")], /cannot change/],
    [[change(IT)], /name it in functionalTests/, { functionalTests: [] }],
    [[], /shows in the UI/, { functionalTests: [] }],
    [[], /Not a module/, { functionalTests: [{ module: "../x", select: "A" }] }],
    [[], /Not a test/, { functionalTests: [{ module: "x", select: "A -Dy" }] }],
  ]) {
    assert.match(problem(changes, answer) ?? "accepted", reason);
  }
  assert.equal(problem([], { functionalTests: [], noFunctionalTest: "No test opens this page" }), undefined);
});

test("the Reproduce test must come back untouched, and a fix must fix something", () => {
  const fix = (...changes) => problemWithFix({ changes, proof: [PROOF], answer: ANSWER });
  assert.match(fix(PAGE), /The Reproduce test is gone/);
  assert.match(fix({ ...PROOF, id: "other" }, PAGE), /The Reproduce test changed/);
  assert.match(fix(PROOF), /Nothing but tests/);
});

test("the files can raise the tier, whatever the session says", () => {
  assert.equal(raisedTier({ changes: [PAGE], answer: ANSWER }), undefined);
  assert.match(raisedTier({ changes: [change("x/blog-legacy/src/main/java/A.java")], answer: ANSWER }), /legacy/);
  const migration = change("api/src/main/java/A.java", { added: ["class A extends AbstractHibernateDataMigration"] });
  assert.match(raisedTier({ changes: [migration], answer: ANSWER }), /data migration/);
  assert.equal(raisedTier({ changes: [], answer: { tier: { level: "high", why: "API" } } }), "API");
});

test("the modules built are the closest ones with a pom, without those of the functional tests", () => {
  const poms = ["pom.xml", "ui/pom.xml", "api/pom.xml"];
  const exists = (path) => poms.includes(path);
  assert.deepEqual(modulesOf([PROOF, PAGE, change(IT), change("api/pom.xml")], exists), ["api", "ui"]);
  assert.deepEqual(modulesOf([PAGE, change("pom.xml")], exists), ["."]);
});

const passed = (method) => ({ class: "a.ManagePageTest", method, state: "passed", type: "", message: "" });
const WANTED = [{ class: "a.ManagePageTest", method: "delete" }];

test("a build counts only when it passes, with the proof of the bug among its tests", () => {
  const build = (reports, code = 0) => problemWithBuild({ code, reports, output: "[ERROR] coverage" }, WANTED);
  assert.equal(build([passed("delete")]), undefined);
  assert.match(build([passed("deleteAll")]), /did not run: a\.ManagePageTest#delete/);
  assert.match(build([{ ...passed("delete"), state: "skipped" }]), /did not run/);
  assert.match(build([passed("delete")], 1), /build fails:\n\[ERROR\] coverage/);
  assert.match(build([{ ...passed("delete"), state: "failed", message: "expected" }]), /Tests fail:\n.*expected/);
  const setup = { ...passed("delete"), state: "error", message: "setup" };
  assert.match(problemWithBuild({ code: 1, reports: [setup], output: "Caused by: a\nx\nCaused by: b\n" }, []),
    /setup\nCaused by: b$/);
  assert.match(problemWithBuild({ code: 0, reports: [], output: "" }, []), /No test ran/);
});

test("a red functional test is tried twice, and the second result is told apart", async () => {
  const play = async (...functional) => {
    const reports = ["<testcase name=\"delete\" classname=\"a.ManagePageTest\"/>", ...functional];
    const builds = [];
    const read = [];
    const runner = async (program, args) => {
      if (!args[5].includes("mvn")) read.push(args.slice(7).join(" "));
      if (args[5].includes("mvn")) builds.push(args.slice(7).join(" "));
      return { code: 0, stdout: Buffer.from(args[5].includes("mvn") ? "log" : reports.shift()), stderr: "" };
    };
    const options = { modules: ["ui"], proofTests: WANTED, functionalTests: ANSWER.functionalTests, say: () => {} };
    return { builds, read, ...await verify("box", options, runner) };
  };
  const red = '<testcase name="t" classname="a.IT"><failure message="m" type="t"></failure></testcase>';
  const green = '<testcase name="t" classname="a.IT"/>';
  const good = await play(green);
  assert.equal(good.problem, undefined);
  assert.equal(good.builds[0].includes("-Plegacy,quality -pl ui -am"), true);
  assert.match(good.builds[1], /-Dit\.test=AllIT\$NestedBlogCategoriesIT .*-Dxwiki\.test\.ui\.offline=true/);
  // The reports of another functional test must not count for this one.
  assert.deepEqual(good.read.map((args) => args.split(" ").slice(-2)),
    [["surefire", "*"], ["failsafe", "./blog-test/blog-test-docker"]]);
  assert.match((await play(red, green)).checks[1], /on the second try only/);
  const bad = await play(red, red);
  assert.match(bad.problem, /twice\. Tests fail/);
  assert.equal(bad.builds.length, 3);
});

test("a pipe fails when either side does", async () => {
  await pipe(["head", "-c", "5000000", "/dev/zero"], ["bash", "-c", "[ $(wc -c) -eq 5000000 ]"]);
  await assert.rejects(pipe(["bash", "-c", "echo broken >&2; exit 3"], ["cat"]), /bash failed \(3\): broken/);
  await assert.rejects(pipe(["echo", "x"], ["bash", "-c", "cat; exit 4"]), /bash failed \(4\)/);
});

test("after a review, the test of the bug can change but not go, and no review comment is left", () => {
  const answer = { ...ANSWER, changedTests: [] };
  const check = (changes, reviewed) => problemWithFix({ changes, proof: [PROOF], answer, reviewed });
  const changed = { ...PROOF, id: "other" };
  assert.match(check([changed, PAGE], false), /Reproduce test changed/);
  assert.equal(check([changed, PAGE], true), undefined);
  assert.match(check([PAGE], true), /Reproduce test is gone/);
  assert.match(check([PROOF, { ...PAGE, added: ["## REVIEW: why?"] }], true), /REVIEW: comment is still in/);
});

test("a fix cannot change what an editor runs when it opens the project", () => {
  for (const path of [".idea/workspace.xml", "ui/.vscode/tasks.json", ".run/Build.run.xml"]) {
    assert.match(problem([change(path, { status: "A" })]), /cannot change in a fix/);
  }
});

test("the new unit tests are found, without those already proven nor the functional ones", () => {
  const added = ["    @Test", "    void one() throws Exception", "    public void two()", "    private void help()"];
  const changes = [change("ui/src/test/java/a/B.java", { added }), change(IT, { added }), PAGE, change("ui/pom.xml")];
  assert.deepEqual(addedTests(changes, [{ class: "a.B", method: "one" }]), [{ class: "a.B", method: "two" }]);
  assert.deepEqual(testFiles(changes), ["ui/src/test/java/a/B.java", IT, "ui/pom.xml"]);
});

test("each new test must fail without the fix, or say what it keeps", async () => {
  const tests = ["one", "two", "setUp"].map((method) => ({ class: "a.B", method }));
  const FAILURE = '<failure type="x" message="y"/>';
  const check = (states, guards = [], code = 0) => {
    const cases = Object.entries(states).map(([name, state]) =>
      `<testcase classname="a.B" name="${name}">${state === "red" ? FAILURE : ""}</testcase>`);
    const runner = async (program, args) => ({ code: args[5].includes("mvn") ? code : 0, stderr: "",
      stdout: Buffer.from(args[5].includes("mvn") ? "maven" : cases.join("")) });
    return checkNewTests("sandbox", { tests, modules: ["ui"], guards }, runner);
  };
  assert.match((await check({ one: "red", "two(int)[1]": "red" })).check, /fail too, as they must \(2\)/);
  assert.match((await check({ one: "red", two: "green" })).problem, /do not test it: a\.B#two\./);
  const guards = [{ test: "a.B#two", why: "Deleting a category with a parent" }];
  assert.match((await check({ one: "red", two: "green" }, guards)).check, /1 of the 2 .* the others keep/);
  assert.match((await check({}, [], 1)).check, /does not build with them/);
});
