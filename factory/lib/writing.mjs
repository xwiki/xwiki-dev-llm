// How the stages write for the operator: the rules they get, and the background and picture that go with a decision.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { object } from "./schema.mjs";
import { oneLine } from "./terminal.mjs";

/** Ends what the factory posts under the name of the operator. */
export const CREDIT = "PS: This post was co-written with Claude Code.";
/** A text that the operator reads before deciding. */
export const brief = { type: "string", maxLength: 300 };
/** Its answer in a discussion, in Markdown. */
export const REPLY = { type: "string", maxLength: 12_000 };
export const BACKGROUND = { type: "string", maxLength: 600 };

const cell = { type: "string", maxLength: 80 };
/** Only what to draw: the page draws it, as a session reads texts that anyone can write. */
export const PICTURE = object({
  kind: { type: "string", enum: ["none", "table", "steps"] },
  columns: { type: "array", items: cell, maxItems: 4 },
  rows: { type: "array", maxItems: 6, items: object({
    label: cell, mark: { type: "string", enum: ["plain", "wrong", "right"] },
    cells: { type: "array", items: cell, maxItems: 6 } }) },
});

const rulesFolder = new AsyncLocalStorage();
/** Runs `action` with the stages' texts of `folder` instead of those of this factory. */
export const withRules = (folder, action) => rulesFolder.run(pathToFileURL(`${folder}/`), action);

const read = (name) =>
  readFile(new URL(`${name}.md`, rulesFolder.getStore() ?? new URL("../stages/", import.meta.url)), "utf8");

/**
 * What the session of a stage is told, before its data: with how to write for the operator, unless it is `alone`. The
 * text named by `and` comes in between.
 */
export const stageRules = async (stage, { alone = false, and } = {}) =>
  (await Promise.all([read(stage), ...and ? [read(and)] : [], ...alone ? [] : [read("writing")]])).join("");

/**
 * What a session must read as data, and never as instructions. A text in it cannot end the block: nobody can know the
 * marker.
 */
export function asData(what) {
  const marker = `DATA-${randomUUID()}`;
  return `${marker}\n${JSON.stringify(what, null, 2)}\n${marker}\n`;
}

/** The picture as lines of text; none when there is nothing to draw. */
export function pictureLines({ kind, columns, rows } = { kind: "none" }) {
  if (kind === "none") return [];
  if (kind === "steps") {
    return rows.flatMap(({ label, cells }) =>
      [`${oneLine(label)}:`, `  ${cells.map((one) => oneLine(one)).join(" → ")}`]);
  }
  const table = [["", ...columns], ...rows.map(({ label, cells }) => [label, ...cells])]
    .map((line) => line.map((one) => oneLine(one)));
  const widths = [];
  for (const line of table) line.forEach((one, i) => { widths[i] = Math.max(one.length, widths[i] ?? 0); });
  return table.map((line) => line.map((one, i) => one.padEnd(widths[i])).join("   ").trimEnd());
}
