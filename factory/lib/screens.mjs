// The result of a stage in a file: what is enough to decide, then the evidence.
import { writeFile } from "node:fs/promises";
import { oneLine, plain } from "./text.mjs";
import { pictureLines } from "./writing.mjs";

export const spent = ({ costUsd, activeMs }) =>
  `$${costUsd.toFixed(2)}, ${Math.max(1, Math.round(activeMs / 60_000))} min`;

/** Writes the file `name` of the run. A field without a text is left out. */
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
