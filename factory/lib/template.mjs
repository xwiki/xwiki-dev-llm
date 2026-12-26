// The saved sandbox that every stage starts from: Java, Maven, Node, a browser, and a Maven repository already filled
// by a build of each covered extension. No Claude session ever runs in it.
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { allowAccess } from "./access.mjs";
import { checkIsolation } from "./isolation.mjs";
import { CHECKOUT, createSandbox, removeSandbox, sendCommits, sendImages } from "./sandbox.mjs";
import { execIn, run, sbx } from "./sbx.mjs";
import { maven } from "./maven.mjs";
import { functionalTestArgs, problemWithBuild } from "./verify.mjs";

const FILES = ["tools.json", "env.sh", "settings.xml", "browser.sh"];
/** Where the packages of the browser come from. */
const BROWSER_SITES = ["deb.debian.org", "dhi.io", "registry.npmjs.org"];
const read = (file) => readFile(new URL(`../template/${file}`, import.meta.url));

/**
 * The template's name. It changes with what the template is made from, so that a stage cannot start from one
 * made for another configuration.
 */
export async function templateName({ repositories, templateTests = {} }) {
  const hash = createHash("sha256");
  for (const file of FILES) hash.update(await read(file)).update("\0");
  hash.update(JSON.stringify([repositories, templateTests]));
  return `xwiki-factory:${hash.digest("hex").slice(0, 12)}`;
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

// What the builds leave that a stage must not start from: the extensions' own artifacts, which would hide its changes.
const CLEAN = `
  rm -rf "$HOME/src"
  find "$HOME/.m2/repository/org/xwiki/contrib" -type d -name '*-SNAPSHOT' -prune -exec rm -rf {} +
  ${FORGET_ORIGINS}`;

const JOB_LOGS = `find "${CHECKOUT}" -path "*/data/jobs/status/*" -name log.xml -exec cat {} +`;
const DOWNLOAD = '. "$HOME/env.sh"; mvn -B -ntp -q dependency:get -Dartifact="$1" -Dtransitive=false';

/**
 * Builds and saves the template. The functional test of each repository in `templateTests` runs once: it downloads the
 * XWiki it tests, which takes minutes. `checkout` puts a repository's main branch in a folder, and
 * gives its URL.
 */
export async function buildTemplate(config, { root, say, checkout }) {
  const template = await templateName(config);
  const downloads = join(root, "downloads");
  await mkdir(downloads, { recursive: true });
  const tools = Object.entries(JSON.parse(await read("tools.json")));
  say("Downloading Java, Maven and Node…");
  const archives = await Promise.all(tools.map(([name, tool]) => archive(name, tool, downloads)));

  const name = "factory-template";
  const existing = JSON.parse(await sbx(["ls", "--json"]));
  if (existing.some((sandbox) => sandbox.name === name)) await removeSandbox(name);
  await createSandbox(name, { web: false });
  try {
    if (!(await checkIsolation(name)).ok) throw new Error("The template's sandbox is not isolated");
    for (const [i, [tool]] of tools.entries()) {
      await inside(name, 'mkdir -p "$HOME/tools/$1"; tar xz --strip-components=1 -C "$HOME/tools/$1"',
        { args: [tool], input: archives[i] });
    }
    await inside(name, 'cat > "$HOME/env.sh"', { input: await read("env.sh") });
    await inside(name, 'mkdir -p "$HOME/.m2"; cat > "$HOME/.m2/settings.xml"', { input: await read("settings.xml") });
    say("Installing the browser…");
    for (const site of BROWSER_SITES) await allowAccess(name, { site: `${site}:443`, methods: ["GET", "HEAD"] });
    await inside(name, "exec bash -s", { input: await read("browser.sh"), timeout: 600_000 });
    for (const [project, repository] of Object.entries(config.repositories)) {
      say(`Building ${repository} to fill the Maven repository…`);
      const folder = join(root, "template", repository.split("/")[1]);
      await rm(folder, { recursive: true, force: true });
      const url = await checkout(repository, folder);
      await inside(name, 'rm -rf "$HOME/src"');
      await sendCommits(name, folder, url);
      const log = `${folder}.log`;
      await writeFile(log, "");
      const logged = async (args, reports) => {
        const result = await maven(name, CHECKOUT, args, reports, run);
        await appendFile(log, `\n===== mvn ${args.join(" ")} =====\n\n${result.output}`);
        return result;
      };
      const failure = (problem) => `The template could not be built from ${repository}. ${problem}\nLog: ${log}`;
      const build = async (args, reports) => {
        const problem = problemWithBuild(await logged(args, reports), []);
        if (problem) throw new Error(failure(problem));
      };
      await build(["-Plegacy,quality"], "surefire");
      const functional = config.templateTests?.[project];
      if (functional) {
        say(`Running a functional test of ${repository} to download the XWiki it needs…`);
        await sendImages(name, config.images);
        // This one downloads XWiki, then always fails on Docker Hub. Anything else is a download that broke.
        for (let attempt = 1, complete = false; !complete && attempt <= 4; attempt += 1) {
          const { output } = await logged(functionalTestArgs(functional, { offline: false }), "failsafe");
          complete = output.includes("registry-1.docker.io");
        }
        // Each try can show one more artifact that XWiki needs and Maven did not download.
        for (let known = []; ;) {
          await inside(name, FORGET_ORIGINS);
          const problem = problemWithBuild(await logged(functionalTestArgs(functional), "failsafe"), []);
          if (!problem) break;
          const missing = missingArtifacts(await inside(name, JOB_LOGS))
            .filter((artifact) => !known.includes(artifact));
          if (missing.length === 0) throw new Error(failure(problem));
          say(`Downloading what XWiki did not find: ${missing.join(", ")}…`);
          for (const artifact of missing) await inside(name, DOWNLOAD, { args: [artifact] });
          known = [...known, ...missing];
        }
      }
    }
    say("Saving…");
    await inside(name, CLEAN);
    await sbx(["stop", name]);
    await sbx(["template", "save", name, template], { timeout: 600_000 });
  } finally {
    await removeSandbox(name);
  }
  return template;
}
