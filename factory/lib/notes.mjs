// What failed in the sessions of a run, found in its files without a session.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { checkRun } from "./record.mjs";
import { oneLine } from "./terminal.mjs";

const LOG = /^([a-z]+)-(\d+)-(\d+)\.jsonl$/;

/** What each output of a tool can show, as `{ source, text }`; a log has words of anyone, so only names are taken. */
const SIGNS = [
  [/\bHTTP Error ([45]\d\d)\b|\bHTTP\/[\d.]+ ([45]\d\d)\b/, "A web request was refused", (code) => `HTTP ${code}`],
  [/([\w.+-]+): command not found/, "A command is missing in the sandbox", (name) => name],
  [/No module named '([\w.]+)'/, "A command is missing in the sandbox", (name) => `The Python module ${name}`],
  [/^Output does not match required schema: ([^\n]{1,200})/, "An answer did not have the form asked for",
    (what) => what],
];

/** The outputs of the tools in the log of a session. */
function* outputsOf(log) {
  for (const line of log.split("\n")) {
    if (!line.includes('"tool_result"')) continue;
    let content;
    try {
      content = JSON.parse(line).message?.content;
    } catch {
      // A line cut by a stopped session.
    }
    for (const { type, content: output } of Array.isArray(content) ? content : []) {
      if (type !== "tool_result") continue;
      yield typeof output === "string" ? output : (output ?? []).map(({ text = "" }) => text).join("\n");
    }
  }
}

/** What went wrong in a session, from its log, as `{ source, text }`. */
export const notesOfSession = (log) => [...outputsOf(log)].flatMap((output) =>
  SIGNS.flatMap(([sign, source, describe]) => {
    const found = sign.exec(output);
    return found ? [{ source, text: describe(found.slice(1).find(Boolean)) }] : [];
  }));

/** The notes without those that say the same of the same stage: each has how many `times` it is there. */
function counted(notes) {
  const byText = new Map();
  for (const note of notes) {
    const id = JSON.stringify([note.stage, note.source, note.text]);
    byText.set(id, { ...note, times: (byText.get(id)?.times ?? 0) + 1 });
  }
  return [...byText.values()];
}

/** What the record of a run says. */
function notesOfRecord({ stages, trouble = [], workedAround = [] }) {
  const sites = Object.entries(stages).flatMap(([stage, { refusals = [] }]) =>
    refusals.filter(({ kind }) => kind === "ask")
      .map(({ site }) => ({ stage, source: "A site was closed", text: site })));
  const checks = stages.fix?.result?.checked?.checks ?? [];
  return [
    ...trouble.map(({ stage, text }) => ({ stage, source: "A session had to be corrected, or stopped", text })),
    ...sites,
    ...workedAround.map(({ stage, text }) => ({ stage, source: "A session worked around it", text })),
    ...checks.filter((text) => text.includes("on the second try only"))
      .map((text) => ({ stage: "fix", source: "A test is not reliable", text })),
  ];
}

/**
 * All that failed in the sessions of the run whose folder is `name`, its key when it was not set aside, as
 * `{ stage, source, text, times }`, in the order of the stages. What someone had to correct is in lessonsOf().
 */
export async function notesOf(root, name) {
  const folder = join(root, "runs", checkRun(name));
  const data = JSON.parse(await readFile(join(folder, "run.json"), "utf8"));
  const logs = (await readdir(folder)).map((name) => LOG.exec(name)).filter(Boolean)
    .sort((one, other) => one[2] - other[2] || one[3] - other[3]);
  const sessions = await Promise.all(logs.map(async ([file, stage]) =>
    notesOfSession(await readFile(join(folder, file), "utf8")).map((note) => ({ stage, ...note }))));
  // The record has its stages in the order in which they started.
  const order = Object.keys(data.stages);
  return counted([...notesOfRecord(data), ...sessions.flat()]
    .map((note) => ({ ...note, text: oneLine(note.text, 500) })))
    .sort((one, other) => order.indexOf(one.stage) - order.indexOf(other.stage));
}
