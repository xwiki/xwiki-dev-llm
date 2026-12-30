// A headless Chrome for the tests of the pages, driven through its debugging pipe, so without any dependency.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const CHROME = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
// What a page reads again after some seconds comes 50 times sooner.
const HURRY = "{ const later = setTimeout; window.setTimeout = (act, ms) => later(act, ms / 50); }";

/** Starts Chrome. `folder` is for the files of the tests, and goes with it. */
export function openChrome() {
  const folder = mkdtempSync(join(tmpdir(), "factory-chrome-"));
  // Its sandbox cannot start on every CI machine, and only our own pages are opened. A Chrome that hangs is killed.
  const child = spawn(CHROME, ["--headless=new", "--remote-debugging-pipe", "--no-first-run",
    `--user-data-dir=${folder}/profile`, ...process.env.CI ? ["--no-sandbox"] : []],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: true, timeout: 300_000, killSignal: "SIGKILL" });
  const [input, output] = child.stdio.slice(3);
  const close = () => {
    // All its processes at once: when asked to close, it takes seconds and leaves some behind.
    try { process.kill(-child.pid, "SIGKILL"); } catch { /* It ended already. */ }
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(close() ?? 1));
  const calls = [];
  const send = (method, params, sessionId) => new Promise((resolve, reject) => {
    const id = calls.push({ resolve, reject });
    input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  input.on("error", () => {});
  child.once("exit", () => calls.forEach(({ reject }) => reject(new Error("Chrome ended"))));
  let problem;
  let text = "";
  output.setEncoding("utf8").on("data", (chunk) => {
    const messages = (text + chunk).split("\0");
    text = messages.pop();
    for (const { id, method, params, result, error } of messages.map((one) => JSON.parse(one))) {
      if (method === "Runtime.exceptionThrown") problem ??= params.exceptionDetails.exception?.description;
      if (error) calls[id - 1].reject(new Error(error.message));
      else calls[id - 1]?.resolve(result);
    }
  });
  /** Opens a tab. `run(act, ...values)` resolves to what `act` returns there, and `until` once that is true. */
  const open = async (url) => {
    problem = undefined;
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const tell = (method, params) => send(method, params, sessionId);
    await Promise.all([tell("Runtime.enable"), tell("Page.enable"),
      tell("Page.addScriptToEvaluateOnNewDocument", { source: HURRY }),
      tell("Emulation.setFocusEmulationEnabled", { enabled: true })]);
    // Alone: what is asked while the tab changes its process never gets an answer.
    await tell("Page.navigate", { url });
    const run = async (act, ...values) => {
      const { result, exceptionDetails: wrong } = await tell("Runtime.evaluate",
        { expression: `(${act})(...${JSON.stringify(values)})`, returnByValue: true, awaitPromise: true });
      if (wrong || problem) throw new Error(`In the page: ${wrong?.exception?.description ?? problem}`);
      return result.value;
    };
    const until = async (act, ...values) => {
      for (const end = Date.now() + 10_000; Date.now() < end; await sleep(10)) if (await run(act, ...values)) return;
      throw new Error(`Never so: ${act} ${values}\nThe page:\n${await run(() => document.body.innerText)}`);
    };
    await until(() => location.href !== "about:blank" && document.readyState !== "loading");
    return { run, until, type: (words) => tell("Input.insertText", { text: words }),
      close: () => send("Target.closeTarget", { targetId }) };
  };
  return { folder, open, close };
}
