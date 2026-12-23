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

async function notify(message) {
  if (process.platform !== "darwin") return;
  const script = ["on run argv", "display notification (item 1 of argv) with title (item 2 of argv)", "end run"];
  await run("osascript", [...script.flatMap((line) => ["-e", line]), message, "XWiki factory"], { timeout: 10_000 })
    .catch(() => {});
}

/** The operator's terminal. `ask` resolves to the letter chosen, or to undefined when nobody can answer now. */
export function terminal({ input = process.stdin, output = process.stdout, tell = notify } = {}) {
  const say = (text = "") => output.write(`${text}\n`);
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
    close: () => reader?.close(),
    async ask(title, choices) {
      await tell(title);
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
