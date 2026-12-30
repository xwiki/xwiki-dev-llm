// The restart of the factory without losing what works: it starts nothing new, waits until nothing is at work, and then
// comes back with the newest version. The process that started it does the last part: see factory.mjs.
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";

/** The exit code that asks to be started again. */
export const RESTART = 75;
const HERE = fileURLToPath(new URL("..", import.meta.url));

/**
 * How many changes of the factory, or of the plugin that its sessions use, `origin` has and this checkout has not. None
 * in a checkout that someone works in: on another branch, or with commits of its own.
 */
export async function countNewer(folder = HERE, runner = run) {
  const text = async (...args) => (await git(folder, args, { timeout: 60_000 }, runner)).toString().trim();
  if (!["", "master"].includes(await text("branch", "--show-current"))) return 0;
  await text("fetch", "--quiet", "origin", "master");
  if (await text("rev-list", "--count", "origin/master..HEAD") !== "0") return 0;
  return Number(await text("rev-list", "--count", "HEAD..origin/master", "--", ":/factory", ":/xwiki"));
}

/** Brings this checkout to the newest version. Resolves to whether it changed. */
export async function bringUpToDate(folder = HERE, runner = run) {
  if (await countNewer(folder, runner) === 0) return false;
  await git(folder, ["merge", "--quiet", "--ff-only", "origin/master"], { timeout: 60_000 }, runner);
  return true;
}

/**
 * The restart that the operator asks for. `busy()` says what is at work, one text for each; `hold(on)` lets nothing new
 * start, or lets it again; `changed()` is called when what is waited for changes, and `leave()` once nothing is.
 */
export function createRestart({ busy, hold, changed, leave, everyMs = 500 }) {
  let asked;
  let waits = [];
  let go;
  let gate;
  return {
    asked: () => Boolean(asked),
    /** What it waits for; undefined when nobody asked for it. */
    waits: () => asked && waits,
    /** Resolves once something new may start. */
    open: () => gate,
    async start() {
      if (asked) return;
      const mine = asked = {};
      gate = new Promise((resolve) => {
        go = resolve;
      });
      hold(true);
      // What goes from one step to the next is at neither for a moment.
      for (let quiet = 0; quiet < 2;) {
        const now = busy();
        quiet = now.length > 0 ? 0 : quiet + 1;
        if (waits.join() !== now.join() || !mine.told) {
          waits = now;
          mine.told = true;
          changed();
        }
        await sleep(everyMs);
        if (asked !== mine) return;
      }
      await leave();
    },
    cancel() {
      if (!asked) return;
      asked = undefined;
      gate = undefined;
      hold(false);
      go();
      changed();
    },
  };
}
