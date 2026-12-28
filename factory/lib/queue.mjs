// Whose turn it is to work. A run takes one for each stage, whose sandbox needs most of the machine, and gives it back
// at the end of the stage: waiting for a review or for a pull request needs nothing.
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { withLock } from "./record.mjs";

const line = [];
/**
 * Whose turn comes first. Triage is short, and the operator may be waiting for its question. Then the nearer to its end
 * an issue is, the sooner it is done: otherwise each one waits behind all those that were started after it.
 */
const ORDER = ["triage", "close", "follow", "respond", "publish", "sum", "show", "uses", "review", "fix", "plan",
  "reproduce", "solve", "proposed", "care"];
/**
 * Whose turn an issue takes to do `stage`: a fix that was sent back is as near to its end as what sent it, and nobody
 * waits for the Triage of an issue that the factory proposes.
 */
export const turnOf = (stage, { reviewer, publish, proposed }) => {
  if (stage === "triage" && proposed) return "proposed";
  return stage !== "fix" ? stage : publish?.url ? "respond" : reviewer?.rounds > 0 ? "review" : stage;
};
const rankOf = (stage) => (ORDER.includes(stage) ? ORDER.indexOf(stage) : ORDER.length);

/** How long a free turn waits for the issue that just gave it back, and that asks for its next stage right away. */
const GAP_MS = 1_000;
let gap;
const callFirst = () => {
  clearTimeout(gap);
  gap = undefined;
  line[0]?.call?.();
};

/**
 * Runs `action`, the work of `stage`, when its turn comes: by `ORDER`, then first come, first served, in this process.
 * It works alone on the machine. While it is not its turn, `wait(ready)` is called again and again: `ready` resolves
 * when the turn may have come, and is undefined when another process works, which cannot tell. Resolves to
 * `{ result }`, or to `{ left: true }` as soon as `wait` resolves to true.
 */
export async function takeTurn(action, { root, stage, wait }) {
  const me = { rank: rankOf(stage) };
  const later = line.findIndex(({ works, rank }) => !works && rank > me.rank);
  line.splice(later < 0 ? line.length : later, 0, me);
  // It is the one waited for, or one that goes before all that wait.
  if (line[0] === me) callFirst();
  try {
    for (;;) {
      const ready = new Promise((resolve) => {
        me.call = resolve;
      });
      const first = line[0] === me && !gap;
      if (first) {
        me.works = true;
        try {
          return { result: await withLock(action, root) };
        } catch (error) {
          if (error.code !== "BUSY") throw error;
        }
      }
      if (await wait(first ? undefined : ready)) return { left: true };
    }
  } finally {
    line.splice(line.indexOf(me), 1);
    if (me.works && line.length > 0) gap = setTimeout(callFirst, GAP_MS);
    else if (!gap) callFirst();
  }
}

/** Runs `action`, the work of `stage`, when its turn comes, however long it takes. Resolves to what it does. */
export async function inTurn(root, stage, action) {
  const { result } = await takeTurn(action, { root, stage, wait: async (ready) => {
    let timer;
    await Promise.race([ready, new Promise((resolve) => {
      timer = setTimeout(resolve, 10_000);
    })].filter(Boolean));
    clearTimeout(timer);
    return false;
  } });
  return result;
}

/**
 * Runs `action`, which uses the clones that the runs share, once no other run does. It is short, so it only waits:
 * git fails when two commands fetch in one clone.
 */
export async function withClones(action, root) {
  for (;;) {
    try {
      return await withLock(action, root, join("runs", "git.lock"));
    } catch (error) {
      if (error.code !== "BUSY") throw error;
    }
    await sleep(300);
  }
}
