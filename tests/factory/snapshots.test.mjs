import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { unpublished, unpublishedText } from "../../factory/lib/snapshots.mjs";

const pom = (id, own = "") => `<project><parent><groupId>org.parent</groupId><artifactId>parent</artifactId>
  <version>2-SNAPSHOT</version></parent>${own}<artifactId>${id}</artifactId>
  <dependencies><dependency><groupId>org.other</groupId><version>7</version></dependency></dependencies></project>`;
const ago = (hours) => Date.now() - hours * 36e5;

/** A repository with modules made three days ago, whose `commit` writes files `hours` ago and moves the main branch. */
function repository() {
  const folder = mkdtempSync(join(tmpdir(), "snapshots-"));
  const user = { GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b" };
  const git = (args, hours = 0) => execFileSync("git", args, { cwd: folder, stdio: "pipe",
    env: { ...process.env, ...user, GIT_COMMITTER_DATE: new Date(ago(hours)).toISOString() } });
  const commit = (files, hours) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), text);
    }
    git(["add", "."]);
    git(["commit", "--quiet", "-m", "x"], hours);
    git(["update-ref", "refs/remotes/origin/HEAD", "HEAD"]);
  };
  git(["init", "--quiet"]);
  commit({ "pom.xml": pom("root", "<groupId>org.x</groupId>"), "skin/pom.xml": pom("skin"),
    "skin/src/main/resources/a.vm": "a", "api/pom.xml": pom("api"), "api/src/main/java/A.java": "a",
    "tested/pom.xml": pom("tested"), "tested/src/test/java/T.java": "a" }, 72);
  return { folder, git, commit };
}
/** The CI, which published each module so many hours ago. */
const ci = (hours, asked = []) => ({ published: async (module) => {
  asked.push(module);
  return hours[module.id] === undefined ? undefined : ago(hours[module.id]);
} });

test("the modules that the main branch changed and that the CI has not published since are named", async () => {
  const { folder, commit } = repository();
  assert.deepEqual(await unpublished(folder, ci({})), []);
  commit({ "skin/src/main/resources/é.vm": "b", "api/src/main/java/A.java": "b",
    "tested/src/test/java/T.java": "b" }, 3);
  const asked = [];
  const late = await unpublished(folder, ci({ root: 2, api: 1, skin: 10 }, asked));
  assert.deepEqual(late, ["skin"]);
  assert.deepEqual(asked.sort((a, b) => b.group.localeCompare(a.group) || a.id.localeCompare(b.id)), [{ group: "org.x", id: "root", version: "2-SNAPSHOT" },
    ...["api", "skin"].map((id) => ({ group: "org.parent", id, version: "2-SNAPSHOT" }))]);
  assert.match(unpublishedText(late), /not published them since: skin\./);
  // Nobody answers: nothing is said.
  assert.equal(unpublishedText(await unpublished(folder, ci({}))), "");
});

test("what a build that started before the change publishes after it does not count", async () => {
  const { folder, commit } = repository();
  commit({ "skin/src/main/resources/a.vm": "b" }, 3);
  assert.deepEqual(await unpublished(folder, ci({ root: 4, skin: 1 })), ["skin"]);
});

test("what a merge brings counts from the merge, and a new module by its own name", async () => {
  const { folder, git, commit } = repository();
  git(["checkout", "--quiet", "-b", "feature"]);
  commit({ "new/pom.xml": pom("new"), "new/src/main/java/N.java": "a" }, 60);
  git(["checkout", "--quiet", "-"]);
  git(["merge", "--quiet", "--no-ff", "-m", "merge", "feature"], 1);
  git(["update-ref", "refs/remotes/origin/HEAD", "HEAD"]);
  // The checkout of the run is older.
  git(["checkout", "--quiet", "--detach", "HEAD^1"]);
  assert.deepEqual(await unpublished(folder, ci({ root: 0.5, new: 2 })), ["new"]);
});
