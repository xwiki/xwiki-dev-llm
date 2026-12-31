// The Docker images that the functional tests start from. Docker Hub is closed in a sandbox: they come from this
// machine.
import { randomUUID } from "node:crypto";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { factoryRoot } from "./record.mjs";
import { sendImages } from "./sandbox.mjs";
import { execIn, run } from "./sbx.mjs";

const XWIKI = /^https:\/\/github\.com\/xwiki\//;

/** The Docker images that a functional test asked for and that the sandbox does not have, from its output. */
export const missingImages = (output) => [...new Set([
  ...output.matchAll(/Can't get Docker image: RemoteDockerImage\(imageName=([^,\s)]+)/g),
  ...output.matchAll(/failed to resolve reference \\?"docker\.io\/(?:library\/)?([^"\\]+)/g),
].map(([, image]) => image))];

/** The Docker images that functional tests asked for, beside those of `config.json`, kept in `root`. */
export const knownImages = async (root = factoryRoot()) =>
  JSON.parse(await readFile(join(root, "images.json"), "utf8").catch(() => "[]"));

/** The names of the browsers' images that the test framework of XWiki in the sandbox `name` can ask for. */
export async function browsersIn(name, runner = run) {
  const { stdout } = await execIn(name, `
    for jar in "$HOME"/.m2/repository/org/xwiki/platform/xwiki-platform-test-docker/*/*.jar; do
      unzip -p "$jar" '*.class' | grep -aoE '[a-z]+/standalone-[a-z]+' || true
    done | sort -u`, {}, runner);
  return stdout.toString().split("\n").filter(Boolean);
}

/**
 * Those of `images` that the tests of a sandbox can ask for: each version of XWiki has its browsers, of 2 GB each, and
 * `browsers` names them. All are kept when it names none.
 */
export const neededImages = (images, browsers) => images.filter((image) => {
  const [browser] = /[a-z]+\/standalone-[a-z]+/.exec(image) ?? [];
  return !browser || browsers.length === 0 || browsers.includes(browser);
});

/** Adds `images` to those that every sandbox with a functional test gets. */
export async function rememberImages(images, root = factoryRoot()) {
  const all = [...new Set([...await knownImages(root), ...images])];
  const file = join(root, "images.json");
  // Several runs can write it: the last one wins, and what is lost is asked for again.
  const own = `${file}.${randomUUID()}`;
  await writeFile(own, `${JSON.stringify(all, null, 2)}\n`);
  await rename(own, file);
}

/**
 * Whether Java code of the main branch of a repository of XWiki names `image`, in the copies kept on this machine in
 * `root`. Those of contributed extensions do not count: every sandbox then gets the image.
 */
export async function isNamedByXWiki(image, root = factoryRoot(), runner = run) {
  const folder = join(root, "repositories");
  for (const repository of await readdir(folder).catch(() => [])) {
    const git = (...args) => runner("git", ["-C", join(folder, repository), ...args], {});
    const { stdout } = await git("remote", "get-url", "origin");
    if (!XWIKI.test(stdout.toString().trim())) continue;
    const { code } = await git("grep", "--quiet", "--fixed-strings", "-e", `"${image}"`, "refs/remotes/origin/HEAD",
      "--", "*.java");
    if (code === 0) return true;
  }
  return false;
}

/**
 * Loads in the sandbox `name` the images that a functional test did not find, from its `output`: those that the main
 * branch of XWiki names, and those that the sandbox has in another version, as XWiki moved to a new version of its
 * test framework. A change under test cannot bring any other, which is for the operator to allow. Resolves to those
 * loaded, none when one cannot be downloaded: the test then says what it misses.
 */
export async function loadMissing(name, output, runner = run,
  { send = sendImages, remember = rememberImages, isNamed = isNamedByXWiki } = {}) {
  const missing = missingImages(output);
  if (missing.length === 0) return [];
  const { stdout } = await execIn(name, "docker images --format '{{.Repository}}:{{.Tag}}'", {}, runner);
  const there = stdout.toString().split("\n");
  const nameOf = (image) => image.replace(/:[^/]*$/, "");
  // One asked for by its digest is not listed as such, so nothing would tell that it was loaded.
  const images = [];
  for (const image of missing.filter((one) => !one.includes("@") && !there.includes(one))) {
    if (there.some((other) => nameOf(other) === nameOf(image)) || await isNamed(image)) images.push(image);
  }
  if (images.length === 0) return [];
  try {
    await send(name, images);
  } catch {
    return [];
  }
  await remember(images);
  return images;
}
