// Whose turn it is to work. A run takes one for each stage, whose sandbox needs most of the machine, and gives it back
// at the end of the stage: waiting for a review or for a pull request needs nothing. The stages that only read have
// small sandboxes and a line of their own: one of them works beside one that builds.
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { withLock } from "./record.mjs";

/** Those that wait in each line, after the one that works, and the wait of callFirst(). */
const LINES = { builds: { all: [], lock: "lock" }, reads: { all: [], lock: "reads.lock" } };
/**
 * Whose turn comes first. Triage is short, and the operator may be waiting for its question. Then the nearer to its end
 * an issue is, the sooner it is done: otherwise each one waits behind all those that were started after it.
 */
const ORDER = ["triage", "close", "follow", "respond", "publish", "sum", "show", "uses", "review", "fix", "plan",
  "reproduce", "proposed", "care"];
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
/** Whether no run may start a stage, because the factory is about to restart. */
let held = false;
/** Who comes next in a line, or works. While the turns are held, only what goes on with a work that has begun. */
const nextOf = ({ all }) => all.find(({ works, goesOn }) => works || goesOn || !held);
const callFirst = (line) => {
  clearTimeout(line.gap);
  line.gap = undefined;
  nextOf(line)?.call?.();
};
/** Lets no run start its next stage, or lets them go on. What works already goes on to its end. */
export function holdTurns(on) {
  held = on;
  if (!on) for (const line of Object.values(LINES)) if (!line.gap) callFirst(line);
}

/** Holds the lock `name` of the machine until the function that this resolves to is called. */
const holdLock = (root, name) => new Promise((resolve, reject) => {
  let free;
  const until = new Promise((done) => {
    free = done;
  });
  const over = withLock(() => {
    resolve(async () => {
      free();
      await over;
    });
    return until;
  }, root, name);
  over.catch(reject);
});

/** Waits for the turn. Resolves to what gives it back, or to undefined as soon as `wait` resolves to true. */
async function haveTurn({ root, stage, reads, wait, goesOn }) {
  const line = reads ? LINES.reads : LINES.builds;
  const { all, lock } = line;
  const me = { rank: rankOf(stage), goesOn };
  const later = all.findIndex(({ works, rank }) => !works && rank > me.rank);
  all.splice(later < 0 ? all.length : later, 0, me);
  // It is the one waited for, or one that goes before all that wait.
  if (nextOf(line) === me) callFirst(line);
  const leave = () => {
    all.splice(all.indexOf(me), 1);
    if (me.works && all.length > 0) line.gap = setTimeout(callFirst, GAP_MS, line);
    else if (!line.gap) callFirst(line);
  };
  try {
    for (;;) {
      const ready = new Promise((resolve) => {
        me.call = resolve;
      });
      const first = nextOf(line) === me && !line.gap;
      if (first) {
        me.works = true;
        try {
          const free = await holdLock(root, lock);
          return async () => {
            await free();
            leave();
          };
        } catch (error) {
          if (error.code !== "BUSY") throw error;
        }
      }
      if (await wait(first ? undefined : ready)) {
        leave();
        return undefined;
      }
    }
  } catch (error) {
    leave();
    throw error;
  }
}

/**
 * Runs `action`, the work of `stage`, when its turn comes: by `ORDER`, then first come, first served, in this process.
 * It works alone on the machine, or beside one that builds when it only `reads`. While it is not its turn,
 * `wait(ready)` is called again and again: `ready` resolves when the turn may have come, and is undefined when another
 * process works, which cannot tell. Resolves to `{ result }`, or to `{ left: true }` as soon as `wait` resolves to
 * true.
 * `action` gets `aside(ask)`, for a question to the operator, who can be away for hours: the others work meanwhile, and
 * it resolves to what `ask` does once the turn is there again. After a result that `isLast`, nothing is left to do that
 * needs the turn. `goesOn` is for what is not the start of a stage of a run: holdTurns() lets it through.
 */
export async function takeTurn(action, place) {
  let giveBack = await haveTurn(place);
  if (!giveBack) return { left: true };
  const aside = async (ask, isLast) => {
    await giveBack?.();
    giveBack = undefined;
    const result = await ask();
    // It cannot be left in the middle of its work.
    while (!giveBack && !isLast?.(result)) giveBack = await haveTurn({ ...place, goesOn: true });
    return result;
  };
  try {
    return { result: await action(aside) };
  } finally {
    await giveBack?.();
  }
}

/** Runs `action`, the work of `stage`, when its turn comes, however long it takes. Resolves to what it does. */
export async function inTurn(root, stage, action) {
  const { result } = await takeTurn(action, { root, stage, goesOn: true, wait: async (ready) => {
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
