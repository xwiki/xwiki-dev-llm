// The run record: a folder per run holding `run.json` and what each stage left. It alone is enough to go on
// after a stop, so `run.json` is always a complete, readable file.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { workRoot } from "../../xwiki/scripts/state-dir.mjs";

/** Writes `data` in `file` at once: a stop in the middle leaves the file as it was. */
export function writeJson(file, data) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const written = (writing.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await writeFile(`${file}.new`, text);
    await rename(`${file}.new`, file);
  });
  writing.set(file, written);
  return written.finally(() => {
    if (writing.get(file) === written) writing.delete(file);
  });
}
// The last write of each file: two at once would take the new file of each other.
const writing = new Map();

const KEY = /^[A-Z][A-Z0-9]*-[1-9]\d*$/;

/** Everything the factory keeps on this machine. */
export const factoryRoot = () => join(workRoot(), "xwiki-dev-llm", "factory");

export function checkKey(key) {
  if (!KEY.test(key)) throw new Error(`Not an issue key: ${key}`);
  return key;
}

/** Checks the name of the folder of a run: its key, and when it was set aside, if it was. Resolves to the name. */
export function checkRun(name) {
  checkKey(name.replace(/\.[\dTZ-]+$/, ""));
  return name;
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
    /** One at a time: what looks at the forum from time to time saves too, whatever the run does. */
    save: () => writeJson(file, data),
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

/** When the process `pid` started, in milliseconds; undefined when that is not known. */
const startOf = (pid) => new Promise((resolve) => {
  execFile("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => {
    resolve(error ? undefined : Date.parse(stdout.trim()) || undefined);
  });
});
/** More than what the clock of the machine and the date of a file can differ by. */
const MARGIN_MS = 60_000;

/** Whether the process `pid` still holds the lock `file`: another program can get its number once it has ended. */
const holds = async (pid, file) => {
  // 0 is an unreadable one: for kill, it means this process and its group.
  if (!pid) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code !== "EPERM") return false;
  }
  const [start, written] = await Promise.all([startOf(pid),
    stat(file).then(({ mtimeMs }) => mtimeMs, () => undefined)]);
  return !(start > written + MARGIN_MS);
};

/** The process in a lock; undefined when the lock is gone. */
const holderOf = (file) => readFile(file, "utf8").then(Number, () => undefined);

/** Puts the lock `mine` in place as `file`. Resolves to false when there is one already. */
const put = (mine, file) => link(mine, file).then(() => true, (error) => {
  if (error.code === "EEXIST") return false;
  throw error;
});

/**
 * Removes the lock of a process that is dead. One at a time does it, and looks again first: the lock that it read may
 * have been replaced by one in use.
 */
async function clearDead(file, mine) {
  const clearing = `${file}.clearing`;
  if (!await put(mine, clearing)) {
    const holder = await holderOf(clearing);
    // Killed right there.
    if (holder !== undefined && !await holds(holder, clearing)) await rm(clearing, { force: true });
    return;
  }
  try {
    const holder = await holderOf(file);
    if (holder !== undefined && !await holds(holder, file)) await rm(file, { force: true });
  } finally {
    await rm(clearing, { force: true });
  }
}

/**
 * Runs `action` while holding the factory's lock: one run works at a time on a machine. `name` is the lock's file; a
 * run also has its own. Rejects with the code "BUSY" when another process holds it.
 */
export async function withLock(action, root = factoryRoot(), name = "lock") {
  const file = join(root, name);
  await mkdir(dirname(file), { recursive: true });
  // The lock appears with its process in it: an empty one would pass for one that a killed run left.
  const mine = `${file}.${randomUUID()}`;
  await writeFile(mine, String(process.pid));
  try {
    for (let attempt = 0; !await put(mine, file); attempt += 1) {
      const holder = await holderOf(file);
      if (attempt > 0 || (holder !== undefined && await holds(holder, file))) {
        throw Object.assign(new Error(`Another factory run is under way (process ${holder ?? "unknown"})`),
          { code: "BUSY" });
      }
      if (holder !== undefined) await clearDead(file, mine);
    }
  } finally {
    await rm(mine, { force: true });
  }
  try {
    return await action();
  } finally {
    await rm(file, { force: true });
  }
}

/** The keys of the runs kept in `root`, without those that were set aside. */
export const keptRuns = async (root) => (await allRuns(root)).filter((name) => !name.includes("."));

/** The same, with those that were set aside, by the name of their folder. */
export async function allRuns(root) {
  const names = await readdir(join(root, "runs")).catch(() => []);
  return names.filter((name) => {
    try {
      return existsSync(join(root, "runs", checkRun(name), "run.json"));
    } catch {
      return false;
    }
  }).sort();
}

/** The answers of a `forum` topic that came since the operator chose to wait for them. */
export const newAnswers = ({ answers, waits }) => answers.filter(({ number }) => number > (waits?.last ?? 0));

/**
 * Whether nothing is to do before someone answers on the forum, or until it lasted for too long. Nobody can answer a
 * topic that a moderator must approve first.
 */
export const isWaiting = (forum, now) =>
  Boolean(forum?.held || (forum?.waits && newAnswers(forum).length === 0 && now < Date.parse(forum.waits.until)));

/**
 * The kept runs, each with whether it is over, and whether the factory started it and the operator did not decide: on
 * an `easy` one, whose number they chose, they do when they agree to its pull request. One is `elsewhere` while it
 * waits for answers on the forum, or for the review of someone whom the operator asked.
 */
const statesOf = async (root) => Promise.all((await keptRuns(root)).map(async (name) => {
  const file = join(root, "runs", name, "run.json");
  const { outcome, publish, proposed, after, forum, asked } = await readFile(file, "utf8").then(JSON.parse)
    .catch(() => ({}));
  return { name, over: outcome?.state === "refused" || Boolean(publish?.ended), easy: proposed === "easy",
    elsewhere: isWaiting(forum, Date.now()) || Boolean(asked?.waits && publish?.url),
    ending: publish?.ended === "merged" && !after?.done,
    open: Boolean(proposed) && (!outcome || (proposed === "easy" && !publish?.url)) };
}));

/** The issues that the factory proposed by itself and that the operator did not decide on. */
export const undecided = async (root = factoryRoot()) =>
  (await statesOf(root)).filter(({ open, easy }) => open && !easy).map(({ name }) => name);

/**
 * Why no run can start on `key`: as many issues as `most` are under way, and each one takes the operator's attention
 * until it is merged, unless it waits for someone else. Undefined when it can, or when it is under way itself, what
 * comes after its merge included. One that the factory proposed counts once the operator accepts it, which they are
 * about to do when `accepting`. With `restart`, a merged one starts afresh, as a new one.
 */
export async function tooMany(key, most, root = factoryRoot(), { accepting = false, restart = false } = {}) {
  if (!most) return undefined;
  const states = await statesOf(root);
  const own = states.find(({ name }) => name === key);
  if (own?.elsewhere || (own?.ending && !restart) || (own?.open && !accepting)) return undefined;
  const going = states.filter(({ over, open, elsewhere }) => !over && !open && !elsewhere).map(({ name }) => name);
  return going.length < most || going.includes(key) ? undefined
    : `${going.length} issues are under way (${going.join(", ")}), the most that the factory takes at once. Get one `
      + "merged, or take it off the board, before you start another.";
}

/** Whether nothing is left to do on a run, from its record. */
export const finished = ({ outcome, publish, after }) =>
  outcome?.state === "refused" || publish?.ended === "closed" || Boolean(after?.done);

/** Adds to the time that the operator spent on the run: at most `most` at once, as they may have left the screen. */
export function countTime(data, ms, most) {
  if (ms > 0) data.operatorMs = (data.operatorMs ?? 0) + Math.min(ms, most);
}
