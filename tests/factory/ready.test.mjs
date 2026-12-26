import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkReady, describeReady, testsOf, trackerOf } from "../../factory/lib/ready.mjs";
import { chooseJava } from "../../factory/lib/template.mjs";

const JIRA_ID = "<properties><xwiki.issueManagement.jira.id>FAQ</xwiki.issueManagement.jira.id></properties>";
const FUNCTIONAL = "faq-test/faq-test-docker/src/test/it/org/xwiki/contrib/faq/test/ui";
const JAVA = new URL("../../factory/template/java.sh", import.meta.url).pathname;
const LIMITS = { types: ["Bug"] };
const world = (more) => ({ pom: async () => JIRA_ID, branch: async () => "main",
  paths: async () => ["pom.xml", "faq-api/src/test/java/org/xwiki/contrib/faq/FAQTest.java",
    `${FUNCTIONAL}/AllIT.java`, `${FUNCTIONAL}/FAQIT.java`],
  readProject: async () => ({}), openIssues: async () => ["FAQ-1", "FAQ-2"],
  buildSummaries: async () => [{ building: true }, { building: false, result: "SUCCESS" }], ...more });
const check = (more) => checkReady("xwiki-contrib/application-faq", LIMITS, world(more));

test("the project of the issues is read in the pom.xml, as each extension writes it", () => {
  assert.deepEqual(trackerOf(JIRA_ID), { key: "FAQ" });
  const one = (value) => `<xwiki.issueManagement.url>${value}</xwiki.issueManagement.url>`;
  const url = (value) => `<!-- ${one("https://jira.xwiki.org/browse/OLD")} -->\n${one(value)}`;
  assert.deepEqual(trackerOf(url("https://jira.xwiki.org/browse/XFIGURE")), { key: "XFIGURE" });
  assert.deepEqual(trackerOf(url("https://op.xwiki.org/projects/doc")), { url: "https://op.xwiki.org/projects/doc" });
  assert.deepEqual(trackerOf("<issueManagement><system>jira</system>\n<url>https://jira.xwiki.org/browse/XRENDERING"
    + "</url></issueManagement>"), { key: "XRENDERING" });
  assert.deepEqual(trackerOf("<project/>"), { url: undefined });
});

test("the functional tests are told from the unit ones, each with its module", () => {
  assert.deepEqual(testsOf(["src/test/java/a/ATest.java", "b/src/test/java/a/Mock.java", "src/test/it/a/BIT.java"]),
    { unit: 1, functional: [{ module: ".", name: "BIT" }] });
});

test("a repository that has all it needs comes with what to add", async () => {
  const ready = await check();
  assert.deepEqual(ready.add, { repositories: { FAQ: "xwiki-contrib/application-faq" }, templateTests: { FAQ: {
    module: "faq-test/faq-test-docker", select: "AllIT$NestedFAQIT" } } });
  assert.match(describeReady(ready).join("\n"), /2 open bugs that nobody has, 1 unit test and 2 functional tests/);
});

test("without its issues in JIRA it cannot be added, and the rest only lowers what to expect", async () => {
  const elsewhere = await check({ pom: async () => "<project/>" });
  assert.equal(elsewhere.add, undefined);
  assert.match(describeReady(elsewhere).join("\n"), /✕ Issues in JIRA: its pom.xml gives no tracker[^]*cannot take/);
  const poor = await check({ paths: async () => ["pom.xml"], openIssues: async () => [],
    buildSummaries: async () => [{ building: false, result: "FAILURE" }] });
  assert.deepEqual(poor.add, { repositories: { FAQ: "xwiki-contrib/application-faq" } });
  assert.deepEqual(poor.needs.filter(({ ok }) => !ok).map(({ name }) => name),
    ["Bugs that nobody has", "Green on CI", "Unit tests", "Functional tests"]);
  const core = await check({ pom: async () =>
    `<parent><version>19.0.0-SNAPSHOT</version></parent>${JIRA_ID}` });
  assert.equal(core.add, undefined);
  assert.match(describeReady(core).join("\n"), /19\.0\.0-SNAPSHOT is only on nexus-snapshots/);
  const missing = async () => {
    throw new Error("JIRA answered 404");
  };
  assert.match(describeReady(await check({ readProject: missing })).join("\n"), /JIRA has no project FAQ/);
  await assert.rejects(checkReady("someone/else", LIMITS, world()), /not a repository of xwiki or xwiki-contrib/);
});

test("a project whose Java the sandbox does not have stops there, and says why", async () => {
  const answers = (code, stderr) => async () => ({ code, stdout: Buffer.from(""), stderr });
  await chooseJava("factory-x", answers(0, ""));
  await assert.rejects(chooseJava("factory-x", answers(1, "The sandbox has no Java 8, which builds this project\n")),
    /^Error: The sandbox has no Java 8, which builds this project$/);
});

test("a JIRA that does not answer says nothing of the repository", async () => {
  const down = async () => {
    throw new Error("JIRA answered 503");
  };
  await assert.rejects(check({ readProject: down }), /503/);
  const { found, add } = await check({ openIssues: down });
  assert.doesNotMatch(found, /open bug/);
  assert.ok(add);
});

test("the Java of a project is the one its pom.xml asks for, or that of its XWiki before 16.0", () => {
  const home = mkdtempSync(join(tmpdir(), "java-"));
  const choose = (asked) => {
    const answer = (name) => `*${name}) echo "${asked[name] ?? "null object or invalid expression"}" ;;`;
    writeFileSync(join(home, "env.sh"), `mvn() { case "$*" in ${answer("xwiki.java.version")} ${
      answer("commons.version")} esac; }\n`);
    const { status, stderr } = spawnSync("bash", [JAVA, home], { env: { ...process.env, HOME: home } });
    return status === 0 ? readFileSync(join(home, "java-version"), "utf8").trim() : stderr.toString().trim();
  };
  try {
    writeFileSync(join(home, "pom.xml"), "<project/>");
    for (const java of ["11", "17"]) mkdirSync(join(home, "tools", `java-${java}`), { recursive: true });
    assert.equal(choose({ "xwiki.java.version": "17", "commons.version": "17.10.0" }), "17");
    assert.equal(choose({ "commons.version": "15.10" }), "11");
    assert.match(choose({ "commons.version": "13.10" }), /for XWiki 13\.10, is not known/);
    assert.match(choose({ "xwiki.java.version": "21" }), /has no Java 21/);
  } finally {
    rmSync(home, { recursive: true });
  }
});
