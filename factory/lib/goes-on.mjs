// One Claude session that goes on each time the operator answers, in a new sandbox: the specs and the work on what
// waits for them have one.
import { readFile, writeFile } from "node:fs/promises";
import { askSession } from "./learn.mjs";

const SESSION = "session.tar";

/**
 * Has the session of `talk` answer once more, as askSession() does, with its files in the folder that `path()` gives.
 * `promptOf(resumed)` resolves to what it is told: all of it the first time, or when the session could not be kept.
 * `unfinished(name)` keeps what is in the sandbox of one that ends before its work is right, for the next one.
 */
export async function goOn(talk, { path, promptOf, limits, before, unfinished, ...asked }, outside) {
  const archive = talk.session && await readFile(path(SESSION)).catch(() => undefined);
  const resumed = archive && talk.session;
  const keep = async (name, session) => {
    talk.session = undefined;
    // Without it, the next round starts from what is kept of the others: it never costs the answer.
    const kept = await outside.saveSession(name, session.id).catch(() => undefined);
    if (!kept) return;
    await writeFile(path(SESSION), kept);
    talk.session = session;
  };
  try {
    return await askSession({ ...asked, costs: talk, folder: path(), resumed,
      // Its cost and its cap count from the first round.
      limits: { ...limits, budgetUsd: limits.budgetUsd + (resumed?.costUsd ?? 0) },
      prompt: await promptOf(Boolean(resumed)),
      before: async (name) => {
        await before?.(name);
        if (resumed) await outside.restoreSession(name, archive);
      },
      after: keep,
      unfinished: async (name, session) => {
        await unfinished?.(name).catch(() => {});
        await keep(name, session);
      },
    }, outside);
  } catch (error) {
    // The next try goes on with that session once more, then without it.
    if (resumed?.failed) delete talk.session;
    else if (resumed && talk.session === resumed) resumed.failed = true;
    throw error;
  }
}
