import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { readReports } from "../../factory/lib/maven.mjs";
import { checkRed, judgeRed, problemWithFiles } from "../../factory/lib/reproduce.mjs";
import { imagesFor } from "../../factory/lib/sandbox.mjs";
import { checkDigest, templateName, toolsFor } from "../../factory/lib/template.mjs";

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

test("a parameterized test counts when one of its parameter sets fails", () => {
  const cases = [testcase("delete(String)[1]"), testcase("delete(String)[2]", FAILURE), testcase("delete{String}[3]")];
  assert.equal(judge(report(...cases)).failures.length, 1);
});

test("what a test prints is not read as a result", () => {
  const printed = `<system-out><![CDATA[${testcase("delete", FAILURE)}]]></system-out>`;
  assert.match(judge(report(testcase("delete", printed))).problem, /it passed/);
  assert.match(judge(report(testcase("other", printed))).problem, /did not run/);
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
      if (maven) builds.push(args.slice(10));
      return { code: 0, stdout: Buffer.from(maven ? "log" : reports.shift()), stderr: "" };
    };
    return { builds, verdict: await checkRed("box", [TEST], [], runner) };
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

test("the template's name follows what it is made from, and a wrong download is refused", async () => {
  const blog = { repositories: { BLOG: "xwiki-contrib/application-blog" } };
  assert.match(await templateName(blog), /^xwiki-factory:[\da-f]{12}$/);
  assert.equal(await templateName(blog), await templateName({ ...blog, run: {} }));
  assert.notEqual(await templateName(blog), await templateName({ repositories: { JIRA: "xwiki-contrib/jira" } }));
  assert.throws(() => checkDigest("java", Buffer.from("x"), "00"), /java has the SHA-256 2d711642b726/);
});

test("each kind of processor has its tools and its images, and one without tools is refused", async () => {
  const [arm, intel] = [await toolsFor("arm64"), await toolsFor("x64")];
  assert.deepEqual(Object.keys(intel), Object.keys(arm));
  assert.deepEqual(intel.maven, arm.maven);
  for (const tool of ["java", "node"]) assert.match(intel[tool].url, /[-_]x64[_.]/);
  await assert.rejects(toolsFor("ia32"), /no Java and no Node for the processor of this machine \(ia32\)/);
  const { images } = JSON.parse(await readFile(new URL("../../factory/config.json", import.meta.url)));
  assert.equal(imagesFor(images, "x64")[0], "selenium/standalone-firefox:latest");
  assert.equal(imagesFor(images, "arm64")[0], "seleniarm/standalone-firefox:latest");
  assert.notEqual(await templateName({ repositories: {} }, "x64"), await templateName({ repositories: {} }, "arm64"));
});

test("another new test may fail too, but no other one", () => {
  const report = (name) => ({ class: TEST.class, method: name, state: "failed", type: "x", message: "y" });
  const result = { code: 0, output: "", reports: [report(TEST.method), report("added")] };
  assert.match(judgeRed([TEST], result).problem, /Other tests fail too/);
  assert.equal(judgeRed([TEST], result, [{ class: TEST.class, method: "added" }]).failures.length, 1);
});
