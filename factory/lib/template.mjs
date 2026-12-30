// The saved sandboxes that the stages start from. A common one has Java, Maven, Node and a browser. That of a
// repository adds what its build downloads, and the XWiki that its functional tests run on. No Claude session ever runs
// in them.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { allowAccess, takeRefusals } from "./access.mjs";
import { knownImages, missingImages, rememberImages } from "./images.mjs";
import { checkIsolation } from "./isolation.mjs";
import { factoryRoot, withLock } from "./record.mjs";
import { CHECKOUT, createSandbox, git, imagesFor, removeSandbox, sendCommits, sendImages } from "./sandbox.mjs";
import { execIn, run, sbx } from "./sbx.mjs";
import { maven, named } from "./maven.mjs";
import { FORGET_ORIGINS, giveDownloads, withDownloads } from "./offline.mjs";
import { hasPom, only } from "./modules.mjs";
import { giveNode } from "./node.mjs";
import { oneLine } from "./text.mjs";
import { functionalTestArgs, problemWithBuild } from "./verify.mjs";

const FILES = ["tools.json", "env.sh", "java.sh", "settings.xml", "browser.sh"];
/** Where the packages of the browser come from. */
const BROWSER_SITES = ["deb.debian.org", "dhi.io", "registry.npmjs.org"];
const read = (file) => readFile(new URL(`../template/${file}`, import.meta.url));

/** What differs from `tools.json`, which is for ARM, on a machine whose processor is `arch`; empty for ARM. */
async function otherTools(arch) {
  if (arch === "arm64") return "";
  return read(`tools.${arch}.json`).catch(() => {
    throw new Error(`The factory has no Java and no Node for the processor of this machine (${arch})`);
  });
}

/** The tools to download, by name, for a machine whose processor is `arch`. */
export const toolsFor = async (arch = process.arch) =>
  ({ ...JSON.parse(await read("tools.json")), ...JSON.parse(await otherTools(arch) || "{}") });

/**
 * The name of the template of `repository`, or of the common one without it. It changes with what the template is made
 * from, so that a stage cannot start from one made otherwise.
 */
export async function templateName(repository, arch = process.arch) {
  const hash = createHash("sha256");
  for (const file of FILES) hash.update(await read(file)).update("\0");
  hash.update(await otherTools(arch));
  if (repository) hash.update(repository);
  return `xwiki-factory:${repository ? `${repository.split("/")[1].toLowerCase()}-` : ""}${
    hash.digest("hex").slice(0, 12)}`;
}

async function findTemplate(name, runner) {
  const templates = JSON.parse(await sbx(["template", "ls", "--json"], {}, runner)) ?? [];
  return templates.find(({ repository, tag }) => `${repository.replace(/^docker\.io\/library\//, "")}:${tag}` === name);
}

/**
 * Removes the templates that nothing renewed for twice their time: no run used them. One that could not be made again
 * stays, as it still serves. Resolves to their names.
 */
export function dropTemplates(root, runner) {
  // One that is needed now waits for the end of this, instead of failing on the lock.
  const next = last.catch(() => {}).then(() => withLock(() => dropOld(root, runner), root, "template.lock"));
  last = next;
  return next;
}

async function dropOld(root, runner) {
  const templates = JSON.parse(await sbx(["template", "ls", "--json"], {}, runner)) ?? [];
  const common = await templateName();
  const names = templates.filter(({ created_at: date }) => daysSince(date) > 2 * MOST_DAYS)
    .map(({ repository, tag }) => `${repository.replace(/^docker\.io\/library\//, "")}:${tag}`)
    .filter((name) => name.startsWith("xwiki-factory:") && name !== common && !existsSync(failureOf(name, root)));
  for (const name of names) await sbx(["template", "rm", name], {}, runner);
  return names;
}

export const hasTemplate = async (name, runner) => Boolean(await findTemplate(name, runner));

/** How many days the template of a repository serves: each test downloads more and more of what its branch now uses. */
const MOST_DAYS = 14;
const daysSince = (date) => (Date.now() - new Date(date)) / 86_400_000;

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
/** What to say of the sites that the sandbox was refused, `refusals` as takeRefusals() gives them; empty for none. */
export function describeRefused(refusals) {
  // Docker Hub is closed on purpose: the images are loaded from this machine.
  const sites = refusals.filter(({ kind, site }) => kind === "ask" && !/(^|\.)docker\.(io|com):/.test(site))
    .map(({ site }) => site);
  return sites.length > 0 ? `\nIt was refused these sites, which may be the cause: ${sites.join(", ")}. Opening one is `
    + "for you to decide, in `MAVEN_SITES` in factory/lib/policy.mjs." : "";
}

/** Removes what a build installed: Maven keeps the file maven-metadata-local.xml beside it. */
const FORGET_BUILT = `
  find "$HOME/.m2/repository" -path '*-SNAPSHOT/maven-metadata-local.xml' | while read -r file; do
    rm -rf "$(dirname "$file")"
  done`;

// What a build leaves that the next one and the stages must not start from, as what it installed would hide their
// changes. The history of the repository stays, as it can be big: sendCommits() starts from it.
const CLEAN = `
  if [ -d "${CHECKOUT}/.git" ]; then
    rm -rf "$HOME/history"
    mv "${CHECKOUT}/.git" "$HOME/history"
    git --git-dir="$HOME/history" update-ref --no-deref HEAD "$(git --git-dir="$HOME/history" rev-parse HEAD)"
    git --git-dir="$HOME/history" branch --quiet -D factory
  fi
  rm -rf "$HOME/src" "$HOME/java-version"
  mkdir -p "$HOME/.m2/repository"
  ${FORGET_BUILT}
  ${FORGET_ORIGINS}`;

/**
 * Has the sandbox `name` use the Java that its project is built with. The answer is in a parent `pom.xml`, which Maven
 * may have to download: it is asked `tries` times, `pause` ms apart, as a download can fail once.
 */
export async function chooseJava(name, runner = run, { tries = 3, pause = 10_000 } = {}) {
  const { code, stdout, stderr } = await execIn(name, 'exec bash -s -- "$1"',
    { args: [CHECKOUT], input: await read("java.sh"), timeout: 600_000 }, runner);
  if (code === 0) return;
  // Java says at each start which options it was given.
  const said = stderr.replace(/^Picked up .*\n?/gm, "").trim();
  if (tries > 1 && !said.includes("The sandbox has no Java")) {
    await setTimeout(pause);
    return chooseJava(name, runner, { tries: tries - 1, pause });
  }
  // Maven says what it could not do in its output.
  throw new Error(oneLine(said || stdout.toString().slice(-1000), 500));
}

/** What a session is told of the builds, in `~/build.md`: whether the modules of the repository are built `alone`. */
export async function sayHowToBuild(name, alone, runner = run) {
  const { code, stderr } = await execIn(name, 'cat > "$HOME/build.md"',
    { input: await read(alone ? "build-alone.md" : "build.md") }, runner);
  if (code !== 0) throw new Error(`The sandbox ${name} could not be told how to build: ${stderr.trim()}`);
}

/** Has the sandbox `name` hold `~/start-xwiki.sh`, which starts an XWiki of any version. */
export async function giveXWiki(name, runner = run) {
  const { code, stderr } = await execIn(name, 'cat > "$HOME/start-xwiki.sh"', { input: await read("start-xwiki.sh") },
    runner);
  if (code !== 0) throw new Error(`The sandbox ${name} did not get what starts XWiki: ${stderr.trim()}`);
}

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
  const tools = Object.entries(await toolsFor());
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
    // What several tests share runs none.
    return name && !name.startsWith("Abstract") ? [{ module: module ?? ".", name }] : [];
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

/**
 * Builds and saves the template of a repository, from its main branch, which `checkout` puts in a folder. A functional
 * test runs once: it downloads the XWiki it tests, which takes minutes. When it cannot pass, only the fixes that need
 * one are affected, so the template is saved all the same, unless it `renews` one. Of a `large` repository, only its
 * `modules` are built, and its `functionalTest` runs.
 */
async function buildFor(repository, { root, say, checkout, images, large, renews }) {
  const alone = Boolean(large);
  const folder = join(root, "template", repository.split("/")[1]);
  await rm(folder, { recursive: true, force: true });
  const url = await checkout(repository, folder);
  if (!await hasPom(folder)) {
    throw new Error(`${repository} has no pom.xml at its root, and the factory only builds with Maven.`);
  }
  const log = `${folder}.log`;
  await writeFile(log, "");
  await make(await templateName(repository), await templateName(), async (name) => {
    say(`Building ${repository}, to keep what its build downloads…`);
    await sendCommits(name, folder, url);
    await chooseJava(name);
    await giveNode(name, CHECKOUT, join(root, "downloads"));
    const logged = async (args, reports) => {
      const result = await maven(name, CHECKOUT, args, reports, run);
      await appendFile(log, `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`);
      return result;
    };
    const explain = async (problem) => `${problem}${describeRefused(await takeRefusals(name))}\nLog: ${log}`;
    let problem;
    const lacking = [];
    for (let out = []; ;) {
      const { uncovered, ...built } = await logged(
        ["-Plegacy,quality", "-fae", ...large ? only(large.modules, true) : []], "surefire");
      // An extension that only has wiki pages can have no unit test.
      problem = problemWithBuild(built, [], true);
      const red = failuresOf(built.reports).filter((test) => !out.includes(test));
      if (red.length === 0 && uncovered.length > 0) {
        lacking.push(...uncovered.map(({ module }) => module));
        const when = out.length > 0 ? "Without them" : "On the main branch itself";
        say(`${when}, these modules lack coverage, so no build there checks it for them: ${lacking.join(", ")}`);
        await inside(name, 'cat > "$HOME/unmeasured"', { input: `${lacking.join("\n")}\n` });
        // It stopped at the first ones: those that depend on them were not built.
        if (problem) continue;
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
    const functional = large?.functionalTest ?? firstTest(testsOf(files).functional);
    if (!functional) return;
    say(`Running ${functional.select}, to download the XWiki it needs…`);
    // The checks of a fix do not build these modules, unless it changes them: the published ones must be there.
    if (alone) await inside(name, FORGET_BUILT);
    const asked = [...new Set([...imagesFor(images), ...await knownImages(root)])];
    await sendImages(name, asked);
    const load = async (images) => {
      say(`Loading the Docker images that it asks for: ${images.join(", ")}…`);
      await sendImages(name, images);
      asked.push(...images);
      await rememberImages(images, root);
    };
    const missingIn = (output) => missingImages(output).filter((image) => !asked.includes(image));
    // This one downloads XWiki, then always fails on Docker Hub. Anything else is a download that broke.
    for (let attempt = 1, complete = false; !complete && attempt <= 4; attempt += 1) {
      const { output } = await logged(functionalTestArgs(functional, { offline: false, alone }), "failsafe");
      complete = output.includes("registry-1.docker.io");
      // Testcontainers asks for minutes before it gives up on one: the next build must not wait for it again.
      const more = missingIn(output);
      if (more.length > 0) await load(more);
    }
    await giveDownloads(name);
    const tested = await withDownloads({ name, say, build: () => logged(functionalTestArgs(functional, { alone }),
      "failsafe"), also: async ({ output }) => {
      const more = missingIn(output);
      if (more.length > 0) await load(more);
      return more.length > 0;
    } }, run);
    const wrong = problemWithBuild(tested, []);
    if (wrong && renews) throw new Error(`${functional.select} does not pass there. ${await explain(wrong)}`);
    if (wrong) {
      say(`${functional.select} does not pass there, so a fix that needs a functional test may fail. ${
        await explain(wrong)}`);
    }
    say("Saving…");
  });
}

/** One at a time: a build takes most of a machine's memory. */
let last = Promise.resolve();
/** The file that tells, by its date, when the template last could not be made again. */
const failureOf = (template, root = factoryRoot()) => join(root, "renewals", template.replace(":", "-"));

/**
 * Builds the template of `repository`, or the common one without it, unless it is there already or `force` asks for a
 * new one. `say` tells the operator what it does, `checkout` puts the main branch of a repository in a folder, and
 * `images` are the Docker images that the functional tests start from. `large` is for a repository too big to be built
 * whole. The one of a repository is made again after two weeks, and still serves when that fails, for two more.
 * Resolves to its name.
 */
export function ensureTemplate(repository, { force = false, find = findTemplate, build = buildFor, ...options }) {
  const next = last.catch(() => {}).then(async () => {
    const template = await templateName(repository);
    const found = await find(template);
    const days = found && repository ? Math.floor(daysSince(found.created_at)) : 0;
    const failure = failureOf(template, options.root);
    const failed = await stat(failure).catch(() => undefined);
    const isOld = !force && days >= MOST_DAYS && !(failed && daysSince(failed.mtime) < MOST_DAYS);
    if (!force && found && !isOld) return template;
    if (isOld) {
      options.say(`The prepared sandbox of ${repository} is ${days} days old, making it again…`);
    }
    // Another process would use the same sandbox.
    await withLock(async () => {
      if (!repository || !await find(await templateName())) await buildTools(options);
      if (repository) await build(repository, { ...options, renews: isOld });
    }, options.root, "template.lock").catch(async (error) => {
      if (isOld) {
        // Another factory may be making it.
        if (error.code !== "BUSY") {
          // It is only tried again sooner when that cannot be written.
          await mkdir(dirname(failure), { recursive: true })
            .then(() => writeFile(failure, `${error.message}\n`)).catch(() => {});
        }
        options.say(`It could not be made again, so the old one still serves: ${oneLine(error.message)}`);
        return;
      }
      throw error.code === "BUSY" ? new Error("Another factory prepares sandboxes on this machine: try again later")
        : error;
    });
    return template;
  });
  last = next;
  return next;
}
