import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import {
  browserClasses, dependentsOf, hasBrowserTests, modulesOf, only, packagesFor, readModules, runningWith, testModulesOf,
  weaving, withBrowserTests,
} from "../../factory/lib/modules.mjs";

const change = (path) => ({ path, status: "M" });

test("the modules built are the closest ones with a pom, without those of the functional tests", () => {
  const poms = ["pom.xml", "ui/pom.xml", "api/pom.xml"];
  const modules = (paths, alone) => modulesOf(paths.map(change), (path) => poms.includes(path), alone);
  assert.deepEqual(modules(["ui/src/test/java/ATest.java", "ui/src/main/resources/A.xml",
    "blog-test/blog-test-docker/src/test/it/AIT.java", "api/pom.xml"]), ["api", "ui"]);
  assert.deepEqual(modules(["ui/src/main/resources/A.xml", "pom.xml"]), ["."]);
  assert.deepEqual(modules(["ui/src/main/resources/A.xml", "pom.xml"], true), ["ui"]);
  assert.deepEqual(modules(["pom.xml"], true), ["."]);
  const objects = "ui/ui-test/ui-test-pageobjects";
  assert.deepEqual(testModulesOf(["ui/pom.xml", `${objects}/src/main/java/A.java`, `${objects}/pom.xml`].map(change),
    (path) => path === `${objects}/pom.xml`), [objects]);
});

test("the class of a browser test runs whole, once", () => {
  const module = "x-test/x-test-docker";
  const tests = ["a", "b"].map((method) => ({ module, class: "org.x.AllIT$NestedPostIT", method }));
  const own = { module, select: "AllIT$NestedPostIT" };
  assert.deepEqual(browserClasses([...tests, { module: "ui", class: "org.x.PostTest", method: "a" }]), [own]);
  assert.deepEqual(withBrowserTests([own], tests), [own]);
  const part = { module, select: "AllIT$NestedPostIT#a" };
  assert.deepEqual(withBrowserTests([part], tests), [part, own]);
});

test("a repository has browser tests when one of its functional tests starts XWiki", async () => {
  const answer = (code) => async () => ({ code, stdout: Buffer.from(""), stderr: "bad" });
  assert.equal(await hasBrowserTests("x", answer(0)), true);
  assert.equal(await hasBrowserTests("x", answer(1)), false);
  await assert.rejects(hasBrowserTests("x", answer(128)), /git grep failed \(128\): bad/);
});

test("only the modules of a big repository are built without those they depend on", () => {
  assert.deepEqual(only(["a", "b"]), ["-pl", "a,b", "-am"]);
  assert.deepEqual(only(["."]), []);
  assert.deepEqual(only(["a", "b"], true), ["-pl", "a,b"]);
});

test("an XWiki runs a change with the legacy module of it, the pages of the same component and their parents", () => {
  const module = (id, packaging, ...uses) => ({ id, packaging, uses, weaves: [] });
  const known = new Map([["repo/api", module("api", "jar")], ["repo/ui", module("ui", "xar", "api")],
    ["repo/other", module("other", "xar")], ["repo/war", module("war", "jar", "api")],
    ["far/ui", module("far", "xar", "api")], ["old/api", { ...module("old", "jar", "api"), weaves: ["api"] }]]);
  assert.deepEqual(runningWith(["repo/api"], known), [".", "repo", "old", "repo/api", "old/api", "repo/ui"]);
  assert.deepEqual(runningWith(["far/ui"], known), [".", "far", "far/ui"]);
});

test("the JavaScript packages that a module is built from are built before it", () => {
  const module = (id, node, ...uses) => ({ id, node, uses, weaves: [] });
  const known = new Map([["a/node", module("node", true, "core")], ["a/core", module("core", false)],
    ["a/ui", module("ui", true, "node", "core")], ["a/web", module("web", true, "ui")],
    ["a/war", module("war", false, "web")]]);
  assert.deepEqual(packagesFor(["a/web"], known), ["a/node", "a/ui"]);
  assert.deepEqual(packagesFor(["a/web", "a/node"], known), ["a/node", "a/ui"]);
  assert.deepEqual(packagesFor(["a/war", "a/node"], known), []);
});

let folder;
const uses = (...ids) => `<dependencies>${ids.map((id) => `<dependency><groupId>g</groupId><artifactId>${id}`
  + "</artifactId><exclusions><exclusion><artifactId>core</artifactId></exclusion></exclusions></dependency>").join("")
}</dependencies>`;
const pom = (id, more = "") =>
  `<project><parent><artifactId>parent</artifactId></parent><artifactId>${id}</artifactId>${more}</project>`;
const FILES = {
  "pom.xml": pom("root", `<modules><module>core</module><module>rest</module><module>ui</module><module>bare</module>
    <module>node</module><module>far</module><!-- <module>gone</module> --></modules><profiles><profile><id>legacy</id>
    <modules><module>old</module></modules></profile><profile><id>docker</id><modules><module>it</module></modules>
    </profile></profiles>`),
  "core/pom.xml": pom("core"), "core/src/main/java/a/Store.java": "class Store {}",
  "rest/pom.xml": pom("rest", uses("other", "core")),
  "rest/src/test/java/a/RestTest.java": "class RestTest { Store s; }",
  "ui/pom.xml": pom("ui", uses("core")), "ui/src/test/java/a/PageTest.java": "class PageTest { Storey s; }",
  "bare/pom.xml": pom("bare", uses("core")), "bare/src/main/java/a/Bare.java": "class Bare { Store s; }",
  "node/pom.xml": pom("node", `<packaging>webjar-node</packaging>${uses("core")}`),
  "node/src/test/java/a/NodeTest.java": "",
  "far/pom.xml": pom("far", uses("rest")), "far/src/test/java/a/FarTest.java": "",
  "it/pom.xml": pom("it", uses("core")), "it/src/test/java/a/ItTest.java": "",
  "old/pom.xml": pom("old", `<build><weaveDependency><groupId>g</groupId><artifactId>core</artifactId>
    </weaveDependency></build>${uses("core")}`),
};
before(() => {
  folder = mkdtempSync(join(tmpdir(), "factory-modules-"));
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(join(folder, dirname(path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: folder });
  execFileSync("git", ["add", "-A"], { cwd: folder });
});
after(() => rmSync(folder, { recursive: true, force: true }));

test("the modules of a build are those of its profiles, and a legacy one holds the classes of another", async () => {
  const known = await readModules(folder);
  assert.deepEqual([...known.keys()].sort(), [".", "bare", "core", "far", "node", "old", "rest", "ui"]);
  assert.deepEqual(weaving(["core"], known), ["old"]);
  assert.deepEqual(weaving(["rest"], known), []);
});

test("those that can show what a change breaks are the legacy ones, then those with unit tests", async () => {
  const dependents = (most, name = "core/src/main/java/a/Store.java") =>
    dependentsOf({ folder, modules: ["core"], changes: [change(name)], most });
  assert.deepEqual(await dependents(15), { first: ["old", "rest", "ui"], more: 0 });
  // When not all are built, those that name the changed class come first.
  assert.deepEqual(await dependents(2), { first: ["old", "rest"], more: 1 });
  assert.deepEqual(await dependents(2, "core/src/main/java/a/Storey.java"), { first: ["old", "ui"], more: 1 });
  assert.deepEqual(await dependentsOf({ folder, modules: ["ui"], changes: [change("ui/A.xml")], most: 2 }),
    { first: [], more: 0 });
});
