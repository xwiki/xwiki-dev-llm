// All the runs of this machine in one place: picks up those that are not finished, and starts others.
import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { runIssue, world } from "./issue-run.mjs";
import { openPages } from "./page.mjs";
import { archiveRecord, checkKey, openRecord, withLock } from "./record.mjs";

const finished = ({ outcome, publish, after }) =>
  outcome?.state === "refused" || publish?.ended === "closed" || Boolean(after?.done);

/** The keys of the runs kept in `root`, without those that were set aside. */
async function keptRuns(root) {
  const names = await readdir(join(root, "runs")).catch(() => []);
  return names.filter((name) => {
    try {
      return existsSync(join(root, "runs", checkKey(name), "run.json"));
    } catch {
      return false;
    }
  }).sort();
}

/** Opens the board. Resolves once every run that is not finished goes on; the pages keep the process alive. */
export async function openBoard(options = {}, outside = world) {
  const { root } = outside;
  const { repositories } = await outside.readConfig();
  const active = new Set();

  /** One that was refused can be tried again: the issue may have changed. */
  const offerAgain = async (page) => {
    if (await page.term.pause(undefined, { t: "start again" }) === "t") go(page.key, { restart: true });
  };
  /** What the operator can do with a run that stopped. */
  const offerMore = async (page) => {
    const { key } = page;
    const choice = await page.term.pause(undefined, { g: "go on", x: "take it off the board" });
    if (choice === "g") go(key);
    else if (choice === "x") {
      try {
        await withLock(() => archiveRecord(key, root), root, join("runs", `${key}.lock`));
        pages.drop(key);
      } catch (error) {
        stop(page, error);
      }
    }
  };
  const stop = (page, error) => {
    page.end(error.code === "BUSY" ? "It is open in another window of the factory."
      : `The factory stopped: ${error.message}`);
    offerMore(page);
  };
  const go = async (key, options = {}) => {
    if (active.has(key)) return;
    active.add(key);
    const page = pages.open(key);
    page.begin();
    try {
      const code = await runIssue(key, page.term, options, outside);
      active.delete(key);
      page.end(code === 0 ? "This run is finished." : "It stopped here.");
      if (code !== 0) offerMore(page);
      else if (page.refused()) offerAgain(page);
    } catch (error) {
      active.delete(key);
      stop(page, error);
    }
  };
  const start = async (key) => {
    try {
      checkKey(key);
    } catch (error) {
      return error.message;
    }
    if (!repositories[key.split("-")[0]]) {
      return `The factory does not cover ${key}, only the projects ${Object.keys(repositories).join(", ")}.`;
    }
    go(key);
    return undefined;
  };

  const pages = await openPages({ ...options, start });
  for (const key of await keptRuns(root)) {
    const page = pages.open(key);
    try {
      const record = await openRecord(key, root);
      page.term.follow(record);
      if (finished(record.data)) {
        page.end("This run is finished.");
        if (page.refused()) offerAgain(page);
      } else if (record.data.respond?.stopped) {
        page.end("You stopped watching the pull request.");
        offerMore(page);
      } else go(key, { careful: true });
    } catch (error) {
      // One that cannot be read does not hide the others.
      stop(page, error);
    }
  }
  return pages;
}
