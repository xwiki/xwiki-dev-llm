// Texts made safe to show to the operator, and the notification that tells them that an answer is needed.
import { run } from "./sbx.mjs";

/**
 * Text from an issue, a web page or a stage, made safe to show: no control or direction character, which
 * could hide or rewrite what the operator reads before deciding.
 */
export function plain(text, max = 2000) {
  const clean = String(text ?? "").replace(/\r\n?/g, "\n")
    .replace(/[^\P{C}\n\t]/gu, "\uFFFD");
  return clean.length > max ? `${clean.slice(0, max)}… (cut)` : clean;
}

/** The same, on one line. */
export const oneLine = (text, max = 300) => plain(text, max).replace(/\s+/g, " ").trim();

export async function notify(message) {
  if (process.platform !== "darwin") return;
  const script = ["on run argv", "display notification (item 1 of argv) with title (item 2 of argv)", "end run"];
  await run("osascript", [...script.flatMap((line) => ["-e", line]), message, "XWiki factory"], { timeout: 10_000 })
    .catch(() => {});
}
