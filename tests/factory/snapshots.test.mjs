import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { unpublished, unpublishedText } from "../../factory/lib/snapshots.mjs";

const pom = (id) => `<project><parent>
  <groupId>org.x</groupId><artifactId>parent</artifactId><version>2-SNAPSHOT</version>
  </parent><artifactId>${id}</artifactId></project>`;

test("the modules that the main branch changed and that the CI has not published since are named", async () => {
  const folder = mkdtempSync(join(tmpdir(), "snapshots-"));
  const git = (...args) => execFileSync("git", ["-C", folder, "-c", "user.name=a", "-c", "user.email=a@b", ...args]);
  git("init", "--quiet");
  const files = { "pom.xml": pom("root"), "skin/pom.xml": pom("skin"), "skin/src/main/resources/a.vm": "a",
    "api/pom.xml": pom("api"), "api/src/main/java/A.java": "a", "tested/pom.xml": pom("tested"),
    "tested/src/test/java/T.java": "a" };
  const commit = (some, date) => {
    for (const [name, text] of Object.entries(some)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), text);
    }
    git("add", ".");
    execFileSync("git", ["-C", folder, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "--quiet", "-m", "x"],
      { env: { ...process.env, GIT_COMMITTER_DATE: date } });
  };
  const ago = (hours) => new Date(Date.now() - hours * 36e5).toISOString();
  commit(files, ago(72));
  commit({ "skin/src/main/resources/a.vm": "b", "api/src/main/java/A.java": "b", "tested/src/test/java/T.java": "b" },
    ago(3));
  git("update-ref", "refs/remotes/origin/HEAD", "HEAD");
  const asked = [];
  const late = await unpublished(folder, { published: async (module) => {
    asked.push(module);
    return module.id === "api" ? ago(1) : ago(10);
  } });
  assert.deepEqual(late, ["skin"]);
  assert.deepEqual(asked.map(({ id }) => id).sort(), ["api", "skin"]);
  assert.deepEqual([asked[0].group, asked[0].version], ["org.x", "2-SNAPSHOT"]);
  // Nobody answers: nothing is said.
  assert.equal(unpublishedText(await unpublished(folder, { published: async () => undefined })), "");
  assert.match(unpublishedText(late), /not published them since: skin\./);
});
