// The run record: a folder per run holding `run.json` and what each stage left. It alone is enough to go on
// after a stop, so `run.json` is always a complete, readable file.
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { workRoot } from "../../xwiki/scripts/state-dir.mjs";

const KEY = /^[A-Z][A-Z0-9]*-[1-9]\d*$/;

/** Everything the factory keeps on this machine. */
export const factoryRoot = () => join(workRoot(), "xwiki-dev-llm", "factory");

export function checkKey(key) {
  if (!KEY.test(key)) throw new Error(`Not an issue key: ${key}`);
  return key;
}

/** Opens the record of the run on `key`, new when there is none. */
export async function openRecord(key, root = factoryRoot()) {
  const folder = join(root, "runs", checkKey(key));
  await mkdir(folder, { recursive: true });
  const file = join(folder, "run.json");
  const text = await readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const data = text === undefined
    ? { key, started: new Date().toISOString(), costUsd: 0, activeMs: 0, allowed: [], refused: [], stages: {} }
    : JSON.parse(text);
  return {
    folder,
    data,
    path: (...names) => join(folder, ...names),
    async save() {
      await writeFile(`${file}.new`, `${JSON.stringify(data, null, 2)}\n`);
      await rename(`${file}.new`, file);
    },
  };
}

/** Sets the record of `key` aside, so that the next run starts afresh. Resolves to its new place, if any. */
export async function archiveRecord(key, root = factoryRoot(), now = new Date()) {
  const target = join(root, "runs", `${checkKey(key)}.${now.toISOString().replace(/[:.]/g, "-")}`);
  for (let i = 1; ; i += 1) {
    const free = i === 1 ? target : `${target}-${i}`;
    try {
      await rename(join(root, "runs", key), free);
      return free;
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      // Another one was set aside at the same moment.
      if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
    }
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/**
 * Runs `action` while holding the factory's lock: one run works at a time on a machine. `name` is the lock's file; a
 * run also has its own. Rejects with the code "BUSY" when another process holds it.
 */
export async function withLock(action, root = factoryRoot(), name = "lock") {
  const file = join(root, name);
  await mkdir(dirname(file), { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    try {
      const handle = await open(file, "wx");
      await handle.writeFile(String(process.pid));
      await handle.close();
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const pid = Number(await readFile(file, "utf8").catch(() => ""));
      if (attempt > 0 || (pid && alive(pid))) {
        throw Object.assign(new Error(`Another factory run is under way (process ${pid})`), { code: "BUSY" });
      }
      await rm(file, { force: true });
    }
  }
  try {
    return await action();
  } finally {
    await rm(file, { force: true });
  }
}
