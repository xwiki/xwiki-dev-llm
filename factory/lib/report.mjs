// The numbers of all the runs of this machine: what tells whether the factory saves the operator's time.
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { placeOf, sourceOf } from "./no-issue.mjs";
import { gh } from "./pull-request.mjs";
import { checkKey, finished } from "./record.mjs";
import { run } from "./sbx.mjs";
import { isSecret, titleOf } from "./secret.mjs";
import { trackers } from "./trackers.mjs";

const WEEK_MS = 7 * 24 * 3600_000;

/** The clock of a tracker may be ahead of the one here. */
const CLOCK_MS = 60_000;

/**
 * What became of a merged fix: whether its issue was opened again since, and its commit reverted. When the factory
 * opened it, at `openedAgain`, to add something to the fix, only what came later says that the fix failed. Without a
 * `key`, there is no issue.
 */
export async function readFate({ repository, key, merge, openedAgain }, reopened = trackers.wasReopened,
  runner = run) {
  const since = openedAgain ? new Date(Date.parse(openedAgain) + CLOCK_MS).toISOString() : merge.at;
  const [again, commits] = await Promise.all([key ? reopened(key, since) : false,
    gh([`repos/${repository}/commits?sha=${encodeURIComponent(merge.base)}&since=${merge.at}&per_page=100`,
      "--paginate", "--slurp"], {}, runner),
  ]);
  return { reopened: again,
    reverted: commits.flat().some(({ commit }) => commit.message.includes(`This reverts commit ${merge.commit}`)) };
}

/** The records of all the runs, those that were set aside included, by issue, the oldest first. */
async function readRuns(root) {
  const byKey = new Map();
  for (const name of await readdir(join(root, "runs")).catch(() => [])) {
    const [key] = name.split(".");
    try {
      checkKey(key);
      const file = join(root, "runs", name, "run.json");
      const data = JSON.parse(await readFile(file, "utf8"));
      // An older version did not say when a run ended. It writes nothing after that.
      const endedAt = data.endedAt ?? data.after?.done ?? (await stat(file)).mtime.toISOString();
      byKey.set(key, [...byKey.get(key) ?? [], { ...data, key, endedAt, aside: name !== key }]);
    } catch {
      // A lock, or a record that cannot be read: the others still count.
    }
  }
  return [...byKey.values()].map((runs) =>
    runs.sort((one, other) => Date.parse(one.started) - Date.parse(other.started)));
}

function stateOf({ outcome, publish, aside }) {
  if (publish?.ended) return publish.ended;
  if (outcome?.state === "refused") return "refused";
  return aside ? "set aside" : "under way";
}

/** What came of the runs on `key` that were set aside, the oldest first. */
export async function earlierRuns(root, key) {
  const runs = (await readRuns(root)).find(([one]) => one.key === key) ?? [];
  return runs.filter(({ aside }) => aside).map((one) => ({ started: one.started, state: stateOf(one),
    reason: one.outcome?.reason, costUsd: one.costUsd }));
}

/** One line of the report, from the runs on an issue: the last one says how it went, and the cost is that of all. */
function lineOf(runs) {
  const last = runs.at(-1);
  const { key, started, outcome, publish, after, look, reasons = look ?? [], spared = [] } = last;
  const sum = (of) => runs.reduce((total, one) => total + (of(one) ?? 0), 0);
  return {
    key, title: titleOf(last), place: placeOf(last), started, url: publish?.url ?? sourceOf(last), state: stateOf(last),
    reason: isSecret(last) ? undefined : outcome?.reason,
    closed: outcome?.closed, late: outcome?.late, endedAt: last.endedAt, aside: last.aside,
    over: last.aside || finished(last),
    // Without `look`, nothing made it a single decision. It is not known yet before the fix is approved.
    fullReview: look ? look.length > 0 : publish?.url && true,
    // The first versions of the factory did not measure it.
    operatorMs: last.operatorMs === undefined ? undefined : sum(({ operatorMs }) => operatorMs),
    answers: sum(({ answers }) => answers?.length),
    // How long its questions waited for an answer. The first versions of the factory did not measure it either.
    waitedMs: runs.every(({ answers }) => answers?.some(({ waitedMs }) => waitedMs !== undefined))
      ? sum(({ answers = [] }) => answers.reduce((total, { waitedMs = 0 }) => total + waitedMs, 0)) : undefined,
    costUsd: sum(({ costUsd }) => costUsd),
    // Why it had a full review, or would have without what the operator left out, and whether they had it changed.
    reasons, spared, asked: last.review?.asked?.length > 0,
    advice: runs.flatMap(({ advice = [] }) => advice),
    // The pull request of a private fix is in another one.
    repository: last.repository, merge: after?.merge, openedAgain: after?.openedAgain,
    redAfter: (after?.failures ?? []).length > 0,
  };
}

/**
 * The runs on an issue up to each of its merged fixes, and those after the last one: an issue whose fix is merged can
 * be taken up again, which does not undo what the first fix was.
 */
const byFix = (runs) => runs.reduce((groups, one, i) => {
  groups.at(-1).push(one);
  if (one.publish?.ended === "merged" && i < runs.length - 1) groups.push([]);
  return groups;
}, [[]]);

function median(numbers) {
  const sorted = [...numbers].sort((one, other) => one - other);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The report: the `issues` that the factory is done with, the last one first, and the `totals` of all of them. What
 * became of a merged fix is read now: `fate` is undefined when it could not be. `fixes` are the merged ones, also when
 * their issue was taken up again since.
 */
export async function report({ root, now = Date.now, fateOf = readFate }) {
  const withFate = async (line) => {
    if (!line.merge) return line;
    const { place, merge, openedAgain, repository = line.url.split("/").slice(3, 5).join("/") } = line;
    const key = place ? undefined : line.key;
    return { ...line, fate: await fateOf({ repository, key, merge, openedAgain }).catch(() => undefined) };
  };
  const all = await readRuns(root);
  const each = await Promise.all(all.map((runs) => Promise.all(byFix(runs).map((some) => withFate(lineOf(some))))));
  // The last one says how the issue went, and the cost is that of all.
  const lines = all.map((runs, i) => ({ ...lineOf(runs), fate: each[i].at(-1).fate }));
  lines.sort((one, other) => Date.parse(other.endedAt) - Date.parse(one.endedAt));
  const merged = each.flat().filter(({ state }) => state === "merged");
  const time = (full) => {
    const times = merged.filter(({ fullReview, operatorMs }) => fullReview === full && operatorMs !== undefined)
      .map(({ operatorMs }) => operatorMs);
    return { count: times.length, medianMs: times.length > 0 ? median(times) : undefined };
  };
  const waits = merged.map(({ waitedMs }) => waitedMs).filter((ms) => ms !== undefined);
  // A question to the operator advises nothing.
  const advised = lines.flatMap(({ advice }) => advice).filter(({ said }) => said !== "ask");
  const cost = (list) => list.reduce((total, { costUsd }) => total + costUsd, 0);
  return {
    issues: lines.filter(({ over }) => over),
    fixes: merged,
    totals: {
      merged: merged.length,
      lastWeek: merged.filter(({ merge }) => merge && now() - Date.parse(merge.at) < WEEK_MS).length,
      usual: time(false), full: time(true),
      waited: { count: waits.length, medianMs: waits.length > 0 ? median(waits) : undefined },
      advised: { count: advised.length, same: advised.filter(({ said, did }) => said === did).length },
      costUsd: cost(lines),
      costPerMerged: merged.length > 0
        ? cost(each.flat().filter(({ state }) => state !== "under way")) / merged.length : undefined,
      failed: merged.filter(({ fate, redAfter }) => redAfter || fate?.reopened || fate?.reverted).length,
      unknown: merged.filter(({ fate }) => !fate).length,
    },
  };
}
