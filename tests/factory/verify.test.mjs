import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pipe } from "../../factory/lib/sbx.mjs";
import {
  addedTests, browserTestsBeside, buildDependents, checkNewTests, checkWithout, functionalContent, judgeDependents,
  isFileOf, judgeFunctional, knownCheck, newFunctionalTests, olderClasses, problemWithBuild,
  problemWithNewBrowserTests, problemWithFix, problemWithNames, raisedRisk, renderingTests, releasedContent,
  testFiles, verify,
} from "../../factory/lib/verify.mjs";

// What a test misses is kept there.
process.env.XWIKI_LLM_WORK = mkdtempSync(join(tmpdir(), "factory-verify-"));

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
    [[change(java, { added: ["@EnabledOnOs(OS.AIX)"] })], /turns a test off/],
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
    [[change(IT)], /name it in functionalTests/,
      { functionalTests: [{ module: "x", select: "AllIT$NestedSubBlogCategoriesIT" }] }],
    [[], /shows in the UI/, { functionalTests: [] }],
    [[], /Not a module/, { functionalTests: [{ module: "../x", select: "A" }] }],
    [[], /Not a test/, { functionalTests: [{ module: "x", select: "A -Dy" }] }],
  ]) {
    assert.match(problem(changes, answer) ?? "accepted", reason);
  }
  assert.equal(problem([], { functionalTests: [], noFunctionalTest: "No test opens this page" }), undefined);
  const api = { changes: [PROOF, change("api/src/main/java/A.java")], proof: [PROOF],
    answer: { ...ANSWER, functionalTests: [] } };
  assert.equal(problemWithFix(api), undefined);
  // Something new comes with a test: to name one that is there already is not enough.
  const named = [{ module: "it", select: "OldIT" }];
  const built = (...tests) => problemWithFix({ changes: [PAGE, ...tests], proof: [], feature: true,
    answer: { ...ANSWER, functionalTests: named } });
  const it = (added) => ({ ...PROOF, path: "a-test-docker/src/test/it/org/xwiki/OldIT.java", status: "M", id: "it",
    removed: [], grows: true, added });
  assert.match(built(), /Nothing tests what is new/);
  assert.match(built(it(["  // More."])), /Nothing tests what is new/);
  assert.equal(built(it(["  void shows(TestUtils setup)"])), undefined);
  assert.match(problemWithFix({ ...api, high: true }), /is high risk: name in functionalTests/);
});

test("the Reproduce test must come back untouched, and a fix must fix something", () => {
  const fix = (...changes) => problemWithFix({ changes, proof: [PROOF], answer: ANSWER });
  assert.match(fix(PAGE), /The Reproduce test is gone/);
  const lines = change(PROOF.path, { status: "A", added: ["  a();"] });
  assert.match(problemWithFix({ changes: [{ ...lines, id: "other", added: ["  b();"] }, PAGE], proof: [lines],
    answer: ANSWER }), /The Reproduce test changed/);
  assert.match(fix(PROOF), /Nothing but tests/);
});

test("an older test beside the Reproduce test can be corrected, and the Reproduce test stays whole", () => {
  const path = "api/src/test/java/a/MigrationTest.java";
  const added = ["    @Test", "    void keeps()", "    {", '        assertEquals("A,B", order());', "    }", ""];
  const proof = change(path, { added });
  const fix = (more, answer = { changedTests: [{ path, why: "It expected the bug" }] }, now = proof) => problemWithFix(
    { changes: [{ ...now, id: "new", ...more }, PAGE], proof: [now], answer: { ...ANSWER, ...answer } });
  const corrected = { removed: ['        assertEquals("B,A", old());'],
    added: [...added.slice(1), "    @Test", '        assertEquals("A,B", old());'] };
  assert.equal(fix(corrected), undefined);
  assert.match(fix(corrected, { changedTests: [] }), /without saying why/);
  assert.match(fix({ added: corrected.added.filter((line) => !/A,B", order/.test(line)) }), /Restore its lines/);
  assert.equal(fix({ added: [...added, "    @Test"], grows: true }, { changedTests: [] }), undefined);
  // The same line written once does not count for two.
  assert.match(fix({ added }, undefined, { ...proof, added: [...added, added[3]] }), /Restore its lines/);
  // In a class that Reproduce created, a test can be added.
  assert.equal(fix({ added: [...added, "    @Test"] }, { changedTests: [] }, { ...proof, status: "A" }), undefined);
  assert.deepEqual(olderClasses([proof, PROOF, PAGE]), [{ class: "a.MigrationTest" }]);
});

test("the files can raise the tier, whatever the session says", () => {
  const risk = (changes, tier = ANSWER.tier, allowed = undefined) =>
    raisedRisk({ changes, answer: { tier }, allowed })?.kinds.join();
  assert.equal(risk([PAGE]), undefined);
  assert.equal(risk([change("x/blog-legacy/src/main/java/A.java")]), "legacy");
  // What only comes with its tests is no risk.
  const ratio = (value) => `    <xwiki.jacoco.instructionRatio>${value}</xwiki.jacoco.instructionRatio>`;
  const pom = (more) => change("x/blog-legacy/pom.xml", { added: [ratio("0.5"), ...more], removed: [ratio("0.4")] });
  assert.equal(risk([change("x/blog-legacy/src/test/java/ATest.java"), pom([])]), undefined);
  assert.equal(risk([pom(["    <packaging>jar</packaging>"])]), "legacy");
  const migration = change("api/src/main/java/A.java", { added: ["class A extends AbstractHibernateDataMigration"] });
  const known = change("api/src/main/java/CategoryLocationMigration.java");
  assert.equal(risk([migration]), "migration");
  assert.equal(risk([known]), "migration");
  assert.equal(risk([change("api/src/test/java/CategoryLocationMigrationTest.java")]), undefined);
  assert.equal(risk([], { level: "high", kinds: ["api"], why: "" }), "api");
  assert.equal(risk([], { level: "high", kinds: [], why: "" }), "");
  // An approved plan covers its own kinds only.
  assert.equal(risk([known], { level: "high", kinds: ["migration"], why: "" }, ["migration"]), undefined);
  assert.equal(risk([known], { level: "high", kinds: ["migration", "api"], why: "" }, ["migration"]), "migration,api");
  assert.equal(risk([known], ANSWER.tier, ["api"]), "migration");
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

test("an older unit test that fails without the change too is left out, and nothing else is", async () => {
  const red = (name) => `<testcase name="${name}" classname="a.T"><failure message="m" type="t"></failure></testcase>`;
  const green = '<testcase name="delete" classname="a.ManagePageTest"/>';
  let more = "";
  const play = async (reports, knownRed, code = 0) => {
    const builds = [];
    const runner = async (program, args) => {
      const isBuild = args[5].includes("mvn");
      if (isBuild) builds.push(args.slice(7).join(" "));
      const output = isBuild
        ? `[INFO] --- surefire:3:test (default-test) @ a ---\n[ERROR] There are test failures.${more}`
        : /reports/.test(args[5]) ? reports : "";
      return { code: isBuild ? code : 0, stdout: Buffer.from(output), stderr: "" };
    };
    return { builds, ...await verify("box", { modules: ["a"], proofTests: WANTED, functionalTests: [], alone: true,
      say: () => {}, knownRed }, runner) };
  };
  const first = await play(green + red("old"), undefined, 1);
  assert.deepEqual([first.redTests, first.builds[0].includes("failure.ignore")], [["a.T#old"], false]);
  const skipped = '<testcase name="later" classname="a.T"><skipped/></testcase>';
  const next = await play(green + skipped + red("old"), ["a.T#old"]);
  assert.deepEqual([next.problem, next.builds[0].includes("failure.ignore")], [undefined, true]);
  assert.match(next.checks[0], /^These unit tests fail without the change too: a\.T#old\.$/);
  assert.match(next.checks[1], / 1 unit tests pass/);
  assert.match((await play(green + red("old") + red("new"), ["a.T#old"])).problem, /^Tests fail:\na\.T#new/);
  assert.match((await play(green + red("old"), ["a.T#old"], 1)).problem, /^The build fails/);
  // It is in no report, as the tests that it stopped.
  more = "\n[INFO] --- surefire:3:test (default-test) @ b ---\n[ERROR] There was a timeout in the fork";
  assert.match((await play(green + red("old"), ["a.T#old"])).problem, /^The build fails:[^]*There was a timeout/);
  more = "";
  // The test of the bug must pass, whatever it did before.
  assert.match((await play(red("x") + red("delete").replace("a.T", "a.ManagePageTest"),
    ["a.T#x", "a.ManagePageTest#delete"])).problem, /did not run: a\.ManagePageTest#delete/);
});

test("a red functional test is tried twice, and the second result is told apart", async () => {
  let output = "log";
  let leftOut = "";
  let code = 0;
  let testModules = [];
  let proofTests = WANTED;
  let knownRed;
  let newTests = [];
  const play = async (...functional) => {
    const reports = ["<testcase name=\"delete\" classname=\"a.ManagePageTest\"/>", ...functional];
    const builds = [];
    const downloads = [];
    const runner = async (program, args) => {
      if (args[5].startsWith("tail")) return { code: 0, stdout: Buffer.from(leftOut), stderr: "" };
      if (/dependency:get|_remote\.repositories|jobs\/status/.test(args[5])) {
        if (args.length > 7) downloads.push(args.slice(7).join(" "));
        return { code: 0, stdout: Buffer.from(""), stderr: "" };
      }
      const isBuild = args[5].includes("mvn");
      if (isBuild) builds.push(args.slice(7).join(" "));
      return { code: args.some((arg) => arg.startsWith("-Dit.test")) ? code : 0,
        stdout: Buffer.from(isBuild ? output : reports.shift()), stderr: "" };
    };
    const options = { modules: ["ui"], proofTests, functionalTests: ANSWER.functionalTests, say: () => {},
      testModules, newTests, knownRed };
    return { builds, downloads, ...await verify("box", options, runner) };
  };
  const red = '<testcase name="t" classname="a.IT"><failure message="m" type="t"></failure></testcase>';
  const green = '<testcase name="t" classname="a.IT"/>';
  const good = await play(green);
  assert.equal(good.problem, undefined);
  assert.equal(good.builds[0].includes("-Plegacy,quality -pl ui -am"), true);
  assert.match(good.builds[1], /-Dit\.test=AllIT\$NestedBlogCategoriesIT .*-Dxwiki\.test\.ui\.offline=true/);
  assert.match((await play(red, green)).checks[1], /on the second try only/);
  // The test of the bug can be one of them: it must be among those that pass.
  proofTests = [{ ...ANSWER.functionalTests[0], class: "org.x.AllIT$NestedBlogCategoriesIT", method: "height" }];
  const own = '<testcase name="height(TestUtils)" classname="org.x.AllIT$NestedBlogCategoriesIT"/>';
  assert.match((await play(own)).checks[1], /that of the bug included/);
  assert.match((await play(green, green)).problem, /did not run: .*#height/);
  // An older one that fails without the change too stops Maven, and says nothing of the change.
  knownRed = ["a.IT#t"];
  code = 1;
  output = "[ERROR] Tests run: 2, Failures: 1";
  assert.match((await play(`${own}${red}`)).checks[1], /passes \(1 tests.*These older ones fail .* too: a\.IT#t\.$/);
  assert.match((await play(`${red}${red.replace('"t"', '"u"')}`, red)).problem, /did not run/);
  const another = await play(red, `${own}${red}${red.replace('"t"', '"u"')}`);
  assert.match(another.red[0].problem, /twice\. Tests fail:\na\.IT#u/);
  [knownRed, code, output] = [undefined, 0, "log"];
  proofTests = WANTED;
  // The page objects that a fix changes are in no snapshot, and only their own build checks their code.
  testModules = ["objects"];
  const changed = await play("", green);
  assert.match(changed.builds[1], /-pl objects .*-DskipTests$/);
  assert.match(changed.builds[2], /-Dit\.test=.* -Dxwiki\.checkstyle\.skip=true .*-Dxwiki\.spoon\.skip=true/);
  assert.deepEqual([changed.builds[1].includes("skip=true"), changed.redCheck], [false, undefined]);
  // What fails there without the change too is left out, and nothing else.
  knownRed = [knownCheck("spoon")];
  const without = await play("", green);
  assert.match(without.builds[1], /-DskipTests -Dxwiki\.spoon\.skip=true$/);
  assert.match(without.checks[1], /^Left out .* without the change: spoon\.$/);
  knownRed = undefined;
  testModules = [];
  leftOut = "a/HTTPTest.java#proxy\n";
  output = "Unmeasured: Link Checker\n[WARNING] Rule violated for bundle Link Checker: 0.6, not 0.7\n";
  assert.match((await play(green)).checks[2], /^Coverage not checked, as it is too low there .*: Link Checker\.$/);
  // Another module must keep its coverage, whatever a test prints.
  output += "Unmeasured: Core\n[WARNING] Rule violated for bundle Core: 0.8, not 0.9\n";
  assert.equal((await play(green)).problem, "Too little is covered by tests:\nCore: 0.8, not 0.9");
  output = "log";
  assert.match((await play(green)).checks[1], /^Not run, as they fail in a sandbox .*: a\.HTTPTest#proxy\.$/);
  leftOut = "";
  output = "Unmeasured: Link Checker\n[WARNING] Rule violated for bundle Link Checker: 0.6, not 0.7\n";
  assert.match((await play(green)).checks[1], /^Coverage not checked, .*: Link Checker\.$/);
  output = "log";
  const bad = await play(red, red);
  assert.deepEqual([bad.problem, bad.builds.length], [undefined, 3]);
  assert.match(bad.red[0].problem, /twice\. Tests fail/);
  // It is only the fault of a change that touches none of it when it passes without the change.
  assert.match(judgeFunctional(bad.red, [[]]).problem, /^Functional test AllIT\$NestedBlogCategoriesIT, twice/);
  assert.match(judgeFunctional(bad.red, [["a.IT#t: other"]]).checks[0],
    /0 tests pass\. These fail without .*: IT#t\.$/);
  const [edit, setup] = ["#edit(TestUtils): Timeout", "#: Timeout"].map((one) => `org.xwiki.AllIT$NestedLinkIT${one}`);
  const saidOf = (tests) => judgeFunctional([{ select: "AllIT$NestedLinkIT", tests, passed: 1 }], [tests]).checks[0];
  assert.match(saidOf([edit]), /1 tests pass\. These fail without the change too: edit\.$/);
  assert.match(saidOf([edit, setup]), /without the change either: edit, AllIT\$NestedLinkIT\. /);
  // When XWiki does not start without the change, for whatever reason, there is nothing to compare with.
  const unsure = judgeFunctional(bad.red, [["a.IT#: Timeout"]]);
  assert.deepEqual([unsure.problem, unsure.notRun], [undefined, ["AllIT$NestedBlogCategoriesIT"]]);
  const stops = [{ ...bad.red[0], tests: ["a.IT#: NullPointerException"] }];
  assert.match(judgeFunctional(stops, [["a.IT#t: m"]]).problem, /twice/);
  testModules = ["objects"];
  const touching = await play("", red, red);
  assert.deepEqual([touching.problem, touching.red[0].touched], [undefined, true]);
  // The change is also in functional tests: an older failure is not its fault only when it is the same without it.
  assert.equal(judgeFunctional(touching.red, [["a.IT#t: t m"]]).problem, undefined);
  const ofSelenium = (session) => [`a.IT#t: Timeout no button\nSession ID: ${session}`];
  const selenium = [{ ...touching.red[0], tests: ofSelenium(1) }];
  assert.equal(judgeFunctional(selenium, [ofSelenium(2)]).problem, undefined);
  for (const without of ["a.IT#t: t other", "a.IT#: Timeout"]) {
    assert.match(judgeFunctional(touching.red, [[without]]).problem, /twice\. Tests fail/);
  }
  // A test that the change adds is its fault, and so is that of the bug, which has to pass.
  newTests = [{ path: "x-test/x-test-docker/src/test/it/a/IT.java", method: "t" }];
  assert.match((await play("", red, red)).problem, /twice\. Tests fail/);
  // One of the same name in another class is not it.
  newTests[0].path = "x-test/x-test-docker/src/test/it/a/OtherIT.java";
  assert.equal((await play("", red, red)).problem, undefined);
  newTests = [];
  proofTests = [{ ...ANSWER.functionalTests[0], class: "org.x.AllIT$NestedBlogCategoriesIT", method: "height" }];
  assert.match((await play("", red, red)).problem, /twice\. Tests fail/);
  assert.equal((await play("", `${own}${red}`, `${own}${red}`)).red[0].touched, true);
  proofTests = WANTED;
  testModules = [];
  // When nothing ran, a second try would be the same.
  output = "[ERROR] No tests were executed!  (Set -DfailIfNoTests=false to ignore this error.)";
  const none = await play("");
  assert.match(none.problem, /^Functional test AllIT\$NestedBlogCategoriesIT\. No test ran/);
  assert.equal(none.builds.length, 2);
  // A missing Docker image says nothing about the fix.
  output = 'InternalServerErrorException: Status 500: {"message":"unknown: failed to resolve reference '
    + '\\"docker.io/testcontainers/ryuk:0.6.0\\": 403 Forbidden"}';
  // But a test that ran does, whatever the output says.
  assert.match((await play(red, red)).red[0].problem, /twice/);
  const stopped = '<testcase name="" classname="a.IT"><error message="m" type="t"></error></testcase>';
  const { problem, builds, checks, notRun } = await play(stopped);
  assert.deepEqual([problem, builds.length, notRun], [undefined, 2, ["AllIT$NestedBlogCategoriesIT"]]);
  assert.match(checks[1], /could not run here: it needs the Docker image testcontainers\/ryuk:0\.6\.0, which/);
  // Nor does what XWiki needs and that no earlier test downloaded, when no site has it.
  output = "ArtifactResolutionException: The following artifacts could not be resolved: a.b:c:jar:1.0, "
    + "d:e:jar:tests:2: Cannot access xwiki (https://nexus) in offline mode "
    + "and the artifact a.b:c:jar:1.0 has not been downloaded";
  output += "\nNo versions available for f:g:jar:[1,2) within specified range";
  code = 1;
  const away = await play(stopped, stopped);
  assert.deepEqual([away.problem, away.builds.length], [undefined, 3]);
  assert.deepEqual(away.downloads, ["f:g:[1,2) a.b:c:1.0:jar d:e:2:jar:tests"]);
  assert.match(away.checks[1], /could not run here: it needs f:g:\[1,2\) and 2 more, which could not/);
  code = 0;
  // Nor does a Docker that the test is too old for.
  output = "Could not find a valid Docker environment.\n\tUnixSocketClientProviderStrategy: failed with exception "
    + 'BadRequestException (Status 400: {"message":"client version 1.32 is too old"}\n)';
  const old = await play(stopped);
  assert.deepEqual([old.problem, old.builds.length], [undefined, 2]);
  assert.match(old.checks[1],
    /could not run here: its version of Testcontainers cannot use Docker.*1\.32 is too old\.$/);
});

test("the modules that use the change are built with it, or after it when modules are built alone", async () => {
  const play = async (options, reports, code = 0) => {
    const builds = [];
    const runner = async (program, args) => {
      if (args[5].startsWith("tail")) return { code: 0, stdout: Buffer.from(""), stderr: "" };
      const isBuild = args[5].includes("mvn");
      if (isBuild) builds.push(args.slice(9).join(" "));
      return { code: isBuild && builds.length > 1 ? code : 0, stderr: "",
        stdout: Buffer.from(isBuild ? "[ERROR] No symbol" : reports.shift()) };
    };
    return { builds, ...await verify("box", { modules: ["core"], proofTests: [], functionalTests: [], say: () => {},
      dependents: { first: ["rest", "ui"], more: 3 }, ...options }, runner) };
  };
  const green = '<testcase name="t" classname="a.T"/>';
  const red = '<testcase name="t" classname="a.T"><failure message="m" type="t"></failure></testcase>';
  const together = await play({}, [green]);
  assert.deepEqual(together.builds, ["-Plegacy,quality -pl core,rest,ui -am"]);
  assert.match(together.checks[0],
    /with those of the 2 modules that use what the fix changes, 3 others not being built\.$/);
  const after = await play({ alone: true }, [green, green]);
  assert.deepEqual(after.builds, ["-Plegacy,quality -pl core",
    "-Plegacy -fae -nsu -Dmaven.test.failure.ignore=true -pl rest,ui"]);
  assert.match(after.checks[1], /1 unit tests pass in the 2 modules/);
  const broken = await play({ alone: true }, [green, red]);
  assert.deepEqual([broken.problem, broken.used.red], [undefined, ["a.T#t: t m"]]);
  assert.equal((await play({ alone: true }, [green, ""], 1)).used.fails, "[ERROR] No symbol");
});

const RED_SCRIPT = "[INFO] --- frontend:2.0.2:pnpm (default-pnpm-2) @ web ---\n"
  + "[ERROR]  FAIL  src/a.test.ts > A > old > one\n[ERROR] AssertionError: expected 1 to be 2\n"
  + "[INFO]  Test Files  1 failed (1)\n[ERROR] There are test failures.\nFailed to run task: 'pnpm' failed.\n";

/** Runs verify() on modules made with Node.js, whose builds exit with `codes` and print `outputs`. */
async function playScripts(options, codes, outputs = []) {
  const builds = [];
  const runner = async (program, args) => {
    const isBuild = args[5].includes("mvn");
    if (isBuild) builds.push(`${args[5].includes("mvn clean package") ? "package " : ""}${
      args.slice(args[5].includes("mvn clean package") ? 8 : 9).join(" ")}`);
    return { code: isBuild ? codes.shift() : 0, stderr: "", stdout: Buffer.from(isBuild ? outputs.shift() ?? "" : "") };
  };
  return { builds, ...await verify("box", { modules: ["web"], proofTests: [], functionalTests: [], say: () => {},
    alone: true, scripts: { packages: ["node", "ui"], only: true }, ...options }, runner) };
}

test("the JavaScript packages of others are built first, and a module of them needs no Java test", async () => {
  const green = await playScripts({}, [0, 0]);
  assert.deepEqual([green.problem, green.builds], [undefined, ["package -pl node,ui",
    "-Plegacy,quality -Dmaven.test.failure.ignore=true -pl web"]]);
  assert.match(green.checks[0], /^Build, quality checks and the JavaScript tests pass\.$/);
  const broken = await playScripts({}, [1],
    ["[INFO] src/a.ts(3,4): error TS2307: Cannot find module 'b'.\n[ERROR] $ tsc"]);
  assert.equal(broken.problem,
    "The JavaScript packages do not build:\nsrc/a.ts(3,4): error TS2307: Cannot find module 'b'.");
  const other = await playScripts({ scripts: { packages: [], only: false } }, [0]);
  assert.equal(other.problem, "No test ran.");
  // The revert of a fix has nothing to prove.
  const quiet = await playScripts({ scripts: { packages: [], only: false }, mayBeSilent: true }, [0]);
  assert.deepEqual([quiet.problem, quiet.checks[0]],
    [undefined, "To look at: the build and its quality checks pass, but no unit test ran."]);
  // The bug shows in a browser, and nothing says that the module has other tests.
  const shown = await playScripts({ scripts: { packages: [], only: false },
    proofTests: [{ module: "x-test/x-test-docker", class: "a.AllIT$NestedXIT", method: "x" }] }, [0]);
  assert.equal(shown.problem, undefined);
});

test("a change of functional tests alone builds only their modules", async () => {
  const { problem, builds, checks } = await playScripts({ modules: [], testModules: ["x-test/x-test-docker"],
    scripts: { packages: [], only: true } }, [0]);
  assert.deepEqual([problem, builds.length, checks], [undefined, 1, []]);
  assert.match(builds[0], /-pl x-test\/x-test-docker .*-DskipTests$/);
});

test("the JavaScript tests that only a report names are read from it", async () => {
  const runner = async (program, args) => {
    const isBuild = args[5].includes("mvn");
    const report = args[5].startsWith("cat") && args.at(-1) === "/p/target/unit-tests.xml";
    return { code: isBuild ? 1 : 0, stderr: "", stdout: Buffer.from(isBuild
      ? "[INFO] JUNIT report written to /p/target/unit-tests.xml\n[ERROR] Failed tasks:\n"
      : report ? '<testcase classname="src/a.test.ts" name="A &gt; b"><failure message="not 2" type="E"></failure>'
        + "</testcase>"
        + '<testcase classname="src/a.test.ts" name="A &gt; c"/>' : "") };
  };
  const { problem, redScripts } = await verify("box", { modules: ["web"], proofTests: [], functionalTests: [],
    say: () => {}, alone: true, scripts: { packages: [], only: true } }, runner);
  assert.deepEqual(redScripts, ["/p: src/a.test.ts > A > b"]);
  assert.equal(problem, "JavaScript tests fail:\n/p: src/a.test.ts > A > b\nnot 2");
});

test("a JavaScript test that fails does not stop the build, nor the fix when it does without it too", async () => {
  // Maven goes on, so what comes after the failure is checked by the same build.
  const red = await playScripts({}, [0, 0], ["", RED_SCRIPT]);
  assert.deepEqual(red.redScripts, ["web: src/a.test.ts > A > old > one"]);
  assert.match(red.problem, /^JavaScript tests fail:\nweb: .*\nAssertionError: expected 1 to be 2/);
  const known = { knownRed: red.redScripts };
  const green = await playScripts(known, [0, 0], ["", RED_SCRIPT]);
  assert.deepEqual([green.problem, green.builds.length], [undefined, 2]);
  assert.match(green.checks[0], /fail without the change too: web: src\/a\.test\.ts > A > old > one\.$/);
  assert.match(green.checks[1], /the other JavaScript tests pass\.$/);
  const next = RED_SCRIPT + RED_SCRIPT.replaceAll("a.test.ts", "next.test.ts");
  assert.match((await playScripts(known, [0, 0], ["", next])).problem, /next\.test\.ts/);
  const unclean = await playScripts(known, [0, 1], ["", `${RED_SCRIPT}  3:4  error  Unused  x`]);
  assert.match(unclean.problem, /^The build fails:\n {2}3:4 {2}error {2}Unused {2}x/);
});

test("Java tests that end badly fail a build that goes on, even when no report says so", () => {
  const output = "[INFO] --- surefire:3.7.0:test (default-test) @ web ---\n"
    + "[ERROR] There was a timeout in the fork\n[INFO] --- jar:3.4.2:jar (default-jar) @ web ---\n";
  const reports = [{ class: "a.B", method: "one", state: "passed" }];
  assert.match(problemWithBuild({ code: 0, reports, output }, []), /^The build fails:\n.*timeout in the fork/);
  assert.equal(problemWithBuild({ code: 0, reports, output: output.replace(/.*timeout.*\n/, "") }, []), undefined);
});

test("what fails in the modules that use the change is told, even in no report of Maven", async () => {
  const build = (output) => buildDependents("box", ["web"], async (program, args) => ({ code: 0, stderr: "",
    stdout: Buffer.from(args[5].includes("mvn") ? output : '<testcase name="t" classname="a.T"/>') }));
  const fine = await build("");
  assert.deepEqual([fine.count, fine.red, fine.fails], [1, [], undefined]);
  const red = await build(RED_SCRIPT);
  assert.deepEqual([red.red, red.fails], [["web src/a.test.ts > A > old > one: a JavaScript test"], undefined]);
  assert.equal(judgeDependents(red, red).problem, undefined);
  assert.match(judgeDependents(red, fine).problem, /pass without your change, and fail with it:\nweb src/);
  assert.match((await build(RED_SCRIPT.replace(" FAIL ", " Error "))).fails, /There are test failures/);
  assert.deepEqual((await build("[ERROR] Failed to execute goal org.a:b:1:compile (c) on project one: Compilation\n"
    + "[ERROR] Failed to execute goal on project two: Could not resolve dependencies")).broken, ["one", "two"]);
  assert.match((await build("[INFO] --- surefire:3.7.0:test (a) @ web ---\n[ERROR] There was a timeout in the fork"))
    .fails, /timeout in the fork/);
});

test("a change is only blamed for what passes without it", () => {
  const judge = (after, before) => judgeDependents({ red: [], ...after }, { red: [], ...before });
  assert.match(judge({ red: ["a.T#t: t m", "a.T#old: t m"] }, { red: ["a.T#old: t other"] }).problem,
    /fail with it:\na\.T#t: t m$/);
  assert.match(judge({ red: ["a.T#old: t m"] }, { red: ["a.T#old: t other"] }).check,
    /without the change too: a\.T#old/);
  assert.match(judge({ fails: "[ERROR] No symbol" }, {}).problem, /no longer build:\n\[ERROR\] No symbol/);
  assert.match(judge({ fails: "[ERROR] a" }, { fails: "[ERROR] a" }).check, /without the change either/);
  const broken = (...names) => ({ fails: "[ERROR] a", broken: names });
  assert.match(judge(broken("old", "new"), broken("old")).problem, /no longer build \(new\):/);
  assert.equal(judge(broken("old"), broken("old", "other")).problem, undefined);
});

test("a pipe fails when either side does", async () => {
  await pipe(["head", "-c", "5000000", "/dev/zero"], ["bash", "-c", "[ $(wc -c) -eq 5000000 ]"]);
  await assert.rejects(pipe(["bash", "-c", "echo broken >&2; exit 3"], ["cat"]), /bash failed \(3\): broken/);
  await assert.rejects(pipe(["echo", "x"], ["bash", "-c", "cat; exit 4"]), /bash failed \(4\)/);
});

test("after a review, the test of the bug can change but not go, and no review comment is left", () => {
  const answer = { ...ANSWER, changedTests: [] };
  const check = (changes, reviewed) => problemWithFix({ changes, proof: [proof], answer, reviewed });
  const proof = { ...PROOF, added: ["  a();"] };
  const changed = { ...proof, id: "other", added: ["  b();"] };
  assert.match(check([changed, PAGE], false), /Reproduce test changed/);
  assert.equal(check([changed, PAGE], true), undefined);
  assert.match(check([PAGE], true), /Reproduce test is gone/);
  assert.match(check([proof, { ...PAGE, added: ["## REVIEW: why?"] }], true), /REVIEW: comment is still in/);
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
  // The first tests of a module made with Node.js, whose package must be in the workspace.
  const workspace = ["pnpm-workspace.yaml", "pnpm-lock.yaml"].map((path) => change(path));
  const first = [change("ui/src/test/node/package.json", { status: "A" }), ...workspace];
  assert.equal(testFiles(first).length, 3);
  assert.equal(testFiles([...first, change("ui/src/main/node/package.json")]).length, 1);
  assert.equal(testFiles(workspace).length, 0);
  // A new version of a library, which can be the fix.
  assert.equal(testFiles([first[0], change("pnpm-workspace.yaml", { removed: ["  jquery: 4.0.0"] })]).length, 1);
});

test("the new tests of XWiki Rendering that nothing checks are named", () => {
  const text = change("syntax/src/test/resources/xhtml10/a.test", { status: "A" });
  assert.deepEqual(renderingTests([text, change("a/src/test/resources/b.test"), PAGE], []), [text.path]);
  assert.deepEqual(renderingTests([text], [text]), []);
});

test("a test whose signature changed is not a new one", () => {
  const lines = { removed: ["    void one(String a) throws Exception"],
    added: ["    void one(String a, String b) throws Exception", "    void two()"] };
  assert.deepEqual(addedTests([change("ui/src/test/java/a/B.java", lines)], []), [{ class: "a.B", method: "two" }]);
  lines.added.push("    void one(int a)");
  assert.deepEqual(addedTests([change("ui/src/test/java/a/B.java", lines)], []).map(({ method }) => method),
    ["one", "two"]);
});

test("the browser tests added or corrected beside that of the bug are found", () => {
  const module = "blog-test/blog-test-docker";
  const own = { module, class: "org.xwiki.blog.AllIT$NestedBlogCategoriesIT", method: "height" };
  const it = change(IT, { added: ["    void height(TestUtils setup)", "    void width(TestUtils setup)"] });
  assert.deepEqual(browserTestsBeside([PAGE, it], [own]),
    { added: [{ class: own.class, method: "width" }], corrected: [{ class: own.class }] });
  const unit = change("ui/src/test/java/a/B.java", { added: it.added });
  const page = change("x-test/x-test-pageobjects/src/main/java/a/Page.java", { added: it.added });
  assert.deepEqual(newFunctionalTests([PROOF, it, unit, page]),
    [{ path: IT, method: "height" }, { path: IT, method: "width" }]);
  // Another class does not run without the fix.
  const other = { ...it, path: IT.replace("BlogCategoriesIT", "OtherIT") };
  assert.equal(problemWithNewBrowserTests([PAGE, it, { ...other, added: ["    // Fixed"] }], [own]), undefined);
  assert.match(problemWithNewBrowserTests([it, other], [own]), /OtherIT\.java, where .* without the fix/);
  assert.equal(problemWithNewBrowserTests([other], [{ module: "ui", class: "a.B", method: "c" }]), undefined);
  assert.deepEqual(browserTestsBeside([{ ...it, status: "A" }], [own]).corrected, []);
  assert.deepEqual(browserTestsBeside([it], [{ module: "ui", class: "a.B", method: "c" }]),
    { added: [], corrected: [] });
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
  assert.match((await check({ one: "red", two: "green" }, guards)).check,
    /Of the 2 .* fail without it \(1\), .* pass \(1\)\.$/);
  assert.match((await check({ two: "green" }, guards)).check, /so they pass without the fix too \(1\)/);
  assert.match((await check({}, [], 1)).check, /does not build with them/);
  // Maven stops at a module that needs the fix, after the tests of another ran.
  tests.push({ class: "ui.CTest", method: "three" }, { class: "ui.CTest", method: "setUp" },
    { class: "ui.AbstractDTest", method: "four" }, { class: "ui.CTestUtils", method: "five" });
  const cut = " These have no result without the fix, as the build or their file failed there, so nothing shows that "
    + "they test it: ui.CTest.";
  for (const [states, why] of [[{ one: "red" }], [{ one: "red", two: "green" }, guards], [{ two: "green" }, guards]]) {
    assert.ok((await check(states, why, 1)).check.endsWith(`).${cut}`));
    assert.doesNotMatch((await check(states, why)).check, /no result/);
  }
});

test("a functional test that does not exist is refused, with the names of those that do", async () => {
  const module = "a-test/a-test-docker";
  const sources = `${module}/src/test/it/org`;
  const inCode = (lines) => async () => ({ code: lines.length > 0 ? 0 : 1, stderr: "",
    stdout: Buffer.from(lines.map((line) => `c1:${sources}/${line}\n`).join("")) });
  const code = inCode(["AllIT.java:class AllIT", "AllIT.java:    class NestedOneIT extends OneIT",
    "OneIT.java:class OneIT"]);
  const check = (select, { runner = code, changes = [] } = {}) =>
    problemWithNames({ checkout: ".", base: "c1", functionalTests: [{ module, select }], changes }, runner);
  assert.equal(await check("AllIT$NestedOneIT#a+b"), undefined);
  // Maven selects nothing with the name of the class that the nested one extends.
  assert.equal(await check("AllIT$OneIT"),
    `There is no test AllIT$OneIT in ${module}. It has: AllIT$NestedOneIT.`);
  assert.match(await check("TwoIT", { runner: inCode(["OneIT.java:public class OneIT"]) }), /It has: OneIT\./);
  assert.match(await check("OneIT", { runner: inCode([]) }), /It has no functional test/);
  const changes = [change(`${sources}/AllIT.java`, { added: ["    class NestedTwoIT extends TwoIT"] })];
  assert.equal(await check("AllIT$NestedTwoIT", { changes }), undefined);
  await assert.rejects(check("OneIT", { runner: async () => ({ code: 128, stdout: "", stderr: "no c1" }) }), /no c1/);
});

test("only unit tests can change without running the functional tests again", () => {
  const of = (...changes) => functionalContent(changes);
  assert.equal(of(PAGE, change(IT)), of(PAGE, change(IT), PROOF));
  assert.notEqual(of(PAGE), of(PAGE, change(IT)));
  assert.notEqual(of(PAGE), of({ ...PAGE, id: "another content" }));
});

test("tests and their page objects are not part of what is released", () => {
  const of = (...changes) => releasedContent(changes);
  assert.equal(of(PAGE), of(PAGE, PROOF, change("a-test/a-test-pageobjects/src/main/java/A.java")));
  assert.notEqual(of(PAGE), of({ ...PAGE, id: "another content" }));
  assert.notEqual(of(PAGE), of(PAGE, change("ui/pom.xml")));
});

test("two builds stopped by a quality check are the same only when all that it says is", async () => {
  const says = async (rule, code = 1) => (await checkWithout("box", ["it"], { alone: true }, async (program, args) => ({
    code: args[5].includes("mvn") ? code : 0, stderr: "",
    stdout: Buffer.from(args[5].includes("mvn") ? `[INFO] --- jar:3 @ it ---\n[INFO] --- enforcer:3 @ it ---
[INFO] Total time: ${Math.random()} s
[ERROR] Failed to execute goal org.apache.maven.plugins:maven-enforcer-plugin:3:enforce (x) on project it:
[ERROR] Rule 0: failed with message:\n${"[ERROR] a\n".repeat(50)}${rule}\n` : ""),
  }))).without;
  const [one, again, other] = [await says("Found Banned Dependency: a"), await says("Found Banned Dependency: a"),
    await says("Found Banned Dependency: b")];
  assert.equal(one.check, "enforcer");
  assert.deepEqual(one, again);
  assert.notEqual(one.text, other.text);
  assert.equal(await says("", 0) || undefined, undefined);
});

test("the file of a test is found from its class, nested or not, and in a repository with a single module", () => {
  const file = "a/src/test/java/x/Other.java";
  for (const [module, name] of [["a", "x.Other"], ["a", "x.Other$When"], [".", "x.Other"]]) {
    assert.ok(isFileOf(file, { module, class: name }), name);
  }
  assert.ok(isFileOf("p-test-docker/src/test/it/x/PanelIT.java",
    { module: "p-test-docker", class: "x.AllIT$NestedPanelIT" }));
  assert.ok(isFileOf("a/b.test.js", { module: "a", class: "a/b.test.js" }));
  assert.equal(isFileOf("a/src/test/java/x/Useless.java", { module: "a", class: "x.Other" }), false);
});
