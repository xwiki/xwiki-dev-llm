// The disk space that the factory takes, and what it gives back: the code of an issue that is over is on GitHub, and is
// only needed again when someone comments the fix.
import { existsSync } from "node:fs";
import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { allRuns, finished, writeJson } from "./record.mjs";
import { readEdits } from "./review.mjs";
import { git } from "./sandbox.mjs";
import { DISK_GB, freeGigabytes } from "./setup.mjs";
import { run } from "./sbx.mjs";

/** The copies of the code in the folder of a run: its own, that of its review, and one for each pull request after. */
const COPY = /^(checkout|review|follow-\d+)$/;

/**
 * Removes the copies of the code from the `folder` of a run that is over. Resolves to `{ head }`, the commit they start
 * from, for bringCode(), or to undefined when GitHub does not have it, so that nothing is lost. What the operator
 * changed in the copy of the review stays, as a patch.
 */
export async function dropCode(folder, runner = run) {
  const checkout = join(folder, "checkout");
  if (!existsSync(checkout)) return undefined;
  const ask = async (...args) => (await git(checkout, args, {}, runner)).toString().trim();
  const head = await ask("rev-parse", "HEAD");
  if (!await ask("branch", "--remotes", "--contains", head)) return undefined;
  const clone = await ask("rev-parse", "--path-format=absolute", "--git-common-dir");
  const review = join(folder, "review");
  if (existsSync(review)) {
    await writeFile(join(folder, "review-last.patch"), (await readEdits(review, Buffer.alloc(0), runner)).patch);
  }
  const copies = (await readdir(folder)).filter((name) => COPY.test(name));
  // Its own is the last one: without it, the others would never be removed.
  for (const name of copies.sort((one, other) => (one === "checkout") - (other === "checkout"))) {
    await rm(join(folder, name), { recursive: true, force: true });
  }
  await git(clone, ["worktree", "prune"], {}, runner);
  return { head };
}

/** Puts the code of `record` back where dropCode() took it, for a run that goes on after its end. */
export async function bringCode({ data, path }, outside, runner = run) {
  const checkout = path("checkout");
  if (!data.code || existsSync(checkout)) return;
  await outside.checkout(data.repository, checkout);
  await git(checkout, ["checkout", "--quiet", "--detach", data.code.head], {}, runner);
}

/** Removes the code of every run of `root` that is over or set aside, and still has it. */
export async function tidyRuns(root, drop = dropCode) {
  for (const name of await allRuns(root)) {
    const folder = join(root, "runs", name);
    const file = join(folder, "run.json");
    const data = await readFile(file, "utf8").then(JSON.parse).catch(() => undefined);
    const written = await stat(file).then(({ mtime }) => mtime.toISOString(), () => undefined);
    // A run that is set aside has the date in its name, and never goes on.
    if (!data || !(name.includes(".") || (finished(data) && data.endedAt)) || !existsSync(join(folder, "checkout"))) {
      continue;
    }
    // One that cannot be tidied does not keep the others.
    const code = await drop(folder).catch(() => undefined);
    // Without the date of its end, a run has that of its file, which changes here.
    if (code) await writeJson(file, { ...data, code, endedAt: data.endedAt ?? data.after?.done ?? written });
  }
}

/** Where Docker Sandboxes keeps its images on a Mac. */
const SANDBOXES = join(homedir(), "Library", "Application Support", "com.docker.sandboxes");

/** What the factory of `root` takes on the disk, and what is free, in gigabytes. */
export async function diskUse(root, { runner = run, free = freeGigabytes, sandboxes = SANDBOXES } = {}) {
  const sizeOf = async (path) => {
    if (!existsSync(path)) return 0;
    const { stdout } = await runner("du", ["-sk", path], { timeout: 120_000 });
    return Number.parseInt(stdout.toString(), 10) / 1024 ** 2 || 0;
  };
  const [all, issues, images, left] = await Promise.all([sizeOf(root), sizeOf(join(root, "runs")), sizeOf(sandboxes),
    free()]);
  return { issues, shared: Math.max(all - issues, 0), images, free: left, needed: DISK_GB };
}
