// What waits for the operator everywhere: pull requests, issues, forum topics. The daily close of the plugin finds and
// ranks it, and only reads again what changed. A session judges what its rules cannot, from what was read, once for
// each change. The result is kept, so that the page shows it at once.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FACTORY, askSession } from "./learn.mjs";
import { withLock } from "./record.mjs";
import { run } from "./sbx.mjs";
import { list, object, upTo } from "./schema.mjs";
import { oneLine } from "./terminal.mjs";
import { asData, stageRules } from "./writing.mjs";

const SCRIPT = fileURLToPath(new URL("../../xwiki/scripts/daily-close.mjs", import.meta.url));

/** Runs a command of the daily close, with the tokens of the operator, and resolves to what it prints. */
export async function dailyClose(args, runner = run) {
  const { code, stdout, stderr } = await runner(process.execPath, [SCRIPT, ...args], { timeout: 1_200_000 });
  if (code !== 0) throw new Error(`The daily close failed: ${oneLine(stderr || stdout.toString(), 500)}`);
  return stdout.toString();
}

const JUDGED = object({ answers: list(object({
  id: upTo(200), cls: { type: "string", enum: ["ready", "close", "not-close"] }, action: upTo(200), note: upTo(500),
  solutionPost: { type: "integer" }, waiting: { type: "boolean" },
})) });

/** The `items` in groups of at most `most` characters, one for each session. */
export function inGroups(items, most) {
  const groups = [];
  let size = Infinity;
  for (const item of items) {
    const { length } = JSON.stringify(item);
    if (size + length > most) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1).push(item);
    size += length;
  }
  return groups;
}

/** What is wrong with the answers about `items`; undefined when they can be used. */
export function problemWithJudged({ answers }, items) {
  const ids = answers.map(({ id }) => id);
  const missing = items.find(({ id }) => !ids.includes(id));
  if (missing) return `There is no answer for ${missing.id}.`;
  if (ids.length !== items.length) return "Give one answer for each item, and none for anything else.";
  const wrong = answers.find(({ id, solutionPost }) => solutionPost !== 0
    && !items.find((item) => item.id === id).posts?.some(({ n }) => n === solutionPost));
  return wrong && `${wrong.id} has no post ${wrong.solutionPost}.`;
}

/** An answer as the daily close reads it. */
const asKept = ({ id, action, note, solutionPost, ...said }) => [id, { ...said,
  ...action.trim() && { action: action.trim() }, ...note.trim() && { note: note.trim() },
  ...solutionPost > 0 && { solutionPost } }];

const fileOf = (root) => join(root, "waiting", "waiting.json");

/** What was found last: `{ at, costUsd, ranked, problem }`; undefined before the first time. */
export const readWaiting = (root) => readFile(fileOf(root), "utf8").then(JSON.parse).catch(() => undefined);

export const sameDay = (one, other) => new Date(one).toDateString() === new Date(other).toDateString();
/** Whether nothing was read yet on the day of `now`. */
export const isOld = (waiting, now) => !waiting || !sameDay(waiting.at, now);

const asideFile = (root) => join(root, "waiting", "aside.json");

/** What the operator put aside on the day of `now`, by its id: it is back the next day. */
export async function asideOn(root, now) {
  const { at, ids } = await readFile(asideFile(root), "utf8").then(JSON.parse).catch(() => ({}));
  return at && sameDay(at, now) ? ids : [];
}

/** Puts an entry aside for the day of `now`, or `back` among the others. */
export async function putAside(root, id, back, now) {
  const others = (await asideOn(root, now)).filter((one) => one !== id);
  await mkdir(join(root, "waiting"), { recursive: true });
  await writeFile(asideFile(root), `${JSON.stringify({ at: new Date(now).toISOString(),
    ids: back ? others : [...others, id] })}\n`);
}

/**
 * Reads what changed, has it judged, and keeps the result. When something goes wrong, what was found before stays, with
 * the `problem`. Only one is under way on a machine: another one fails with the code BUSY.
 */
export async function updateWaiting({ root, limits }, outside) {
  return withLock(async () => {
    const before = await readWaiting(root);
    const waiting = { at: new Date(outside.now()).toISOString(), costUsd: 0, ranked: before?.ranked };
    const folder = join(root, "waiting");
    const checkout = join(folder, "checkout");
    try {
      await outside.dailyClose(["collect"]);
      const { answersFile, items } = JSON.parse(await outside.dailyClose(["pending", "--json"]));
      if (items.length > 0) {
        await mkdir(folder, { recursive: true });
        const url = await outside.checkout(FACTORY, checkout);
        const rules = await stageRules("waiting");
        for (const [i, group] of inGroups(items, limits.most).entries()) {
          const { answer } = await askSession({ costs: waiting, folder, checkout, url, limits, hide: [],
            tools: ["Read", "Skill"], name: "factory-waiting", file: `judge-${i + 1}`, schema: JUDGED,
            prompt: `${rules}\n${asData(group)}`, problemWith: (given) => problemWithJudged(given, group) }, outside);
          // Kept after each session: what one judged is not paid again when the next one stops.
          const known = await readFile(answersFile, "utf8").then(JSON.parse).catch(() => ({}));
          await writeFile(answersFile, `${JSON.stringify({ ...known,
            ...Object.fromEntries(answer.answers.map(asKept)) }, null, 1)}\n`);
        }
      }
    } catch (error) {
      waiting.problem = oneLine(error.message, 500);
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
    // What was collected is worth showing even when it could not all be judged.
    await outside.dailyClose(["rank", "--json"]).then((ranked) => {
      waiting.ranked = JSON.parse(ranked);
    }).catch((error) => {
      waiting.problem ??= oneLine(error.message, 500);
    });
    await mkdir(folder, { recursive: true });
    await writeFile(`${fileOf(root)}.new`, `${JSON.stringify(waiting, null, 1)}\n`);
    await rename(`${fileOf(root)}.new`, fileOf(root));
    return waiting;
  }, root, join("waiting", "lock"));
}
