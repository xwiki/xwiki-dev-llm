import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { giveDownloads, missingArtifacts, missingRanges, withDownloads } from "../../factory/lib/offline.mjs";
import { isNamedByXWiki, loadMissing, missingImages, neededImages } from "../../factory/lib/images.mjs";
import { describeRefused, dropTemplates, ensureTemplate, templateName } from "../../factory/lib/template.mjs";

test("the template downloads what XWiki did not find when it installed the extension", () => {
  const logs = `Could not transfer artifact org.apache.httpcomponents:httpasyncclient:pom:4.1.4 from/to apache.snapshots
    (http://repository.apache.org/snapshots): status code: 403, reason phrase: Forbidden (403)
    Could not transfer artifact org.apache.httpcomponents:httpasyncclient:pom:4.1.4 from/to apache.snapshots
    Could not find artifact org.apache.httpcomponents:httpcore-nio:jar:4.4.10 in maven-local (file:///home/agent)
    Could not validate integrity of download from file:///home/agent/a.pom: Checksum validation failed`;
  assert.deepEqual(missingArtifacts("", logs),
    ["org.apache.httpcomponents:httpasyncclient:4.1.4:pom", "org.apache.httpcomponents:httpcore-nio:4.4.10:jar"]);
  assert.deepEqual(missingArtifacts("", "Could not find artifact a.b:c:jar:tests:1.0 in maven-local"),
    ["a.b:c:1.0:jar:tests"]);
  const never = "Cannot access xwiki (https://nexus-snapshots.xwiki.org/repository/public-proxy) in offline mode and "
    + "the artifact org.webjars:requirejs:jar:2.3.8 has not been downloaded from it before.";
  assert.deepEqual(missingArtifacts(`${never}\n${never}`), ["org.webjars:requirejs:2.3.8:jar"]);
  assert.deepEqual(missingArtifacts(""), []);
});

test("a template that serves no more goes, and no other image of Docker Sandboxes", async () => {
  const DAY = 86_400_000;
  const image = (name, days) => ({ repository: `docker.io/library/${name.split(":")[0]}`, tag: name.split(":")[1],
    created_at: new Date(Date.now() - days * DAY).toISOString() });
  const root = mkdtempSync(join(tmpdir(), "factory-template-test-"));
  // Its last renewal failed: it is the only one of its repository.
  mkdirSync(join(root, "renewals"));
  writeFileSync(join(root, "renewals", "xwiki-factory-blog-3"), "No build\n");
  const removed = [];
  const runner = async (_, args) => {
    if (args.includes("rm")) removed.push(args.at(-1));
    return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify([image("xwiki-factory:blog-1", 29),
      image("xwiki-factory:blog-2", 27), image("xwiki-factory:blog-3", 40), image(await templateName(), 90),
      image("mine:1", 90)])) };
  };
  try {
    assert.deepEqual(await dropTemplates(root, runner), ["xwiki-factory:blog-1"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  assert.deepEqual(removed, ["xwiki-factory:blog-1"]);
});

test("the Docker images that a test did not find are read from its output", () => {
  const line = "Can't get Docker image: RemoteDockerImage(imageName=testcontainers/ryuk:0.9.0, imagePullPolicy=a())";
  assert.deepEqual(missingImages(`${line}\n${line}`), ["testcontainers/ryuk:0.9.0"]);
  assert.deepEqual(missingImages('failed to resolve reference \\"docker.io/selenium/standalone-firefox:latest\\"'),
    ["selenium/standalone-firefox:latest"]);
  assert.deepEqual(missingImages("BUILD SUCCESS"), []);
});

test("a new version of a Docker image that the tests use is loaded, and nothing else", async () => {
  const there = async () => ({ code: 0, stderr: "", stdout: Buffer.from("testcontainers/ryuk:0.12.0\nalpine:3.17\n") });
  const ask = async (...names) => {
    const seen = [];
    const loaded = await loadMissing("box", names.map((one) =>
      `failed to resolve reference "docker.io/${one}": 403`).join("\n"), there, {
      send: async (name, images) => seen.push(["send", name, ...images]),
      remember: async (images) => seen.push(["remember", ...images]), isNamed: async (one) => one === "nginx:1.27" });
    return { loaded, seen };
  };
  assert.deepEqual(await ask("testcontainers/ryuk:0.14.0", "someone/miner:1"), { loaded: ["testcontainers/ryuk:0.14.0"],
    seen: [["send", "box", "testcontainers/ryuk:0.14.0"], ["remember", "testcontainers/ryuk:0.14.0"]] });
  assert.deepEqual(await ask("someone/ryuk:0.14.0"), { loaded: [], seen: [] });
  assert.deepEqual(await ask("nginx:1.27", "nginx:1.28"), { loaded: ["nginx:1.27"],
    seen: [["send", "box", "nginx:1.27"], ["remember", "nginx:1.27"]] });
  const digest = `testcontainers/ryuk@sha256:${"a".repeat(64)}`;
  assert.deepEqual(await ask(digest), { loaded: [], seen: [] });
  const missing = 'failed to resolve reference "docker.io/testcontainers/ryuk:9": 403';
  const none = await loadMissing("box", missing, there, { send: async () => {
    throw new Error("docker could not download it");
  }, remember: async () => assert.fail("It is not there"), isNamed: async () => false });
  assert.deepEqual(none, []);
  // It was loaded, and is not why the test cannot run.
  assert.deepEqual(await ask("testcontainers/ryuk:0.12.0"), { loaded: [], seen: [] });
});

test("only the main branch of a repository of XWiki tells which images XWiki uses", async () => {
  const root = mkdtempSync(join(tmpdir(), "factory-images-test-"));
  const origin = join(root, "origin");
  const git = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "user.name=a", "-c", "user.email=a@b.c",
    ...args], { stdio: "pipe" });
  const save = (folder, file, image) => {
    writeFileSync(join(folder, file), `String IMAGE = "${image}";\n`);
    git(folder, "add", ".");
    git(folder, "commit", "-qm", "a");
  };
  try {
    assert.equal(await isNamedByXWiki("nginx:1.27", root), false);
    mkdirSync(origin);
    git(origin, "init", "-q");
    save(origin, "RepositoryIT.java", "nginx:1.27");
    save(origin, "notes.md", "someone/miner:1");
    const copy = join(root, "repositories", "xwiki-platform");
    git(root, "clone", "-q", origin, copy);
    save(copy, "OtherIT.java", "someone/other:1");
    git(copy, "remote", "set-url", "origin", "https://github.com/xwiki-contrib/application-blog.git");
    assert.equal(await isNamedByXWiki("nginx:1.27", root), false);
    git(copy, "remote", "set-url", "origin", "https://github.com/xwiki/xwiki-platform.git");
    assert.equal(await isNamedByXWiki("nginx:1.27", root), true);
    for (const image of ["nginx:1.2", "someone/miner:1", "someone/other:1", "--all"]) {
      assert.equal(await isNamedByXWiki(image, root), false, image);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a functional test runs again once the image that it misses is there, and once only", async () => {
  const steps = [];
  const results = [{ code: 1, output: "asks for ryuk:2" }, { code: 1, output: "still asks for ryuk:2" }];
  const last = await withDownloads({ name: "box", build: async () => results.shift(), say: (text) => steps.push(text),
    load: async (name, output) => output.includes("ryuk:2") ? ["ryuk:2"] : [] },
  async () => ({ code: 0, stdout: Buffer.from(""), stderr: "" }));
  assert.equal(last.output, "still asks for ryuk:2");
  assert.deepEqual(steps, ["The Docker images that it misses were loaded, running it again: ryuk:2…"]);
});

test("what a test misses is downloaded, and kept for the next ones", async () => {
  const miss = (name) => `Cannot access x (https://x) in offline mode and the artifact ${name} has not been downloaded`;
  const results = [{ code: 1, output: miss("a:new:jar:1") }, { code: 1, output: miss("a:other:jar:2") }, { code: 0 }];
  const said = [];
  const added = [];
  const scripts = [];
  const kept = { add: async (names) => added.push(names) };
  await withDownloads({ name: "box", build: async () => results.shift(), say: (text) => said.push(text), kept,
    load: async () => [] }, async (program, args) => {
    scripts.push(args.filter((arg) => /^[abc](:|$)/.test(arg)).join(" "));
    return { code: 0, stdout: Buffer.from(""), stderr: "" };
  });
  assert.deepEqual(said, ["Downloading what XWiki did not find: a:new:1:jar…",
    "Downloading what XWiki did not find: a:other:2:jar…"]);
  assert.deepEqual(added, [["a:new:1:jar"], ["a:other:2:jar"]]);
  assert.deepEqual(scripts.filter(Boolean), ["a:new:1:jar", "a:other:2:jar"]);
});

test("an XWiki starts with the Java of its own version", () => {
  const home = mkdtempSync(join(tmpdir(), "factory-home-"));
  writeFileSync(join(home, "env.sh"), 'echo "$FACTORY_JAVA"\nexit');
  const script = new URL("../../factory/template/start-xwiki.sh", import.meta.url).pathname;
  const javaOf = (...args) =>
    spawnSync("bash", [script, ...args], { env: { ...process.env, HOME: home } }).stdout.toString().trim();
  try {
    assert.deepEqual(["9.11", "14.10.20", "15.10.16", "16.0.0", "17.10.0", "18.0.0", "19.0.0-SNAPSHOT"]
      .map((version) => javaOf(version)), ["11", "11", "11", "17", "17", "21", "21"]);
    assert.equal(javaOf("get", "17.10.0", "/x"), "17");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("only what is not there yet is downloaded, and what was missed last is kept first", async () => {
  const home = mkdtempSync(join(tmpdir(), "factory-home-"));
  const before = process.env.XWIKI_LLM_WORK;
  process.env.XWIKI_LLM_WORK = join(home, "work");
  const there = join(home, ".m2/repository/io/a/b/1");
  mkdirSync(there, { recursive: true });
  writeFileSync(join(there, "b-1-linux.jar"), "");
  writeFileSync(join(home, "env.sh"), `PATH="${home}:$PATH"`);
  writeFileSync(join(home, "mvn"), `#!/bin/bash\necho "$5" >> "${home}/asked"\n`, { mode: 0o755 });
  const miss = (...names) => ({ code: 1, output: names.map((name) =>
    `Cannot access x in offline mode and the artifact ${name} has not been downloaded`).join("\n") });
  const inHome = async (program, args) => {
    // There is no log of XWiki.
    if (args.some((arg) => arg.includes("data/jobs"))) return { code: 0, stdout: Buffer.from(""), stderr: "" };
    const { status, stdout, stderr } = spawnSync("bash", args.slice(args.indexOf("bash") + 1),
      { env: { ...process.env, HOME: home } });
    return { code: status, stdout, stderr: stderr.toString() };
  };
  const missing = async (...names) => {
    const results = [miss(...names), { code: 0 }];
    await withDownloads({ name: "box", build: async () => results.shift(), say: () => {}, load: async () => [] },
      inHome);
    return askedFor();
  };
  const askedFor = () => {
    const file = join(home, "asked");
    const asked = readFileSync(file, "utf8").trim().split("\n").map((one) => one.replace("-Dartifact=", "")).sort();
    rmSync(file);
    return asked;
  };
  try {
    assert.deepEqual(await missing("io.a:b:jar:linux:1", "io.a:b:jar:1"), ["io.a:b:1:jar"]);
    assert.deepEqual(await missing("io.a:c:jar:2"), ["io.a:c:2:jar"]);
    assert.deepEqual(JSON.parse(readFileSync(join(home, "work/xwiki-dev-llm/factory/artifacts.json"), "utf8")),
      ["io.a:c:2:jar", "io.a:b:1:jar:linux", "io.a:b:1:jar"]);
    // A session gets the same, and the script to ask for more.
    await giveDownloads("box", { kept: { read: async () => ["io.a:b:1:jar:linux", "io.a:r:[1,2)"] } }, inHome);
    assert.deepEqual(askedFor(), ["io.a:r:[1,2)"]);
    assert.match(readFileSync(join(home, ".m2/repository/io/a/r/maven-metadata-local.xml"), "utf8"), /<versions>/);
    writeFileSync(join(there, "_remote.repositories"), "");
    assert.equal((await inHome("sbx", ["bash", join(home, "get.sh")])).code, 0);
    assert.equal(existsSync(join(there, "_remote.repositories")), false);
  } finally {
    if (before) process.env.XWIKI_LLM_WORK = before;
    else delete process.env.XWIKI_LLM_WORK;
  }
});

test("a build that fails names the closed sites, for the operator to decide", () => {
  const said = describeRefused([{ kind: "ask", site: "nexus-snapshots.xwiki.org:443" },
    { kind: "ask", site: "registry-1.docker.io:443" }, { kind: "never", site: "a.docker.internal:443" }]);
  assert.match(said, /refused these sites, which may be the cause: nexus-snapshots\.xwiki\.org:443\. /);
  assert.equal(describeRefused([{ kind: "ask", site: "registry-1.docker.io:443" }]), "");
});

test("only the browsers that the tests of a version of XWiki can ask for are loaded", () => {
  const images = ["selenium/standalone-firefox:latest", "seleniarm/standalone-firefox:latest", "alpine:3.17"];
  assert.deepEqual(neededImages(images, ["selenium/standalone-chrome", "selenium/standalone-firefox"]),
    [images[0], images[2]]);
  assert.deepEqual(neededImages(images, []), images);
});

test("a library asked with a range of versions, and not found offline, is told with its range", () => {
  const line = "VersionRangeResolutionException: No versions available for io.sf.jclf:jclf-linear3:jar:[1.0.0,) within";
  assert.deepEqual(missingRanges(`${line}\n${line}`), ["io.sf.jclf:jclf-linear3:[1.0.0,)"]);
  assert.deepEqual(missingRanges("No versions available for org.webjars.npm:moment:jar:[2.29.4,3.0.0-0) within"),
    ["org.webjars.npm:moment:[2.29.4,3.0.0-0)"]);
  assert.deepEqual(missingRanges("BUILD SUCCESS"), []);
});

test("the template of a repository is made again each two weeks, and the old one serves when that fails",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "factory-template-"));
    const said = [];
    const built = [];
    const ready = async (repository, days, broken) => {
      await ensureTemplate(repository, { root, say: (text) => said.push(text),
        find: async () => ({ created_at: new Date(Date.now() - days * 86_400_000).toISOString() }),
        build: async (one, { renews }) => {
          built.push([one, renews]);
          if (broken) throw Object.assign(new Error("no network"), { code: broken });
        } });
      return [built.splice(0), said.splice(0)];
    };
    assert.deepEqual(await ready("a/recent", 13), [[], []]);
    assert.deepEqual(await ready("a/old", 15),
      [[["a/old", true]], ["The prepared sandbox of a/old is 15 days old, making it again…"]]);
    // The board may run for longer than that.
    assert.equal((await ready("a/old", 14))[0].length, 1);
    // Another factory that makes it at the same time is no failure.
    await ready("a/broken", 30, "BUSY");
    const [tried, told] = await ready("a/broken", 30, "FAILED");
    assert.deepEqual(tried, [["a/broken", true]]);
    assert.match(told[1], /the old one still serves: no network/);
    assert.deepEqual(await ready("a/broken", 30, "FAILED"), [[], []]);
    // The factory may have been started again since.
    const [failure] = readdirSync(join(root, "renewals"));
    const old = new Date(Date.now() - 15 * 86_400_000);
    utimesSync(join(root, "renewals", failure), old, old);
    assert.equal((await ready("a/broken", 45, "FAILED"))[0].length, 1);
  });
