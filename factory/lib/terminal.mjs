// How the operator is told and asked: in the terminal, with a notification when an answer is needed.
import { createInterface } from "node:readline/promises";
import { run } from "./sbx.mjs";

/**
 * Text from an issue, a web page or a stage, made safe to print: no control or direction character, which
 * could hide or rewrite what the operator reads before deciding.
 */
export function plain(text, max = 2000) {
  const clean = String(text ?? "").replace(/\r\n?/g, "\n")
    .replace(/[^\P{C}\n\t]/gu, "\uFFFD");
  return clean.length > max ? `${clean.slice(0, max)}… (cut)` : clean;
}

/** The same, on one line. */
export const oneLine = (text, max = 300) => plain(text, max).replace(/\s+/g, " ").trim();

/** Breaks `text` into lines of at most `width` characters, the first after `label` and the others under it. */
export function wrap(text, { label = "", indent = label.length, width = 80 } = {}) {
  const lines = [];
  let line = label.padEnd(indent);
  let empty = true;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!empty && line.length + 1 + word.length > width) {
      lines.push(line);
      line = " ".repeat(indent);
      empty = true;
    }
    line += empty ? word : ` ${word}`;
    empty = false;
  }
  return [...lines, line].join("\n");
}

export async function notify(message) {
  if (process.platform !== "darwin") return;
  const script = ["on run argv", "display notification (item 1 of argv) with title (item 2 of argv)", "end run"];
  await run("osascript", [...script.flatMap((line) => ["-e", line]), message, "XWiki factory"], { timeout: 10_000 })
    .catch(() => {});
}

/** The operator's terminal. `ask` resolves to the letter chosen, or to undefined when nobody can answer now. */
export function terminal({ input = process.stdin, output = process.stdout, tell = notify } = {}) {
  const say = (text = "") => output.write(`${text}\n`);
  const width = Math.min(output.columns ?? 80, 100) - 2;
  const styled = Boolean(output.isTTY) && !process.env.NO_COLOR;
  // One reader for the whole run: closing one loses the lines typed ahead.
  let reader;
  let lines;
  const line = async (prompt) => {
    reader ??= createInterface({ input, terminal: false });
    lines ??= reader[Symbol.asyncIterator]();
    output.write(prompt);
    const { value, done } = await lines.next();
    return done ? undefined : value.trim();
  };
  return {
    say,
    line,
    /** What the run is doing now. */
    step: (text) => say(text),
    /** A title that stands out. */
    title: (text) => say(styled ? `\u001b[1m${text}\u001b[0m` : text),
    /** A text from outside, made safe and wrapped to the terminal, after a label. */
    field: (label, text) => say(wrap(oneLine(text, 3000), { label: `  ${label}`, indent: 13, width })),
    item: (text) => say(wrap(oneLine(text, 3000), { label: "    - ", width })),
    block: (text) => say(wrap(oneLine(text, 3000), { label: "  ", width })),
    tell,
    /** Waits `ms`, or until `ready` resolves. Only the page can be told to stop waiting: here, Ctrl+C does it. */
    pause: (ms, choices, ready) => new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      ready?.then(() => {
        clearTimeout(timer);
        resolve();
      });
    }),
    close: () => reader?.close(),
    /** `why` says why it is asked, and `what`, by choice, what happens then. */
    async ask(title, choices, { why, what = {} } = {}) {
      await tell(title);
      if (why) say(wrap(why, { label: "  ", width }));
      for (const [letter, text] of Object.entries(what)) {
        if (Object.hasOwn(choices, letter)) say(wrap(text, { label: `  [${letter}] `, width }));
      }
      const menu = Object.entries(choices).map(([letter, label]) => `[${letter}] ${label}`).join("   ");
      for (;;) {
        const answer = await line(`${menu}\n> `);
        if (answer === undefined) return undefined;
        if (Object.hasOwn(choices, answer.toLowerCase())) return answer.toLowerCase();
        say(`Answer with one of: ${Object.keys(choices).join(", ")}`);
      }
    },
  };
}
