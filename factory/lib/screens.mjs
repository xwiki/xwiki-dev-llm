// How a stage's result is shown: a first screen, enough to decide, and a page with the evidence.
import { writeFile } from "node:fs/promises";
import { oneLine, plain } from "./terminal.mjs";
import { pictureLines } from "./writing.mjs";

export const spent = ({ costUsd, activeMs }) =>
  `$${costUsd.toFixed(2)}, ${Math.max(1, Math.round(activeMs / 60_000))} min`;

/** The first screen. A field without a text is left out. `files` are `[label, name]` pairs, in the run's folder. */
export function showResult(term, record, { headline, fields, picture, watchOut, files = [] }) {
  // The operator's page shows it from the record.
  if (term.page) return;
  const { key, title } = record.data;
  term.say();
  term.title(`${key}  ${oneLine(title)}`);
  term.say(`${headline}\n`);
  for (const [label, text] of fields.filter(([, said]) => said)) term.field(label, text);
  const drawn = pictureLines(picture);
  if (drawn.length > 0) term.say(`\n${drawn.map((line) => `    ${line}`).join("\n")}`);
  if (watchOut.length > 0) {
    term.say("\n  Watch out");
    for (const text of watchOut) term.item(text);
  }
  term.say();
  for (const [label, name] of files) term.say(`  ${label.padEnd(10)} ${record.path(name)}`);
}

/** The page the operator can open, with the first screen and the evidence. */
export async function writePage(record, name, { fields, picture, watchOut, details }) {
  const { key, title } = record.data;
  const drawn = pictureLines(picture);
  const parts = [...fields.filter(([, text]) => text),
    ...drawn.length > 0 ? [["Example", `\`\`\`\n${drawn.join("\n")}\n\`\`\``]] : [],
    ["Watch out", watchOut.map((text) => `- ${oneLine(text)}`).join("\n") || "Nothing."],
    ...details];
  const body = parts.map(([heading, text]) => `## ${heading}\n\n${plain(text, 5000)}\n`).join("\n");
  await writeFile(record.path(name), `# ${key}: ${oneLine(title)}\n\n${body}`);
}
