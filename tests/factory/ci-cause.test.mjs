import { test } from "node:test";
import assert from "node:assert/strict";
import { causeOf } from "../../factory/lib/ci-cause.mjs";
import { branchBuilds, changesOf, commitsBetween, readBreaks } from "../../factory/lib/ci-facts.mjs";

const ASKED = { repository: "xwiki/y", branch: "master", commits: ["m1"], about: { issue: "BLOG-1 A bug" },
  limits: "limits" };
const RED = { build: 8, failing: 1, tests: [{ test: "a.B#c", before: false }], summary: "log" };

/** Finds the cause of a red build whose session answers `answer`. */
async function cause(verdict, answer, more = {}) {
  const asked = [];
  const facts = { branchBuilds: async () => ({ good: { number: 7, revision: "c7" }, revision: "c8" }),
    changesOf: async () => ["the fix"], commitsBetween: async (repository, from, to) =>
      to === "c8" ? [{ id: "m1" }, { id: "w1" }] : [{ id: "later" }], ...more };
  const found = await causeOf({ ...ASKED, verdict }, { facts, ask: async (...given) => {
    asked.push(given);
    return answer;
  } });
  return { found, asked };
}

test("a session compares what fails with the fix and with the other commits of the build", async () => {
  const { found, asked: [[id, data, , limits]] } = await cause(RED,
    { by: "other", corrected: false, why: "w1\nbroke it" });
  assert.deepEqual([found, id, limits], [{ by: "other", corrected: false, why: "w1 broke it" }, "cause",
    "limits"]);
  assert.deepEqual([data.newInBuild, data.afterBuild, data.lastGoodBuild], [[{ id: "w1" }], [{ id: "later" }], 7]);
});

test("what failed before the merge too is not from the fix, and costs no session", async () => {
  const { found, asked } = await cause({ ...RED, summary: "", tests: [{ test: "a.B#c", before: true }] });
  assert.deepEqual([found.by, asked.length], ["other", 0]);
  // Not when only some of the failing tests are kept.
  const more = await cause({ ...RED, summary: "", failing: 30, tests: [{ before: true }] }, { by: "fix", why: "" });
  assert.equal(more.asked.length, 1);
  // Nor when something else broke the build too.
  const both = await cause({ ...RED, tests: [{ before: true }] }, { by: "fix", why: "" });
  assert.equal(both.asked.length, 1);
});

test("a cause that cannot be looked for is not known", async () => {
  const { found } = await cause(RED, undefined, { branchBuilds: async () => Promise.reject(new Error("down")) });
  assert.deepEqual([found.by, found.failed], ["unsure", true]);
  assert.match(found.why, /down/);
});

test("the last good build is the one before that no error stopped", async () => {
  const builds = [[9, "SUCCESS"], [8, "FAILURE"], [7, "FAILURE"], [6, "UNSTABLE"], [5, "SUCCESS"]]
    .map(([number, result]) => ({ number, result, building: false }));
  const reader = { buildSummaries: async () => builds, buildRevision: async (url) => `c${url.split("/").at(-1)}` };
  assert.deepEqual(await branchBuilds({ ...ASKED, build: 8 }, reader),
    { revision: "c8", good: { number: 6, revision: "c6" } });
  assert.equal((await branchBuilds({ ...ASKED, build: 5 }, reader)).good, undefined);
});

test("commits are read with the files that they change", async () => {
  const commit = (sha) => ({ sha, commit: { message: `${sha}: title\n\nbody` }, files: [{ filename: `${sha}.java`,
    patch: "+a" }] });
  const runner = async (program, [, path]) => ({ code: 0, stderr: "", stdout: Buffer.from(JSON.stringify(
    path.includes("/compare/") ? { commits: [commit("a"), commit("b")] } : commit(path.split("/").at(-1)))) });
  assert.deepEqual(await changesOf("x/y", ["a"], runner), [{ id: "a", files: ["a.java"], patch: "a.java\n+a" }]);
  assert.deepEqual(await commitsBetween("x/y", "o", "b", { files: true }, runner),
    [{ id: "a", title: "a: title", files: ["a.java"] }, { id: "b", title: "b: title", files: ["b.java"] }]);
  assert.deepEqual((await commitsBetween("x/y", "o", "b", {}, runner))[0], { id: "a", title: "a: title" });
});

test("the lines that say what broke a build are kept, not what the tests of a front end print", async () => {
  let kept;
  await readBreaks("u", async (url, patterns) => {
    kept = (line) => patterns.some((pattern) => pattern.test(line));
  });
  for (const line of ["[ERROR] /root/a/ApplicationResources_da.properties:25: Must be ISO-8859-1",
    "23:20:04,656 [ERROR] src/main/resources/a.properties:[25] (regexp) Not ISO-8859-1",
    "[ERROR] /root/a/B.java:[12,3] cannot find symbol", "[ERROR]  FAIL  src/a/Toggle.test.ts > Toggle",
    "[ERROR] Failed to execute goal a:b:check on project c", "[INFO] a.ts(12,5): error TS2322: no"]) {
    assert.ok(kept(line), line);
  }
  for (const line of ["[ERROR]   - import \"./vite.config\" without an extension (vitest.config.ts:22:24). Add it",
    "[ERROR] Cannot initialize design system.", "[ERROR]   mvn <args> -rf :xwiki-platform-blocknote-api"]) {
    assert.ok(!kept(line), line);
  }
});
