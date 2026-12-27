// The Docker images that the functional tests start from. Docker Hub is closed in a sandbox: they come from this
// machine.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { factoryRoot } from "./record.mjs";
import { sendImages } from "./sandbox.mjs";
import { execIn, run } from "./sbx.mjs";

/** The Docker images that a functional test asked for and that the sandbox does not have, from its output. */
export const missingImages = (output) => [...new Set([
  ...output.matchAll(/Can't get Docker image: RemoteDockerImage\(imageName=([^,\s)]+)/g),
  ...output.matchAll(/failed to resolve reference \\?"docker\.io\/(?:library\/)?([^"\\]+)/g),
].map(([, image]) => image))];

/** The Docker images that functional tests asked for, beside those of `config.json`, kept in `root`. */
export const knownImages = async (root = factoryRoot()) =>
  JSON.parse(await readFile(join(root, "images.json"), "utf8").catch(() => "[]"));

/** Adds `images` to those that every sandbox with a functional test gets. */
export async function rememberImages(images, root = factoryRoot()) {
  const all = [...new Set([...await knownImages(root), ...images])];
  await writeFile(join(root, "images.json"), `${JSON.stringify(all, null, 2)}\n`);
}

/**
 * Loads in the sandbox `name` the images that a functional test did not find, from its `output`, when it has another
 * version of each: XWiki moved to a new version of its test framework. Any other image is for the operator to allow,
 * as a change under test can ask for one. Resolves to those loaded.
 */
export async function loadNewVersions(
  name, output, runner = run, { send = sendImages, remember = rememberImages } = {}) {
  const missing = missingImages(output);
  if (missing.length === 0) return [];
  const { stdout } = await execIn(name, "docker images --format '{{.Repository}}:{{.Tag}}'", {}, runner);
  const there = stdout.toString().split("\n");
  const nameOf = (image) => image.replace(/[:@][^/]*$/, "");
  const images = missing.filter((image) => !there.includes(image)
    && there.some((other) => nameOf(other) === nameOf(image)));
  if (images.length > 0) {
    await send(name, images);
    await remember(images);
  }
  return images;
}
