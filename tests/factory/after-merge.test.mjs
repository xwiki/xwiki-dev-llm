import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkBranch, describeBranch, expectedTests, lessonsOf, lessonsPage, readLanding, versionOf,
} from "../../factory/lib/after-merge.mjs";
import { idOf } from "../../xwiki/scripts/jenkins.mjs";

const pom = (version, more = "") => `<project><!-- <version>0-SNAPSHOT</version> -->
  <parent><version>14.10-SNAPSHOT</version></parent>${more}<version>${version}</version>
  <dependencies><dependency><version>7-SNAPSHOT</version></dependency></dependencies></project>`;

test("the version is the project's own, and only one that is not released", () => {
  assert.equal(versionOf(pom("9.15.18-SNAPSHOT")), "9.15.18");
  assert.equal(versionOf(pom("9.15.17")), undefined);
});

test("a fix is found on the branch of its pull request, and on those that got a backport", async () => {
  const at = "2026-01-02T03:04:05Z";
  const answers = {
    "pulls/3/files": [[{ filename: "A.java" }], [{ filename: "B.java" }]],
    branches: [["master", "stable-1.x", "stable-10.x", "stable-2.x", "BLOG-1", "ann/x"].map((name) => ({ name }))],
    // On its second page, once there are many commits since.
    "commits?sha=stable-1.x": [[{ sha: "s9", commit: { message: "BLOG-9: Other" } }],
      [{ sha: "s2", commit: { message: "BLOG-1: Bug" } }, { sha: "s1", commit: { message: "BLOG-1: Bug" } }]],
    "commits?sha=stable-10.x": [{ sha: "s4",
      commit: { message: "[stable-10.x] BLOG-1: Bug", committer: { date: at } } }],
    "commits?sha=stable-2.x": [{ sha: "s3", commit: { message: "BLOG-11: Other, after BLOG-1: Bug" } }],
    "commits?sha=m1": ["BLOG-1: Bug", "[Misc] Clean", "BLOG-4: New", "BLOG-4: Again",
      "[maven-release-plugin] prepare for next development iteration", "BLOG-3: Out"]
      .map((message) => ({ commit: { message } })),
    "commits?sha=s4": [{ commit: { message: "[stable-10.x] BLOG-1: Bug" } }],
    "contents/pom.xml?ref=s4": { content: Buffer.from(pom("10.9-SNAPSHOT")).toString("base64") },
    "commits?sha=s2": [{ commit: { message: "BLOG-1: Bug" } }],
    "contents/pom.xml?ref=m1": { content: Buffer.from(pom("3.0-SNAPSHOT")).toString("base64") },
    "contents/pom.xml?ref=s2": { content: Buffer.from(pom("1.9-SNAPSHOT")).toString("base64") },
  };
  const asked = [];
  const runner = async (program, [, path, ...more]) => {
    asked.push(path);
    const found = Object.keys(answers).find((name) => path.startsWith(`repos/x/y/${name}`));
    // Without `--paginate`, only the first page comes.
    const answer = Array.isArray(answers[found]?.[0]) && !more.includes("--paginate") ? answers[found][0]
      : answers[found];
    return { code: found ? 0 : 1, stdout: Buffer.from(JSON.stringify(answer ?? "")), stderr: path };
  };
  assert.deepEqual(await readLanding({ repository: "x/y", number: 3, start: "BLOG-1: ",
    merge: { base: "master", commit: "m1", at } }, runner), { files: ["A.java", "B.java"], without: ["stable-2.x"],
    branches: [{ name: "master", commit: "m1", at, version: "3.0", unreleased: ["BLOG-1", "BLOG-4"] },
    { name: "stable-1.x", commit: "s2", at: undefined, version: "1.9", unreleased: ["BLOG-1"] },
    { name: "stable-10.x", commit: "s4", at, version: "10.9", unreleased: [] }] });
  assert.ok(asked.filter((path) => path.includes("commits?sha=stable")).every((path) => path.includes(`since=${at}`)));
});

const JOB = "https://ci.xwiki.org/job/XWiki%20Contrib/job/y/job/master";
const EXPECTED = ["a.BTest#delete", "AllIT$NestedXIT"];
const RAN = new Set(["a.BTest#delete", "z.AllIT$NestedXIT#one"]);
const failure = (id) => [id, { id, failed: new Set(["default"]), detail: "expected" }];

/** Checks master, whose builds are `[number, result, timestamp]`, newest first; a build's commit is `c<number>`. */
const check = (builds, { failed = [], ran = RAN, before = [], without = [], breaks = [], ...more } = {}) => checkBranch(
  { repository: "xwiki-contrib/y", branch: "master", commit: "m1", since: 100, expected: EXPECTED, ...more }, {
    runner: async (program, [, path]) => {
      const status = without.some((number) => path.includes(`...c${number}?`)) ? "behind" : "ahead";
      return { code: 0, stdout: Buffer.from(JSON.stringify({ status })), stderr: "" };
    },
    reader: {
      buildSummaries: async (url) => {
        assert.equal(url, JOB);
        return builds.map(([number, result, timestamp]) =>
          ({ number, result, timestamp, building: result === undefined, totalCount: 5 }));
      },
      buildRevision: async (url) => `c${url.split("/").at(-1)}`,
      outcomes: async () => ({ ran, failed: new Set(before) }),
      testResults: async () => new Map(failed.map(failure)),
      diagnose: async () => ({ kind: "build", stage: "Main", evidence: ["No space left"] }),
      readBreaks: async () => breaks,
    },
  });

test("the first complete build that has the fix decides", async () => {
  assert.deepEqual(await check([[9, undefined, 300], [8, "ABORTED", 200], [7, "SUCCESS", 50]]), { state: "pending" });
  assert.equal((await check([[9, "FAILURE", 300], [8, "SUCCESS", 200]])).build, 8);
  assert.equal((await check([[9, "SUCCESS", 300], [8, "SUCCESS", 200]], { without: [8] })).build, 9);
  assert.equal((await check([[9, "SUCCESS", 300], [8, "FAILURE", 200]], { after: 8 })).build, 9);
});

test("what else broke a build is told beside its failing tests", async () => {
  const known = { failed: ["q.Other#x"], before: ["q.Other#x"], breaks: ["Checkstyle: a.B"] };
  const both = await check([[8, "FAILURE", 200], [7, "UNSTABLE", 50]], known);
  assert.match(both.summary, /Checkstyle: a\.B/);
  assert.doesNotMatch(describeBranch({ name: "m", verdict: both }), /already failed/);
  assert.equal((await check([[8, "UNSTABLE", 200], [7, "UNSTABLE", 50]], known)).summary, "");
});

test("a green build proves the fix only when its tests ran", async () => {
  const good = await check([[8, "SUCCESS", 200]]);
  assert.deepEqual([good.state, good.missing, good.url], ["green", [], `${JOB}/8/`]);
  assert.match(describeBranch({ name: "master", verdict: good }), /passes, and the tests of the fix ran/);
  const cached = await check([[8, "SUCCESS", 200]], { ran: new Set(["a.BTest#delete"]) });
  assert.match(describeBranch({ name: "master", verdict: cached }), /did not run AllIT\$NestedXIT/);
  assert.match(describeBranch({ name: "master", verdict: { state: "pending" }, unrun: { verdict: cached } }),
    /build 8 passes, but it did not run AllIT\$NestedXIT\. The factory waits for a build that does/);
});

test("a browser test is found in CI by its own class, which runs nested in a suite", async () => {
  const [ran, builds] = [new Set(["z.AllIT$NestedBlogIT#one"]), [[8, "SUCCESS", 200]]];
  for (const name of ["BlogIT", "AllIT$NestedBlogIT"]) {
    assert.deepEqual((await check(builds, { ran, expected: [name] })).missing, []);
    const red = await check([[8, "UNSTABLE", 200]], { failed: [...ran], expected: [name] });
    assert.deepEqual(red.ours, [name]);
  }
  // Each module has its AllIT: this one can be of another.
  const others = ["OtherBlogIT", "AllIT"];
  assert.deepEqual((await check(builds, { ran, expected: others })).missing, others);
});

test("a red build says whether the fix's tests fail, and what failed before", async () => {
  const builds = [[8, "UNSTABLE", 200], [7, "UNSTABLE", 50]];
  const mine = await check(builds, { failed: ["z.AllIT$NestedXIT#two"] });
  assert.deepEqual([mine.state, mine.ours], ["red", ["AllIT$NestedXIT"]]);
  assert.match(describeBranch({ name: "m", verdict: mine }), /a test of the fix fails: AllIT/);
  const old = await check(builds, { failed: ["q.Other#x"], before: ["q.Other#x"] });
  assert.match(describeBranch({ name: "m", verdict: old }), /already failed before the merge: q\.Other#x/);
  const other = await check(builds, { failed: ["q.Other#x"] });
  assert.match(describeBranch({ name: "m", verdict: other }), /The tests of the fix do not fail: q\.Other#x/);
  const broken = await check(builds);
  assert.match(describeBranch({ name: "m", verdict: broken }), /without a failing test\. build Main No space left/);
  const { summary } = await check(builds, { breaks: ["[ERROR] a.properties:25: Not ISO-8859-1"] });
  assert.equal(summary, "build\nMain\n[ERROR] a.properties:25: Not ISO-8859-1");
  const why = "A translation broke it.";
  const said = (verdict, more) => describeBranch({ name: "m", verdict: { build: 8, ...verdict }, ...more });
  assert.match(said({ state: "red", cause: { by: "fix", why } }), /red, because of the fix\. A translation/);
  assert.match(said({ state: "red", cause: { by: "unsure", why } }), /not clear whether the fix is the cause\. A tr/);
  assert.match(said({ state: "others", cause: { by: "other", why } }), /pass in build 8\. It is red, but not because/);
  assert.match(said({ state: "pending" }, { other: { build: 7, why, ours: true } }), /and it is corrected since\./);
  assert.match(said({ state: "pending" }, { other: { build: 7, why } }), /build 7 is red, but not because of the fix/);
});

test("a parameterized test of the fix is found in a build, whatever the types of its parameters", async () => {
  const name = "org.xwiki.contrib.blog.BlogCodePageTest";
  const id = idOf(name, "printBlogLinksOnlyToPeriodsWithOlderOrNewerPosts{String, String, String, String}[8]");
  const method = `${name}#printBlogLinksOnlyToPeriodsWithOlderOrNewerPosts`;
  const expected = [method, `${name}#printBlogLinks`];
  const good = await check([[564, "SUCCESS", 200]], { expected, ran: new Set([id]) });
  assert.deepEqual(good.missing, [`${name}#printBlogLinks`]);
  const red = await check([[564, "UNSTABLE", 200]], { expected, failed: [id] });
  assert.deepEqual(red.ours, [method]);
});

test("the expected tests are those of the bug and the functional ones", () => {
  const tests = [{ class: "a.BTest", method: "delete" }];
  const functionalTests = [{ select: "AllIT$NestedXIT#one" }];
  assert.deepEqual(expectedTests({ reproduce: { result: { answer: { tests } } },
    fix: { result: { answer: { functionalTests } } } }), EXPECTED);
  // CI adds the types of the parameters to the name of its method.
  const inBrowser = [{ module: "x-test/x-test-docker", class: "a.AllIT$NestedYIT", method: "height" }];
  assert.deepEqual(expectedTests({ reproduce: { result: { answer: { tests: inBrowser } } },
    fix: { result: { answer: { functionalTests: [] } } } }), ["AllIT$NestedYIT"]);
});

test("the lessons are what had to be corrected, whoever saw it", () => {
  assert.deepEqual(lessonsOf({}), []);
  const lessons = lessonsOf({
    plan: { asked: ["Too large"] },
    review: { asked: [{ comments: "Reuse it", edits: "+x", more: "" }] },
    reviewer: { findings: [{ severity: "important", title: "Null", detail: "It breaks." }, { severity: "nit" }] },
    respond: { corrected: [{ kind: "check", title: "jenkins is red", url: "u" },
      { kind: "comment", title: "ann: R", body: "Rename", url: "v" }] },
    after: { others: "https://github.com/x", failures: [{ url: "w", text: "master is red" }] },
  });
  assert.deepEqual(lessons.map(({ text }) => text), ["Too large", "Reuse it", "Changed in the code:\n+x",
    "Null. It breaks.", "jenkins is red", "Rename", "https://github.com/x", "master is red"]);
  assert.match(lessonsPage("BLOG-1", lessons), /## A committer asked for a correction\n\nv\n\nRename\n/);
});
