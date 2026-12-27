import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { run } from "../../factory/lib/sbx.mjs";
import { refreshSnapshots, unpublished, unpublishedText } from "../../factory/lib/snapshots.mjs";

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
  assert.deepEqual(asked.map(({ group, id, version }) => `${group}:${id}:${version}`).sort(),
    ["org.parent:api:2-SNAPSHOT", "org.parent:skin:2-SNAPSHOT", "org.x:root:2-SNAPSHOT"]);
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

test("the snapshots published again are replaced in a sandbox, or left to Maven when a file is missing", async () => {
  const home = mkdtempSync(join(tmpdir(), "home-"));
  const site = mkdtempSync(join(tmpdir(), "nexus-"));
  const put = (file, text) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const metadata = (day, build) => `<versioning>\n  <snapshot>\n    <timestamp>${day}.093217</timestamp>
    <buildNumber>${build}</buildNumber>\n  </snapshot>\n  <lastUpdated>${day}093217</lastUpdated>\n</versioning>`;
  const local = (program, args, options) => run("bash", args.slice(4), { ...options, env: { HOME: home } });
  const refresh = () => refreshSnapshots("in", { runner: local, from: `file://${site}` });
  const folder = (id) => join(home, ".m2/repository/org/xwiki/platform", id, "2-SNAPSHOT");
  const has = (id) => existsSync(folder(id)) ? readdirSync(folder(id)).sort() : undefined;
  mkdirSync(join(home, ".m2/repository"), { recursive: true });
  assert.equal(await refresh(), 0);
  for (const id of ["old", "same", "unanswered", "partial"]) {
    put(join(folder(id), "maven-metadata-xwiki-snapshots.xml"), metadata("20261226", 81));
    for (const version of ["SNAPSHOT", "20261226.093217-81"]) {
      put(join(folder(id), `${id}-2-${version}.pom`), "before");
      put(join(folder(id), `${id}-2-${version}-tests.jar`), "before");
    }
    put(join(folder(id), "resolver-status.properties"), "today");
  }
  const publish = (id, name, text) => put(join(site, "org/xwiki/platform", id, "2-SNAPSHOT", name), text);
  publish("same", "maven-metadata.xml", metadata("20261226", 81));
  for (const id of ["old", "partial"]) {
    publish(id, "maven-metadata.xml", metadata("20261227", 82));
    publish(id, `${id}-2-20261227.093217-82.pom`, "after");
  }
  publish("old", "old-2-20261227.093217-82-tests.jar", "after");
  const [same, unanswered] = [has("same"), has("unanswered")];
  assert.equal(await refresh(), 2);
  assert.deepEqual(has("old"), ["maven-metadata-xwiki-snapshots.xml", "old-2-20261227.093217-82-tests.jar",
    "old-2-20261227.093217-82.pom", "old-2-SNAPSHOT-tests.jar", "old-2-SNAPSHOT.pom"]);
  assert.equal(readFileSync(join(folder("old"), "old-2-SNAPSHOT-tests.jar"), "utf8"), "after");
  assert.deepEqual([has("same"), has("unanswered"), has("partial")], [same, unanswered, undefined]);
  assert.equal(await refresh(), 0);
});

test("a download that is cut is not taken for a good one, and a site that does not answer changes nothing", async () => {
  const home = mkdtempSync(join(tmpdir(), "home-"));
  const folder = join(home, ".m2/repository/org/xwiki/platform/a/2-SNAPSHOT");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "maven-metadata-xwiki-snapshots.xml"), "<lastUpdated>1</lastUpdated>");
  writeFileSync(join(folder, "a-2-SNAPSHOT.jar"), "before");
  const local = (program, args, options) => run("bash", args.slice(4), { ...options, env: { HOME: home } });
  const server = createServer((request, response) => {
    if (request.url.endsWith("maven-metadata.xml")) {
      response.end("<timestamp>2.2</timestamp>\n<buildNumber>2</buildNumber>\n<lastUpdated>2</lastUpdated>");
    } else {
      response.writeHead(200, { "Content-Length": 100_000 });
      response.write("x".repeat(5000), () => response.destroy());
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const from = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await refreshSnapshots("in", { runner: local, from: "http://127.0.0.1:1" }), 0);
  assert.equal(readFileSync(join(folder, "a-2-SNAPSHOT.jar"), "utf8"), "before");
  assert.equal(await refreshSnapshots("in", { runner: local, from }), 1);
  assert.ok(!existsSync(folder));
  server.close();
});
