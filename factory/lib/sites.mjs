// The two XWikis of a fix, without it and with it, for the operator to use from their browser. No session works in
// them, so it costs nothing but time. One pair is open at a time, and it closes by itself.
import { readFile } from "node:fs/promises";
import { inSandbox } from "./run/common.mjs";
import { startBoth } from "./run/show.mjs";
import { takeTurn } from "./queue.mjs";
import { openRecord, withLock } from "./record.mjs";
import { oneLine } from "./text.mjs";

const NAME = "factory-live";
const LOCK = "live.lock";
/** How long they stay open. */
const OPEN = 60 * 60_000;

const after = (ms) => {
  let timer;
  const end = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return { end, cancel: () => clearTimeout(timer) };
};

/**
 * What opens the two XWikis of a run, `start(key)`, and closes them, `stop(key)`. `of(key)` is how far they are, to
 * show: nothing, or `{ state, sites, until, problem }`, `state` being "starting", "open" or "failed". `changed(key)` is
 * called when it changes, and `tell(text)` once they are open.
 */
export function createSites({ root, config, changed, tell }, outside) {
  let mine;

  const set = (one, more) => {
    Object.assign(one, more);
    if (mine === one) changed(one.key);
  };
  const work = async (one) => {
    const record = await openRecord(one.key, root);
    const folder = record.path("checkout");
    const patch = await readFile(record.path("fix.patch"));
    let over;
    const { left } = await takeTurn(async () => {
      if (record.data.code) await outside.bringCode(record, outside);
      const url = await outside.checkout(record.data.repository, folder);
      const open = new Promise((resolve) => {
        over = inSandbox(NAME, { record, config, folder, url }, async () => {
          await startBoth(NAME, { record, config, folder, patch }, outside);
          resolve(await outside.openSites(NAME));
          await one.stopped;
        }, outside);
      });
      // What fails before they are open ends the turn too.
      const sites = await Promise.race([open, over]);
      if (sites) set(one, { state: "open", sites, until: outside.now() + OPEN });
    }, { root, stage: "show", goesOn: true, wait: async (ready) => {
      const { end, cancel } = after(10_000);
      await Promise.race([ready, one.stopped, end].filter(Boolean));
      cancel();
      return Boolean(one.isStopped);
    } });
    if (left) return;
    if (one.state === "open") await tell(`${one.key}: the two XWikis are open`);
    const { end, cancel } = after(OPEN);
    end.then(one.stop);
    await over.finally(cancel);
  };
  const run = async (one) => {
    try {
      await withLock(() => work(one), root, LOCK);
      set(one, { state: undefined });
    } catch (error) {
      const problem = error.code === "BUSY" ? "Another window of the factory has two open: close them first."
        : oneLine(error.message, 500);
      set(one, one.isStopped ? { state: undefined } : { state: "failed", problem });
    }
  };
  const close = async () => {
    const one = mine;
    if (!one) return;
    one.stop();
    // A build cannot be told to stop: it ends with its sandbox.
    if (one.state === "starting") await outside.removeSandbox(NAME).catch(() => {});
    await one.done;
  };

  return {
    of: (key) => {
      if (mine?.key !== key || !mine.state) return undefined;
      const { state, sites, until, problem } = mine;
      return { state, sites, until, problem };
    },
    /** The run whose XWikis are open, or soon will be. */
    at: () => ["starting", "open"].includes(mine?.state) ? mine.key : undefined,
    async start(key) {
      if (mine?.key === key && ["starting", "open"].includes(mine.state)) return;
      const before = close();
      const one = { key, state: "starting" };
      one.stopped = new Promise((resolve) => {
        one.stop = () => {
          one.isStopped = true;
          resolve();
        };
      });
      const previous = mine;
      mine = one;
      if (previous) changed(previous.key);
      changed(key);
      one.done = before.then(() => one.isStopped ? set(one, { state: undefined }) : run(one));
      await one.done;
    },
    stop: async (key) => {
      if (mine?.key === key) await close();
    },
    /** Removes the ones that a factory which was killed left. */
    clean: () => withLock(() => outside.removeSandbox(NAME).catch(() => {}), root, LOCK).catch((error) => {
      if (error.code !== "BUSY") throw error;
    }),
  };
}
