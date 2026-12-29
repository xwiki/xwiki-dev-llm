// The Node.js that a build asks for. Its Maven plugin downloads it from nodejs.org, which is closed to the sandboxes:
// it is downloaded here, checked, and put where the plugin looks for it first.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { execIn, run } from "./sbx.mjs";

const SITE = "https://nodejs.org/dist";
/** What the archives for the sandboxes end with: they have the processor of this machine. */
const ARCHIVE = `linux-${process.arch}.tar.gz`;

/** The version comes from the pom.xml of a repository, and becomes a part of an address and of a path. */
export function checkVersion(version) {
  if (!/^v\d{1,3}(\.\d{1,3}){2}$/.test(version)) throw new Error("The build asks for a Node.js of no known version");
  return version;
}

async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Resolves to the archive of the Node.js `version`, downloaded once in `folder` and as its own site describes it. */
export async function nodeArchive(version, folder, fetchFrom = read) {
  const file = `node-${checkVersion(version)}-${ARCHIVE}`;
  const kept = await readFile(join(folder, file)).catch(() => undefined);
  if (kept) return kept;
  const [bytes, sums] = await Promise.all([file, "SHASUMS256.txt"]
    .map((one) => fetchFrom(`${SITE}/${version}/${one}`)));
  const expected = sums.toString().split("\n").map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name === file);
  if (createHash("sha256").update(bytes).digest("hex") !== expected?.[0]) {
    throw new Error(`The download of ${file} is not the one that nodejs.org describes`);
  }
  await mkdir(folder, { recursive: true });
  // Two sandboxes can need it at the same time.
  const own = join(folder, `${file}.${randomUUID()}`);
  await writeFile(own, bytes);
  await rename(own, join(folder, file));
  return bytes;
}

const PLAYWRIGHT = new URL("../template/playwright.sh", import.meta.url);

/**
 * Has the sandbox `name` hold the Node.js that the project in its folder `checkout` is built with, if any is, and a
 * browser for the tests of its packages. `folder` keeps the downloads.
 */
export async function giveNode(name, checkout, folder, { runner = run, archive = nodeArchive } = {}) {
  const asked = await execIn(name, `
    . "$HOME/env.sh"
    cd "$1"
    git grep -qE "frontend-maven-plugin|<packaging>webjar-node<" -- "*pom.xml" || exit 0
    version="$(mvn -B -ntp -q -N -DforceStdout help:evaluate -Dexpression=node.version </dev/null | tail -n 1)"
    plain="\${version#v}"
    [ -f "$HOME/.m2/repository/com/github/eirslett/node/$plain/node-$plain-${ARCHIVE}" ] || echo "$version"`,
  { args: [checkout], timeout: 300_000 }, runner);
  if (asked.code !== 0) throw new Error(`The Node.js of the build is not known: ${asked.stderr.trim()}`);
  const browser = await execIn(name, 'exec bash -s -- "$1"',
    { args: [checkout], input: await readFile(PLAYWRIGHT), timeout: 300_000 }, runner);
  if (browser.code !== 0) throw new Error(`Its JavaScript tests have no browser: ${browser.stderr.trim()}`);
  const version = asked.stdout.toString().trim();
  // A project can set the version in the module that uses it: its build then says what it misses.
  if (!version || version.startsWith("null")) return;
  const input = await archive(checkVersion(version), folder);
  const { code, stderr } = await execIn(name, `
    folder="$HOME/.m2/repository/com/github/eirslett/node/$1"
    mkdir -p "$folder"
    cat > "$folder/node-$1-${ARCHIVE}"`, { args: [version.slice(1)], input, timeout: 300_000 }, runner);
  if (code !== 0) throw new Error(`Node.js ${version} could not be put in the sandbox: ${stderr.trim()}`);
}
