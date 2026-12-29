import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  findRepository, findTarget, listRepositories, projectIn, searchRepositories,
} from "../../factory/lib/projects.mjs";
import { checkReady, describeReady } from "../../factory/lib/ready.mjs";
import { chooseJava, firstTest, testsOf } from "../../factory/lib/template.mjs";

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

test("many repositories that could be the one of a project are read a few at a time", async () => {
  const names = Array.from({ length: 23 }, (_, i) => `xwiki-contrib/r${i}`);
  let [now, most] = [0, 0];
  const runner = async (command, args) => {
    now += 1;
    most = Math.max(most, now);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    now -= 1;
    const [path] = args.filter((one) => /^(repos|search)\//.test(one));
    const answer = path.startsWith("search")
      ? { items: names.map((name) => ({ path: "pom.xml", repository: { full_name: name, private: false } })) }
      : path.endsWith("pom.xml")
        ? { content: Buffer.from(path.includes("/r21/") ? JIRA_ID : "<a/>").toString("base64") } : { archived: false };
    return { code: 0, stdout: JSON.stringify(answer), stderr: "" };
  };
  assert.deepEqual(await searchRepositories("FAQ", runner), ["xwiki-contrib/r21"]);
  assert.ok(most <= 5, `${most} at once`);
});

test("the project of the issues is read in the pom.xml, as each extension writes it", async () => {
  assert.deepEqual(await projectIn(JIRA_ID), { key: "FAQ" });
  const one = (value) => `<xwiki.issueManagement.url>${value}</xwiki.issueManagement.url>`;
  const url = (value) => `<!-- ${one("https://jira.xwiki.org/browse/OLD")} -->\n${one(value)}`;
  assert.deepEqual(await projectIn(url("https://jira.xwiki.org/browse/XFIGURE")), { key: "XFIGURE" });
  assert.deepEqual(await projectIn(url("https://github.com/x/y/issues")), { url: "https://github.com/x/y/issues" });
  assert.deepEqual(await projectIn("<issueManagement><system>jira</system>\n"
    + "<url>https://jira.xwiki.org/browse/XRENDERING</url></issueManagement>"), { key: "XRENDERING" });
  assert.deepEqual(await projectIn("<project/>"), { url: undefined });
});

test("the functional tests are told from the unit ones, each with its module", () => {
  assert.deepEqual(testsOf(["src/test/java/a/ATest.java", "b/src/test/java/a/Mock.java", "src/test/it/a/BIT.java",
    "src/test/it/a/AbstractIT.java"]),
    { unit: 1, functional: [{ module: ".", name: "BIT" }] });
  assert.deepEqual(firstTest([{ module: "a", name: "AIT" }]), { module: "a", select: "AIT" });
  const suite = [{ module: "a", name: "AIT" }, { module: "b", name: "AllIT" }, { module: "b", name: "BIT" }];
  assert.deepEqual(firstTest(suite), { module: "b", select: "AllIT$NestedBIT" });
  assert.equal(firstTest([]), undefined);
});

test("a repository that has all it needs can be used at once", async () => {
  const ready = await check();
  assert.ok(ready.ready);
  assert.match(describeReady(ready).join("\n"), /2 open bugs that nobody has, 1 unit test and 2 functional tests/);
});

test("without its issues in JIRA it cannot be used, and the rest only lowers what to expect", async () => {
  const elsewhere = await check({ pom: async () => "<project/>" });
  assert.equal(elsewhere.ready, false);
  assert.match(describeReady(elsewhere).join("\n"),
    /✕ Issues in JIRA or OpenProject: its pom.xml gives no tracker[^]*cannot take/);
  const poor = await check({ paths: async () => ["pom.xml"], openIssues: async () => [],
    buildSummaries: async () => [{ building: false, result: "FAILURE" }] });
  assert.ok(poor.ready);
  assert.deepEqual(poor.needs.filter(({ ok }) => !ok).map(({ name }) => name),
    ["Bugs that nobody has", "Green on CI", "Unit tests", "Functional tests"]);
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

test("the Java of a project is asked again when Maven could not say it, then the failure is told", async () => {
  const unknown = { code: 1, stdout: Buffer.from(""), stderr: "Picked up JAVA_TOOL_OPTIONS: -Dhttp.proxyPort=3128\n"
    + "Which Java builds this project, for XWiki 18.10.3-SNAPSHOT, is not known\n" };
  const asks = (...results) => async () => results.shift();
  await chooseJava("factory-x", asks(unknown, { code: 0, stdout: Buffer.from(""), stderr: "" }), { pause: 0 });
  await assert.rejects(chooseJava("factory-x", asks(unknown, unknown, unknown), { pause: 0 }),
    /^Error: Which Java builds this project, for XWiki 18\.10\.3-SNAPSHOT, is not known$/);
});

test("a JIRA that does not answer says nothing of the repository", async () => {
  const down = async () => {
    throw new Error("JIRA answered 503");
  };
  await assert.rejects(check({ readProject: down }), /503/);
  const { found, ready } = await check({ openIssues: down });
  assert.doesNotMatch(found, /open bug/);
  assert.ok(ready);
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

test("a repository is named by its name, its address or an issue, and its pom.xml tells its project", async () => {
  const root = mkdtempSync(join(tmpdir(), "factory-target-"));
  const repos = { "xwiki-contrib/figure": {}, "xwiki/tool": {}, "xwiki-contrib/gone": { archived: true },
    "xwiki/hidden": { private: true }, "someone/figure": {} };
  let lists = 0;
  const runner = async (_, args) => {
    const owner = /^orgs\/([^/]+)/.exec(args[1])?.[1];
    if (owner) lists += 1;
    const [, name, file] = /^repos\/([^/]+\/[^/]+)(\/contents)?/.exec(args[1]) ?? [];
    const one = (full) => ({ full_name: full, description: "About it", private: false, ...repos[full] });
    let answer = owner ? [Object.keys(repos).filter((full) => full.startsWith(`${owner}/`)).map(one)] : repos[name]
      && one(name);
    const pom = name === "xwiki-contrib/figure" && { content: Buffer.from(JIRA_ID).toString("base64") };
    if (file) answer = pom;
    return answer ? { code: 0, stdout: Buffer.from(JSON.stringify(answer)), stderr: "" }
      : { code: 1, stdout: Buffer.alloc(0), stderr: "gh: Not Found (HTTP 404)" };
  };
  const target = (text) => findTarget(text, { config: { repositories: { TOOL: "xwiki/tool" } }, root, runner,
    find: async (key) => `found/${key}`, list: () => listRepositories(root, { runner }) });
  try {
    const figure = await target("Figure");
    assert.equal(figure.repository, "xwiki-contrib/figure");
    assert.match(figure.key, /^[A-Z]+$/);
    assert.deepEqual(await target("https://github.com/xwiki-contrib/figure/tree/master/src"), figure);
    await assert.rejects(target("a: b"), /address on GitHub/);
    assert.deepEqual(await target("xwiki/tool"), { repository: "xwiki/tool", key: "TOOL" });
    assert.deepEqual(await target("someone/figure"), { repository: "someone/figure", key: "" });
    assert.deepEqual(await target("XFIGURE-3"), { repository: "found/XFIGURE-3", key: "XFIGURE" });
    await assert.rejects(target("gone"), /no public repository named "gone"/);
    await assert.rejects(target("xwiki/hidden"), /is private/);
    await assert.rejects(target("xwiki/none"), /has no repository xwiki\/none/);
    // Read once a day, for both owners.
    assert.equal(lists, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the repository of an issue is the one whose root pom.xml names its project, and is searched once", async () => {
  const root = mkdtempSync(join(tmpdir(), "factory-projects-"));
  const figure = "<xwiki.issueManagement.url>https://jira.xwiki.org/browse/XFIGURE</xwiki.issueManagement.url>";
  const poms = { "xwiki-contrib/figure": figure, "xwiki-contrib/other": `${JIRA_ID}<!-- XFIGURE -->`,
    "xwiki-contrib/old": figure };
  const items = [...Object.keys(poms).map((name) => ({ path: "pom.xml", repository: { full_name: name } })),
    { path: "sub/pom.xml", repository: { full_name: "xwiki-contrib/else" } },
    { path: "pom.xml", repository: { full_name: "xwiki/figure-ghsa-1", private: true } }];
  let searches = 0;
  const runner = async (_, args) => {
    const [, name, file] = /^repos\/([^/]+\/[^/]+)(\/contents)?/.exec(args[1]) ?? [];
    if (!name) searches += 1;
    const answer = !name ? { items } : file ? { content: Buffer.from(poms[name]).toString("base64") }
      : { archived: name.endsWith("/old") };
    return { code: 0, stdout: Buffer.from(JSON.stringify(answer)), stderr: "" };
  };
  const find = (key, config) => findRepository(key, { repositories: { BLOG: "x/blog" }, ...config }, root,
    (project) => searchRepositories(project, runner));
  try {
    assert.equal(await find("BLOG-1"), "x/blog");
    assert.equal(searches, 0);
    assert.deepEqual(await Promise.all([find("XFIGURE-3"), find("XFIGURE-4")]),
      ["xwiki-contrib/figure", "xwiki-contrib/figure"]);
    assert.equal(searches, 1);
    await assert.rejects(find("NONE-1"), /No repository of xwiki or xwiki-contrib names the project NONE/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
