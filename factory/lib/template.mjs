// The saved sandboxes that the stages start from. A common one has Java, Maven, Node and a browser. That of a
// repository adds what its build downloads, and the XWiki that its functional tests run on. No Claude session ever runs
// in them.
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { allowAccess, takeRefusals } from "./access.mjs";
import { checkIsolation } from "./isolation.mjs";
import { withLock } from "./record.mjs";
import { CHECKOUT, createSandbox, git, removeSandbox, sendCommits, sendImages } from "./sandbox.mjs";
import { execIn, run, sbx } from "./sbx.mjs";
import { maven, named } from "./maven.mjs";
import { oneLine } from "./terminal.mjs";
import { functionalTestArgs, problemWithBuild } from "./verify.mjs";

const FILES = ["tools.json", "env.sh", "java.sh", "settings.xml", "browser.sh"];
/** Where the packages of the browser come from. */
const BROWSER_SITES = ["deb.debian.org", "dhi.io", "registry.npmjs.org"];
const read = (file) => readFile(new URL(`../template/${file}`, import.meta.url));

/**
 * The name of the template of `repository`, or of the common one without it. It changes with what the template is made
 * from, so that a stage cannot start from one made otherwise.
 */
export async function templateName(repository) {
  const hash = createHash("sha256");
  for (const file of FILES) hash.update(await read(file)).update("\0");
  if (repository) hash.update(repository);
  return `xwiki-factory:${repository ? `${repository.split("/")[1].toLowerCase()}-` : ""}${
    hash.digest("hex").slice(0, 12)}`;
}

export async function hasTemplate(name, runner) {
  const templates = JSON.parse(await sbx(["template", "ls", "--json"], {}, runner)) ?? [];
  return templates.some(({ repository, tag }) => `${repository.replace(/^docker\.io\/library\//, "")}:${tag}` === name);
}

/** Refuses a download that is not the expected one. */
export function checkDigest(name, bytes, sha256) {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256) throw new Error(`The download of ${name} has the SHA-256 ${actual}, not ${sha256}`);
}

/** Resolves to the archive of a tool, downloaded once. */
async function archive(name, { url, sha256 }, folder) {
  const file = join(folder, `${name}-${sha256.slice(0, 12)}.tar.gz`);
  const kept = await readFile(file).catch(() => undefined);
  if (kept) {
    checkDigest(name, kept, sha256);
    return kept;
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  checkDigest(name, bytes, sha256);
  await writeFile(`${file}.new`, bytes);
  await rename(`${file}.new`, file);
  return bytes;
}

async function inside(name, script, options) {
  const { code, stdout, stderr } = await execIn(name, `set -euo pipefail\n${script}`, options);
  if (code !== 0) {
    const output = `${stderr.trim()}\n${stdout.toString().slice(-3000)}`;
    throw new Error(`The template could not be built (${code}): ${output}`);
  }
  return stdout.toString();
}

// Maven's memory of where each file came from breaks an offline build.
const FORGET_ORIGINS = 'find "$HOME/.m2" -name _remote.repositories -delete';

/**
 * The artifacts that XWiki did not find when it installed the extension under test, from the logs of its jobs, written
 * as `dependency:get` wants them. Its extension manager and Maven do not always pick the same version of a library.
 */
export const missingArtifacts = (logs) => [...new Set(
  [...logs.matchAll(/Could not (?:transfer|find) artifact ([\w.-]+(?::[\w.-]+){3,4}) (?:from|in)\b/g)]
    .map(([, name]) => {
      const [group, artifact, type, ...rest] = name.split(":");
      // A classifier comes before the version.
      return [group, artifact, rest.at(-1), type, ...rest.slice(0, -1)].join(":");
    }))];

/**
 * The libraries, as `group:artifact`, that a range of versions asks for and that the test framework of XWiki does not
 * find offline: it then only knows the versions that Maven lists as local, not those that it downloaded.
 */
export const missingRanges = (output) =>
  [...new Set([...output.matchAll(/No versions available for ([\w.-]+:[\w.-]+):/g)].map(([, name]) => name))];

/** Lists as local the versions of the library `$1:$2` that were downloaded. */
const LIST_VERSIONS = `
  cd "$HOME/.m2/repository/$(echo "$1" | tr . /)/$2"
  {
    echo "<metadata><groupId>$1</groupId><artifactId>$2</artifactId><versioning><versions>"
    find . -name '*.pom' | cut -d / -f 2 | sort -V | sed 's|.*|<version>&</version>|'
    echo "</versions></versioning></metadata>"
  } > maven-metadata-local.xml`;

/** What to say of the sites that the sandbox was refused, `refusals` as takeRefusals() gives them; empty for none. */
export function describeRefused(refusals) {
  // Docker Hub is closed on purpose: the images are loaded from this machine.
  const sites = refusals.filter(({ kind, site }) => kind === "ask" && !/(^|\.)docker\.(io|com):/.test(site))
    .map(({ site }) => site);
  return sites.length > 0 ? `\nIt was refused these sites, which may be the cause: ${sites.join(", ")}. Opening one is `
    + "for you to decide, in `MAVEN_SITES` in factory/lib/policy.mjs." : "";
}

/** The Docker images that a functional test asked for and that the sandbox does not have, from its output. */
export const missingImages = (output) =>
  [...new Set([...output.matchAll(/Can't get Docker image: RemoteDockerImage\(imageName=([^,\s)]+)/g)]
    .map(([, image]) => image))];

// What a build leaves that the next one and the stages must not start from: what it installed, which would hide their
// changes. Maven keeps the file maven-metadata-local.xml beside it.
const CLEAN = `
  rm -rf "$HOME/src" "$HOME/java-version"
  mkdir -p "$HOME/.m2/repository"
  find "$HOME/.m2/repository" -path '*-SNAPSHOT/maven-metadata-local.xml' | while read -r file; do
    rm -rf "$(dirname "$file")"
  done
  ${FORGET_ORIGINS}`;

/** Has the sandbox `name` use the Java that its project is built with. */
export async function chooseJava(name, runner = run) {
  const { code, stdout, stderr } = await execIn(name, 'exec bash -s -- "$1"',
    { args: [CHECKOUT], input: await read("java.sh"), timeout: 600_000 }, runner);
  // Maven says what it could not do in its output.
  if (code !== 0) throw new Error(oneLine(stderr.trim() || stdout.toString().slice(-1000), 500));
}

const JOB_LOGS = `find "${CHECKOUT}" -path "*/data/jobs/status/*" -name log.xml -exec cat {} +`;
const DOWNLOAD = '. "$HOME/env.sh"; mvn -B -ntp -q dependency:get -Dartifact="$1" -Dtransitive=false';

/** Creates the sandbox that a template is made in, has `fill` put things in it, then saves it as `template`. */
async function make(template, from, fill) {
  const name = "factory-template";
  const existing = JSON.parse(await sbx(["ls", "--json"]));
  if (existing.some((sandbox) => sandbox.name === name)) await removeSandbox(name);
  await createSandbox(name, { template: from, web: false });
  try {
    if (!(await checkIsolation(name)).ok) throw new Error("The template's sandbox is not isolated");
    await fill(name);
    await inside(name, CLEAN);
    await sbx(["stop", name]);
    await sbx(["template", "save", name, template], { timeout: 600_000 });
  } finally {
    await removeSandbox(name);
  }
}

/** Builds and saves the common template, with the tools. */
async function buildTools({ root, say }) {
  const downloads = join(root, "downloads");
  await mkdir(downloads, { recursive: true });
  const tools = Object.entries(JSON.parse(await read("tools.json")));
  say("Downloading Java, Maven and Node…");
  const archives = await Promise.all(tools.map(([name, tool]) => archive(name, tool, downloads)));
  await make(await templateName(), undefined, async (name) => {
    for (const [i, [tool]] of tools.entries()) {
      await inside(name, 'mkdir -p "$HOME/tools/$1"; tar xz --strip-components=1 -C "$HOME/tools/$1"',
        { args: [tool], input: archives[i] });
    }
    await inside(name, 'cat > "$HOME/env.sh"', { input: await read("env.sh") });
    await inside(name, 'mkdir -p "$HOME/.m2"; cat > "$HOME/.m2/settings.xml"', { input: await read("settings.xml") });
    // The Testcontainers of older branches would ask Docker for a version of its API that it no longer has.
    await inside(name, 'echo "api.version=1.44" > "$HOME/.docker-java.properties"');
    say("Installing the browser…");
    for (const site of BROWSER_SITES) await allowAccess(name, { site: `${site}:443`, methods: ["GET", "HEAD"] });
    await inside(name, "exec bash -s", { input: await read("browser.sh"), timeout: 600_000 });
  });
}

/** The tests among the `paths` of a repository: how many unit tests, and the functional ones, `{ module, name }`. */
export function testsOf(paths) {
  const functional = paths.flatMap((path) => {
    const [, module, name] = /^(?:(.+)\/)?src\/test\/it\/.*?([^/]+IT)\.java$/.exec(path) ?? [];
    return name ? [{ module: module ?? ".", name }] : [];
  });
  return { unit: paths.filter((path) => /(?:^|\/)src\/test\/java\/.+Tests?\.java$/.test(path)).length, functional };
}

/** The functional test, `{ module, select }`, that downloads the XWiki that all of them run on, if there is one. */
export function firstTest(functional) {
  // A class of a suite is only found through it.
  const suite = functional.find(({ name }) => name === "AllIT");
  const test = functional.find(({ module, name }) => name !== "AllIT" && (!suite || suite.module === module));
  return test && { module: test.module, select: suite ? `AllIT$Nested${test.name}` : test.name };
}

/** More failures than that, and the main branch itself is broken. */
const MOST_LEFT_OUT = 10;

/** The tests of `reports` that failed, as Class#method; one with parameters is left out for all of them. */
export const failuresOf = (reports) => [...new Set(reports.filter(({ state }) => ["failed", "error"].includes(state))
  .map((test) => named({ ...test, method: /^[\w$]*/.exec(test.method)[0] })))];

/** The file that has Surefire leave out `tests`, beside what it leaves out when it has none. */
export const leftOut = (tests) => ["**/*$*", ...tests.map((test) => {
  const [name, method] = test.split("#");
  return `${name.replaceAll(".", "/")}.java${method ? `#${method}` : ""}`;
}), ""].join("\n");

/** The Docker images that the functional tests of earlier templates asked for, kept in `root`. */
export const knownImages = async (root) =>
  JSON.parse(await readFile(join(root, "images.json"), "utf8").catch(() => "[]"));

/**
 * Builds and saves the template of a repository, from its main branch, which `checkout` puts in a folder. A functional
 * test runs once: it downloads the XWiki it tests, which takes minutes. When it cannot pass, only the fixes that need
 * one are affected, so the template is saved all the same.
 */
async function buildFor(repository, { root, say, checkout, images }) {
  const folder = join(root, "template", repository.split("/")[1]);
  await rm(folder, { recursive: true, force: true });
  const url = await checkout(repository, folder);
  const log = `${folder}.log`;
  await writeFile(log, "");
  await make(await templateName(repository), await templateName(), async (name) => {
    say(`Building ${repository}, to keep what its build downloads…`);
    await sendCommits(name, folder, url);
    await chooseJava(name);
    const logged = async (args, reports) => {
      const result = await maven(name, CHECKOUT, args, reports, run);
      await appendFile(log, `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`);
      return result;
    };
    const explain = async (problem) => `${problem}${describeRefused(await takeRefusals(name))}\nLog: ${log}`;
    let problem;
    for (let out = []; ;) {
      const { uncovered, ...built } = await logged(["-Plegacy,quality", "-fae"], "surefire");
      problem = problemWithBuild(built, []);
      const red = failuresOf(built.reports).filter((test) => !out.includes(test));
      if (red.length === 0 && uncovered.length > 0) {
        const modules = uncovered.map(({ module }) => module);
        say(`Without them, these modules lack coverage, which no build there checks for them: ${modules.join(", ")}`);
        await inside(name, 'cat > "$HOME/unmeasured"', { input: `${modules.join("\n")}\n` });
      }
      if (red.length === 0 || out.length + red.length > MOST_LEFT_OUT) break;
      // What needs a site or a network that a sandbox closes fails there whatever the change. The modules that depend
      // on this one were not built, and can have some too.
      out = [...out, ...red];
      say(`These tests fail in a sandbox without any change, so no build there runs them: ${red.join(", ")}`);
      await inside(name, 'cat > "$HOME/left-out"', { input: leftOut(out) });
    }
    if (problem) {
      throw new Error(`The main branch of ${repository} could not be built in a sandbox. ${await explain(problem)}`);
    }
    const files = (await git(folder, ["ls-files"], {}, run)).toString().split("\n");
    const functional = firstTest(testsOf(files).functional);
    if (!functional) return;
    say(`Running ${functional.select}, to download the XWiki it needs…`);
    const known = await knownImages(root);
    const asked = [...new Set([...images, ...known])];
    await sendImages(name, asked);
    // This one downloads XWiki, then always fails on Docker Hub. Anything else is a download that broke.
    for (let attempt = 1, complete = false; !complete && attempt <= 4; attempt += 1) {
      const { output } = await logged(functionalTestArgs(functional, { offline: false }), "failsafe");
      complete = output.includes("registry-1.docker.io");
    }
    // Each try can show one more artifact that XWiki needs and Maven did not download.
    for (let downloaded = []; ;) {
      await inside(name, FORGET_ORIGINS);
      const tested = await logged(functionalTestArgs(functional), "failsafe");
      const wrong = problemWithBuild(tested, []);
      if (!wrong) break;
      const more = missingImages(tested.output).filter((image) => !asked.includes(image));
      if (more.length > 0) {
        say(`Loading the Docker images that it asks for: ${more.join(", ")}…`);
        await sendImages(name, more);
        asked.push(...more);
        known.push(...more);
        await writeFile(join(root, "images.json"), `${JSON.stringify(known, null, 2)}\n`);
        continue;
      }
      const ranges = missingRanges(tested.output).filter((library) => !downloaded.includes(library));
      if (ranges.length > 0) {
        for (const library of ranges) await inside(name, LIST_VERSIONS, { args: library.split(":") });
        downloaded = [...downloaded, ...ranges];
        continue;
      }
      const missing = missingArtifacts(await inside(name, JOB_LOGS))
        .filter((artifact) => !downloaded.includes(artifact));
      if (missing.length === 0) {
        say(`${functional.select} does not pass there, so a fix that needs a functional test may fail. ${
          await explain(wrong)}`);
        break;
      }
      say(`Downloading what XWiki did not find: ${missing.join(", ")}…`);
      for (const artifact of missing) await inside(name, DOWNLOAD, { args: [artifact] });
      downloaded = [...downloaded, ...missing];
    }
    say("Saving…");
  });
}

/** One at a time: a build takes most of a machine's memory. */
let last = Promise.resolve();

/**
 * Builds the template of `repository`, or the common one without it, unless it is there already or `force` asks for a
 * new one. `say` tells the operator what it does, `checkout` puts the main branch of a repository in a folder, and
 * `images` are the Docker images that the functional tests start from. Resolves to its name.
 */
export function ensureTemplate(repository, { force = false, ...options }) {
  const next = last.catch(() => {}).then(async () => {
    const template = await templateName(repository);
    if (!force && await hasTemplate(template)) return template;
    // Another process would use the same sandbox.
    await withLock(async () => {
      if (!repository || !await hasTemplate(await templateName())) await buildTools(options);
      if (repository) await buildFor(repository, options);
    }, options.root, "template.lock").catch((error) => {
      throw error.code === "BUSY" ? new Error("Another factory prepares sandboxes on this machine: try again later")
        : error;
    });
    return template;
  });
  last = next;
  return next;
}
