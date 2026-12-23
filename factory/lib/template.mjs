// The saved sandbox that every stage starts from: Java, Maven, Node, and a Maven repository already filled by a
// build of each covered extension. No Claude session ever runs in it.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkIsolation } from "./isolation.mjs";
import { createSandbox, removeSandbox, sendCommits } from "./sandbox.mjs";
import { execIn, sbx } from "./sbx.mjs";

const FILES = ["tools.json", "env.sh", "settings.xml"];
const read = (file) => readFile(new URL(`../template/${file}`, import.meta.url));

/**
 * The template's name. It changes with what the template is made from, so that a stage cannot start from one
 * made for another configuration.
 */
export async function templateName({ repositories }) {
  const hash = createHash("sha256");
  for (const file of FILES) hash.update(await read(file)).update("\0");
  hash.update(JSON.stringify(Object.values(repositories).sort()));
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
}

// What the builds leave that a stage must not start from: the extensions' own artifacts, which would hide a
// stage's changes, and Maven's memory of where each file came from, which breaks an offline build.
const CLEAN = `
  rm -rf "$HOME/src"
  find "$HOME/.m2/repository/org/xwiki/contrib" -type d -name '*-SNAPSHOT' -prune -exec rm -rf {} +
  find "$HOME/.m2" -name _remote.repositories -delete`;

/** Builds and saves the template. `checkout` puts a repository's main branch in a folder, and gives its URL. */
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
  await createSandbox(name);
  try {
    if (!(await checkIsolation(name)).ok) throw new Error("The template's sandbox is not isolated");
    for (const [i, [tool]] of tools.entries()) {
      await inside(name, 'mkdir -p "$HOME/tools/$1"; tar xz --strip-components=1 -C "$HOME/tools/$1"',
        { args: [tool], input: archives[i] });
    }
    await inside(name, 'cat > "$HOME/env.sh"', { input: await read("env.sh") });
    await inside(name, 'mkdir -p "$HOME/.m2"; cat > "$HOME/.m2/settings.xml"', { input: await read("settings.xml") });
    for (const repository of Object.values(config.repositories)) {
      say(`Building ${repository} to fill the Maven repository…`);
      const folder = join(root, "template", repository.split("/")[1]);
      await rm(folder, { recursive: true, force: true });
      const url = await checkout(repository, folder);
      await inside(name, 'rm -rf "$HOME/src"');
      await sendCommits(name, folder, url);
      await inside(name, `
        . "$HOME/env.sh"
        cd "$HOME/src/project"
        mvn clean install -B -ntp -Plegacy,quality`, { timeout: 1_200_000 });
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
