// A rule on XWiki that the runs show to be missing goes to the plugin's knowledge base through its own process: as an
// entry of the list that the weekly routine of the knowledge base takes its facts from, and measures them, before
// anything is added to it.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { backlogErrors } from "../../scripts/kb-sources.mjs";
import { quiet } from "./publish.mjs";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";
import { issueUrl } from "./trackers.mjs";

export const BACKLOG = "eval/backlog.json";
const KB_FILE = /^kb\/[a-z]+\/[a-z0-9-]+\.md$/;

const text = (maxLength) => ({ type: "string", maxLength });
const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const KNOWLEDGE_ANSWER = object({ outcome: { type: "string", enum: ["done", "blocked"] }, problem: text(800),
  title: text(100), fact: text(900), sources: { type: "array", maxItems: 3, items: object({ url: text(300),
    version: text(20), sections: { type: "array", items: text(150), maxItems: 5 } }) },
  target: text(100), probe: text(400), note: text(500) });

/** `entries` with the fact of `answer`, after the last ones that wait for the same file of the knowledge base. */
export function withFact(entries, { fact, sources, target, probe, note }) {
  const last = Math.max(0, ...entries.map(({ id }) => Number(/^F(\d+)$/.exec(id)?.[1] ?? 0)));
  const entry = { id: `F${String(last + 1).padStart(2, "0")}`, fact: oneLine(fact, 900), sources, kb_target: target,
    probe: oneLine(probe, 400), status: "candidate", note: oneLine(note, 500) };
  const waits = (one) => one.status === "candidate";
  const same = entries.findLastIndex((one) => waits(one) && one.kb_target === target);
  const at = (same < 0 ? entries.findLastIndex(waits) : same) + 1 || entries.length;
  return { entry, entries: [...entries.slice(0, at), entry, ...entries.slice(at)] };
}

/** Why the fact cannot be added to the list; undefined when it can. */
export function problemWithFact(answer, entries) {
  if (answer.outcome === "blocked") return undefined;
  if (!KB_FILE.test(answer.target)) return "`target` is a file such as `kb/testing/strategy.md`.";
  const [error] = backlogErrors([withFact(entries, answer).entry]);
  return error && `The entry is not valid: ${error}.`;
}

/** The patch that adds the fact to the list of the clone in `checkout`, which is left as it was, and its entry. */
export async function addFact(checkout, answer, runner = run) {
  const file = join(checkout, BACKLOG);
  const { entry, entries } = withFact(JSON.parse(await readFile(file, "utf8")), answer);
  await writeFile(file, `${JSON.stringify(entries, null, 2)}\n`);
  try {
    return { entry, patch: await git(checkout, ["diff", "--binary", "--", BACKLOG], {}, runner) };
  } finally {
    await git(checkout, ["checkout", "--quiet", "--", BACKLOG], {}, runner);
  }
}

/** The commit and the pull request of a fact. */
export function factTexts({ finding, title: words, entry, proof, model }) {
  const title = `[Misc] KB backlog: ${oneLine(words)}`;
  const issues = finding.issues.map((key) => `[${key}](${issueUrl(key)})`).join(", ");
  const pages = entry.sources.map(({ url, version, sections }) =>
    `${url.replaceAll(" ", "+")} (version ${version}${sections.length > 0 ? `, ${sections.join(", ")}` : ""})`);
  return { title,
    commit: `${title}\n\n* ${entry.id}: for the next batches of the knowledge base to measure\n\n`
      + `Co-Authored-By: ${model} <noreply@anthropic.com>\n`,
    body: `# Changes

## Description

A rule that a Claude session of the software factory missed on ${issues}, and that the knowledge base lacks. ${
  ""}This only adds it to \`${BACKLOG}\`: the weekly KB batch then measures whether it helps, and proposes it for ${
  ""}\`${entry.kb_target}\` if it does.

* **The rule:** ${quiet(entry.fact)}
* **The page that states it:** ${pages.join("; ")}
* **What goes wrong without it:** ${quiet(entry.note)}
* **The question that will test it:** ${quiet(entry.probe)}

## Clarifications

* The factory found this by reviewing its own runs, a second session confirmed it, and the operator ${
  ""}asked for this pull request. Check that the page says it, and as strongly.

# Executed Tests

By the factory, in a new sandbox: \`node --test\` (${proof.passed} tests pass) and \`node scripts/validate.mjs\`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
` };
}
