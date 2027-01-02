import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { readReports } from "../../factory/lib/maven.mjs";
import { checkRed, judgeRed, problemWithFiles, shorten } from "../../factory/lib/reproduce.mjs";
import { imagesFor } from "../../factory/lib/sandbox.mjs";
import { checkDigest, failuresOf, leftOut, templateName, toolsFor } from "../../factory/lib/template.mjs";

const CLASS = "org.xwiki.contrib.blog.ManageCategoriesPageTest";
const TEST = { module: "application-blog-ui", class: CLASS, method: "delete" };
const testcase = (method, body = "", name = TEST.class) => body
  ? `<testcase name="${method}" classname="${name}" time="0.1">\n${body}\n</testcase>`
  : `<testcase name="${method}" classname="${name}" time="0.1"/>`;
const report = (...cases) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="x">${cases.join("\n")}</testsuite>`;
const FAILURE = '<failure message="expected: &lt;Blog.Categories.WebHome&gt; '
  + 'but was: &lt;{Blog.Categories.WebHome}&gt;" '
  + 'type="org.opentest4j.AssertionFailedError"><![CDATA[org.opentest4j.AssertionFailedError: x\n\tat a.B]]></failure>';
const ERROR = '<error message="Cannot invoke &quot;x&quot;" type="java.lang.NullPointerException">'
  + "<![CDATA[x]]></error>";
const judge = (xml, { code = 0, output = "" } = {}) => judgeRed([TEST], { code, output, reports: readReports(xml) });

test("a named test that fails on an assertion, and nothing else, is a reproduction", () => {
  assert.deepEqual(judge(report(testcase("delete", FAILURE), testcase("other"))), { failures: [{
    test: "org.xwiki.contrib.blog.ManageCategoriesPageTest#delete",
    message: "expected: <Blog.Categories.WebHome> but was: <{Blog.Categories.WebHome}>",
  }] });
});

test("a test that proves nothing is refused, with the reason", () => {
  for (const [label, xml, build, reason] of [
    ["passes", report(testcase("delete")), {}, /does not fail on today's code: it passed/],
    ["skipped", report(testcase("delete", "<skipped/>")), {}, /it skipped/],
    ["error", report(testcase("delete", ERROR)), {}, /stops on an error.*NullPointerException: Cannot invoke "x"/],
    ["not compiled", "", { code: 1, output: "[INFO] x\n[ERROR] cannot find symbol" },
      /did not run\.\n\[ERROR\] cannot find/],
    ["another class", report(testcase("delete", FAILURE, "a.Other")), {}, /did not run/],
    ["a longer name", report(testcase("deleteAll", FAILURE)), {}, /did not run/],
    ["another failure", report(testcase("delete", FAILURE), testcase("other", ERROR)), {},
      /Other tests fail too: .*#other/],
    ["Checkstyle", report(testcase("delete", FAILURE)), { code: 1, output: "[ERROR] checkstyle" },
      /another error.*\n.*checkstyle/],
  ]) {
    assert.match(judge(xml, build).problem ?? "accepted", reason, label);
  }
});

test("tests judged elsewhere may fail too, one by one or as a class", () => {
  const reports = readReports(report(testcase("delete", FAILURE), testcase("older", FAILURE)));
  const problem = (others) => judgeRed([TEST], { code: 0, output: "", reports }, others).problem;
  assert.match(problem([]), /#older/);
  assert.match(problem([{ class: "a.Other" }]), /#older/);
  assert.equal(problem([{ class: CLASS, method: "older" }]), undefined);
  assert.equal(problem([{ class: CLASS }]), undefined);
});

test("a test of a nested class is judged elsewhere as those of its file", () => {
  const nested = testcase("added", FAILURE).replace(/classname="([^"]+)"/, 'classname="$1$Inner"');
  const text = report(testcase("delete", FAILURE), nested);
  const beside = { ...TEST, method: "added" };
  assert.match(judge(text).problem, /^Other tests fail too/);
  const reds = (others) => judgeRed([TEST], { code: 0, reports: readReports(text), output: "" }, others).problem;
  assert.deepEqual([reds([beside]), reds([{ ...beside, method: undefined }])], [undefined, undefined]);
  assert.match(reds([{ ...beside, method: "other" }]), /^Other tests fail too/);
});

test("a parameterized test counts when one of its parameter sets fails", () => {
  const cases = [testcase("delete(String)[1]"), testcase("delete(String)[2]", FAILURE), testcase("delete{String}[3]")];
  assert.equal(judge(report(...cases)).failures.length, 1);
});

test("a data file proves the bug through the class that runs all of them", () => {
  const long = (text) => `<failure message="Wrong ==&gt; expected: &lt;${"a\n".repeat(400)}${text}&gt; but was: &lt;${
    "a\n".repeat(400)}N1&gt;" type="org.opentest4j.AssertionFailedError">x</failure>`;
  const cases = [testcase("delete()[1]"), testcase("delete()[2]", long("[1]")), testcase("delete()[3]")];
  const { failures: [{ message }] } = judge(report(...cases));
  assert.match(message, /^Wrong ==> expected: <…[a\s]{40}\[1\]> but was: <…[a\s]{40}N1>$/);
});

test("what a test prints is not read as a result", () => {
  const printed = `<system-out><![CDATA[${testcase("delete", FAILURE)}]]></system-out>`;
  assert.match(judge(report(testcase("delete", printed))).problem, /it passed/);
  assert.match(judge(report(testcase("other", printed))).problem, /did not run/);
});

test("a long comparison keeps only what differs, and a short one is whole", () => {
  assert.equal(shorten("expected: <a> but was: <b>"), "expected: <a> but was: <b>");
  assert.equal(shorten("x".repeat(600)), "x".repeat(600));
  const same = "s".repeat(600);
  assert.equal(shorten(`expected: <${same}${same}> but was: <${same}>`).length < 1000, true);
  assert.match(shorten(`expected: <${same}> but was: <>`), /^expected: <s{400}…> but was: <>$/);
});

test("only tests and pom files can change, and nothing is deleted", () => {
  const answer = { tests: [TEST] };
  const file = (path, status = "M") => ({ path, status, added: [], removed: [] });
  const java = file("application-blog-ui/src/test/java/A.java", "A");
  assert.equal(problemWithFiles(answer, [java, file("application-blog-ui/pom.xml"), file("pom.xml")]), undefined);
  assert.match(problemWithFiles(answer, [java, file("ui/src/main/resources/Blog/C.xml")]), /not ui\/src\/main/);
  assert.match(problemWithFiles(answer, [java, file("ui/src/test/java/B.java", "D")]), /Delete no file/);
  assert.match(problemWithFiles(answer, []), /changed no file/);
  assert.match(problemWithFiles({ tests: [] }, [java]), /named no test/);
  const page = file("x-test/x-test-pageobjects/src/main/java/a/Page.java");
  assert.equal(problemWithFiles(answer, [java, page]), undefined);
  // The checks of the fix do not read these files again.
  assert.match(problemWithFiles(answer, [{ ...java, added: ["  @Disabled"] }]), /turns a test off/);
  assert.match(problemWithFiles(answer, [java, { ...file("ui/pom.xml"),
    removed: ["<xwiki.jacoco.instructionRatio>0.80</x>"] }]), /lowers the coverage/);
});

test("what the session names cannot become a Maven option or another folder", () => {
  for (const change of [{ module: "-Dx=y" }, { module: "../other" }, { module: "a,b" }, { class: "A -Dx" },
    { method: "a+b" }, { method: "" }]) {
    assert.match(problemWithFiles({ tests: [{ ...TEST, ...change }] }, []), /^Not a/, JSON.stringify(change));
  }
});

test("the new test runs twice: with the others, then alone", async () => {
  const play = async (...reports) => {
    const builds = [];
    const runner = async (program, args) => {
      const maven = args[5].includes("mvn");
      if (maven) builds.push(args.slice(11));
      return { code: 0, stdout: Buffer.from(maven ? "log" : reports.shift()), stderr: "" };
    };
    return { builds, verdict: await checkRed("box", [TEST], {}, runner) };
  };
  const red = report(testcase("delete", FAILURE));
  const { builds, verdict } = await play(red, red);
  assert.equal(verdict.failures.length, 1);
  const common = ["-pl", "application-blog-ui", "-am"];
  assert.deepEqual(builds,
    [common, [...common, `-Dtest=${TEST.class}#delete`, "-Dsurefire.failIfNoSpecifiedTests=false"]]);
  assert.match((await play(red, report(testcase("delete")))).verdict.problem, /second run, alone: .*it passed/);
  assert.equal((await play(report(testcase("delete")))).builds.length, 1);
});

test("a unit test meets a deliberate mistake that is in another module", async () => {
  const builds = [];
  const runner = async (program, args) => {
    if (args[5].includes("mvn")) builds.push(args.slice(7).join(" "));
    const text = args[5].includes("mvn") ? "" : report(testcase("delete", FAILURE));
    return { code: 0, stdout: Buffer.from(text), stderr: "" };
  };
  const { failures } = await checkRed("box", [TEST], { alone: true, mistake: { changed: ["code"] } }, runner);
  assert.equal(failures.length, 1);
  assert.ok(builds.length === 2 && builds.every((one) => / -pl code,application-blog-ui( |$)/.test(one)));
});

test("the class of a test with a browser runs whole, twice, once its page objects are built", async () => {
  const name = "a.AllIT$NestedPostIT";
  const own = { module: "x-test/x-test-docker", class: name, method: "height" };
  const one = (method, body) => testcase(`${method}(TestUtils)`, body, name);
  const red = [one("height", FAILURE), one("older")];
  const play = async ({ runs, output = "log", tests = [own], ...options }) => {
    const builds = [];
    const runner = async (program, args) => {
      const isBuild = args[5].includes("mvn clean install");
      if (isBuild) builds.push(args.slice(9).join(" "));
      const isReport = !isBuild && args[5].includes("-reports/TEST-");
      const cases = isReport ? runs.shift() : [];
      return { code: isBuild && builds.at(-1).includes("it.test") ? 1 : 0, stderr: "",
        stdout: Buffer.from(isBuild ? output : isReport ? report(...cases) : "") };
    };
    return { builds, ...await checkRed("box", tests, { alone: true, testModules: ["objects"], ...options }, runner) };
  };
  const good = await play({ runs: [[], red, red] });
  assert.deepEqual(good.failures.map(({ test }) => test), [`${name}#height`]);
  assert.match(good.builds[0], /-pl objects .*-DskipTests$/);
  assert.equal(good.builds.length, 3);
  assert.ok(good.builds.slice(1).every((args) => args.includes("-Dit.test=AllIT$NestedPostIT ")));
  // Another test of the class can fail once by chance, not twice, unless the fix corrects its class.
  const both = [red[0], one("older", FAILURE)];
  assert.equal((await play({ runs: [[], both, red] })).failures.length, 1);
  const older = await play({ runs: [[], both, both] });
  assert.match(older.problem, /too, twice: .*#older/);
  // A run without the new test tells whether it is the cause.
  assert.deepEqual([older.failures.length, older.older],
    [1, [{ module: own.module, select: "AllIT$NestedPostIT", tests: [`${name}#older(TestUtils)`] }]]);
  const known = await play({ runs: [[], both, both], knownRed: older.older[0].tests });
  assert.deepEqual([known.failures.length, known.problem, known.older], [1, undefined, undefined]);
  assert.equal((await play({ runs: [[], both, both], beside: { added: [], corrected: [{ class: name }] } })).failures
    .length, 1);
  assert.match((await play({ runs: [[], red, [one("height")]] })).problem, /On a second run: .*it passed/);
  assert.match((await play({ runs: [[], [one("height", ERROR)]] })).problem, /stops on an error/);
  // What is broken on purpose is built first, and the page can then lack what the test waits for.
  const broken = await play({ runs: [[], [], [one("height", ERROR)], [one("height", ERROR)]],
    mistake: { modules: ["code", "legacy"], packages: [] } });
  assert.deepEqual([broken.problem, broken.failures.length], [undefined, 1]);
  assert.match(broken.builds[0], /-pl code,legacy .*-DskipTests/);
  assert.match((await play({ runs: [[], [], [one("height")]], mistake: { modules: ["code"], packages: [] } })).problem,
    /does not fail/);
  // XWiki did not start: that says nothing of the bug.
  const setup = [testcase("initializationError", ERROR, "a.AllIT")];
  assert.match((await play({ runs: [[], setup], output: 'failed to resolve reference "docker.io/x:1"' })).stop,
    /could not run here: it needs the Docker image x:1/);
  assert.match((await play({ runs: [[], setup] })).problem, /did not run/);
  // A test that the fix adds must fail too.
  const beside = { added: [{ class: name, method: "older" }], corrected: [] };
  assert.match((await play({ runs: [[], red, red], beside })).problem, /pass without the fix.*#older/);
  assert.equal((await play({ runs: [[], red, red], beside,
    guards: [{ test: "PostIT#older", why: "It keeps the order." }] })).failures.length, 1);
  // A unit test of the same bug runs as usual, before.
  const mixed = await play({ runs: [[testcase("delete", FAILURE)], [testcase("delete", FAILURE)], [], red, red],
    tests: [TEST, own] });
  assert.ok(mixed.failures.length === 2 && mixed.builds[0].includes("application-blog-ui"));
});

test("the template's name follows what it is made from, and a wrong download is refused", async () => {
  assert.match(await templateName(), /^xwiki-factory:[\da-f]{12}$/);
  assert.match(await templateName("xwiki-contrib/jira"), /^xwiki-factory:jira-[\da-f]{12}$/);
  assert.notEqual(await templateName("xwiki-contrib/jira"), await templateName("xwiki/jira"));
  assert.throws(() => checkDigest("java", Buffer.from("x"), "00"), /java has the SHA-256 2d711642b726/);
});

test("each kind of processor has its tools and its images, and one without tools is refused", async () => {
  const [arm, intel] = [await toolsFor("arm64"), await toolsFor("x64")];
  assert.deepEqual(Object.keys(intel), Object.keys(arm));
  for (const [name, { url }] of Object.entries(intel)) {
    // The same version of each: only the processor differs.
    assert.equal(url, arm[name].url.replace(/aarch64|arm64/, "x64"));
  }
  await assert.rejects(toolsFor("ia32"), /no Java and no Node for the processor of this machine \(ia32\)/);
  const { images } = JSON.parse(await readFile(new URL("../../factory/config.json", import.meta.url)));
  // Older versions of XWiki ask for the other one on ARM.
  const browsers = (arch) => imagesFor(images, arch).filter((image) => image.includes("/standalone-"));
  assert.deepEqual(browsers("x64"), ["selenium/standalone-firefox:latest"]);
  assert.deepEqual(browsers("arm64"), ["selenium/standalone-firefox:latest", "seleniarm/standalone-firefox:latest"]);
  assert.notEqual(await templateName("x/blog", "x64"), await templateName("x/blog", "arm64"));
});

test("a test that fails without any change is left out, with all its parameters", () => {
  const one = (method, state) => ({ class: "a.b.HTTPTest", method, state });
  const red = failuresOf([one("proxy", "failed"), one("get", "passed"), one("all(String)[1]", "error"),
    one("all(String)[2]", "error"), one("old", "skipped")]);
  assert.deepEqual(red, ["a.b.HTTPTest#proxy", "a.b.HTTPTest#all"]);
  // Surefire no longer leaves out the nested classes by itself once it has a list.
  assert.equal(leftOut(red), "**/*$*\na/b/HTTPTest.java#proxy\na/b/HTTPTest.java#all\n");
});

test("another new test may fail too, but no other one", () => {
  const report = (name) => ({ class: TEST.class, method: name, state: "failed", type: "x", message: "y" });
  const result = { code: 0, output: "", reports: [report(TEST.method), report("added")] };
  assert.match(judgeRed([TEST], result).problem, /Other tests fail too/);
  assert.equal(judgeRed([TEST], result, [{ class: TEST.class, method: "added" }]).failures.length, 1);
});
