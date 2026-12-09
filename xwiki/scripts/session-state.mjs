// Per-session state of the hooks, one file per session id in a directory state-dir.mjs names: the KB
// pointer hooks' pointers given (and shell snapshots), the commit skill gate's loaded and refused
// skills, the Kimi sessions already given the org conventions.
//
// One pruning policy: creating a session's file removes the directory's files untouched for longer
// than the store's retention, so no store needs a sweep of its own. Retention is RETENTION_DAYS,
// long enough that a resumed session keeps its state; a store whose files are not tiny passes a
// shorter one (the KB pointer hooks' shell snapshots hold line hashes for every changed file).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

/**
 * A store of per-session files in `dir`, named `<session id><ext>` (the id sanitized to `[\w-]`, at
 * most 100 characters). Without a session id, `get` returns null and `put` / `claim` do nothing.
 *
 *   get(id)        the session's JSON value; null when there is none or it does not parse
 *   put(id, value) writes it as JSON; throws when the directory is not writable
 *   claim(id)      true the first time for a session (an empty marker made atomically), false after
 *                  or when another process won the race; throws when the directory is not writable
 */
export function sessionStore(dir, { ext = ".json", retentionDays = RETENTION_DAYS } = {}) {
  const file = (id) => join(dir, `${String(id).replace(/[^\w-]/g, "_").slice(0, 100)}${ext}`);
  const prune = (now = Date.now()) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      try {
        if (now - statSync(p).mtimeMs > retentionDays * DAY_MS) unlinkSync(p);
      } catch { /* raced with another session: harmless */ }
    }
  };
  return {
    get(id) {
      if (!id) return null;
      try {
        return JSON.parse(readFileSync(file(id), "utf8"));
      } catch {
        return null;
      }
    },
    put(id, value) {
      if (!id) return;
      const f = file(id);
      if (!existsSync(f)) {
        mkdirSync(dir, { recursive: true });
        prune();
      }
      writeFileSync(f, JSON.stringify(value));
    },
    claim(id) {
      if (!id) return false;
      mkdirSync(dir, { recursive: true });
      try {
        writeFileSync(file(id), "", { flag: "wx" });
      } catch (e) {
        if (e.code === "EEXIST") return false;
        throw e;
      }
      prune();
      return true;
    },
  };
}
