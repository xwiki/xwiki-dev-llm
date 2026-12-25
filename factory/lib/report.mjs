// The numbers of all the runs of this machine: what tells whether the factory saves the operator's time.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { gh } from "./pull-request.mjs";
import { checkKey } from "./record.mjs";
import { run } from "./sbx.mjs";

const JIRA = "https://jira.xwiki.org";
const WEEK_MS = 7 * 24 * 3600_000;

/** What became of a merged fix: whether its issue was opened again since, and its commit reverted. */
export async function readFate({ repository, key, merge }, get = fetch, runner = run) {
  const [response, commits] = await Promise.all([
    get(`${JIRA}/rest/api/2/issue/${key}?fields=resolution&expand=changelog`, { signal: AbortSignal.timeout(30_000) }),
    gh([`repos/${repository}/commits?sha=${encodeURIComponent(merge.base)}&since=${merge.at}&per_page=100`,
      "--paginate", "--slurp"], {}, runner),
  ]);
  if (!response.ok) throw new Error(`JIRA answered ${response.status} for ${key}`);
  const { changelog } = await response.json();
  // JIRA writes the offset of a date without a colon.
  const at = (date) => Date.parse(date.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return {
    reopened: changelog.histories.some(({ created, items }) => at(created) > Date.parse(merge.at)
      && items.some((item) => item.field === "resolution" && item.to === null)),
    reverted: commits.flat().some(({ commit }) => commit.message.includes(`This reverts commit ${merge.commit}`)),
  };
}

/** The records of all the runs, those that were set aside included, by issue, the oldest first. */
async function readRuns(root) {
  const byKey = new Map();
  for (const name of await readdir(join(root, "runs")).catch(() => [])) {
    const [key] = name.split(".");
    try {
      checkKey(key);
      const data = JSON.parse(await readFile(join(root, "runs", name, "run.json"), "utf8"));
      byKey.set(key, [...byKey.get(key) ?? [], { ...data, key, aside: name !== key }]);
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

/** One line of the report, from the runs on an issue: the last one says how it went, and the cost is that of all. */
function lineOf(runs) {
  const last = runs.at(-1);
  const { key, title, started, outcome, publish, after, look } = last;
  const sum = (of) => runs.reduce((total, one) => total + (of(one) ?? 0), 0);
  return {
    key, title, started, url: publish?.url, state: stateOf(last), reason: outcome?.reason,
    // Without `look`, nothing made it a single decision. It is not known yet before the fix is approved.
    fullReview: look ? look.length > 0 : publish?.url && true,
    // The first versions of the factory did not measure it.
    operatorMs: last.operatorMs === undefined ? undefined : sum(({ operatorMs }) => operatorMs),
    answers: sum(({ answers }) => answers?.length),
    sentBack: sum(({ review, plan }) => (review?.asked?.length ?? 0) + (plan?.asked?.length ?? 0)),
    fixes: sum(({ stages }) => stages?.fix?.attempts),
    costUsd: sum(({ costUsd }) => costUsd), activeMs: sum(({ activeMs }) => activeMs),
    merge: after?.merge, redAfter: (after?.failures ?? []).length > 0,
  };
}

function median(numbers) {
  const sorted = [...numbers].sort((one, other) => one - other);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The report: the `issues` that the factory worked on, those that it did not take, `refused`, and the `totals`. What
 * became of a merged fix is read now: `fate` is undefined when it could not be.
 */
export async function report({ root, repositories, now = Date.now, fateOf = readFate }) {
  const lines = await Promise.all((await readRuns(root)).map(async (runs) => {
    const line = lineOf(runs);
    if (!line.merge) return line;
    const repository = repositories[line.key.split("-")[0]];
    return { ...line, fate: await fateOf({ repository, key: line.key, merge: line.merge }).catch(() => undefined) };
  }));
  lines.sort((one, other) => Date.parse(one.started) - Date.parse(other.started));
  const notTaken = ({ state, fixes }) => fixes === 0 && ["refused", "set aside"].includes(state);
  const merged = lines.filter(({ state }) => state === "merged");
  const time = (full) => {
    const times = merged.filter(({ fullReview, operatorMs }) => fullReview === full && operatorMs !== undefined)
      .map(({ operatorMs }) => operatorMs);
    return { count: times.length, medianMs: times.length > 0 ? median(times) : undefined };
  };
  const cost = (list) => list.reduce((total, { costUsd }) => total + costUsd, 0);
  return {
    issues: lines.filter((line) => !notTaken(line)),
    refused: lines.filter(notTaken),
    totals: {
      merged: merged.length,
      lastWeek: merged.filter(({ merge }) => merge && now() - Date.parse(merge.at) < WEEK_MS).length,
      usual: time(false), full: time(true),
      costUsd: cost(lines),
      costPerMerged: merged.length > 0
        ? cost(lines.filter(({ state }) => state !== "under way")) / merged.length : undefined,
      failed: merged.filter(({ fate, redAfter }) => redAfter || fate?.reopened || fate?.reverted).length,
      unknown: merged.filter(({ fate }) => !fate).length,
    },
  };
}
