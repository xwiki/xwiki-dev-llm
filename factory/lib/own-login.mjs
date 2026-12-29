// Whether Claude answers on this machine, where the sessions without tools run. When its login is refused, each of them
// fails on its own, and what they would judge comes to the operator: the board then says why, in one place.
import { tmpdir } from "node:os";
import { run } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";

const REFUSED = new RegExp("not logged in|/login\\b|can't use your Claude subscription|authentication[ _]error|"
  + "invalid api key|OAuth", "i");

/** Follows the login of this machine: `tell(problem)` is called each time that it is refused, or accepted again. */
export function createLogin(runner = run) {
  let problem;
  const listeners = new Set();
  const learn = (now) => {
    if (now === problem) return;
    problem = now;
    for (const tell of listeners) tell(problem);
  };
  return {
    /** Why Claude does not answer; undefined when it does, as far as is known. */
    problem: () => problem,
    follow: (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    /** Learns from how a session ended, as readSession() tells it. Another failure says nothing of the login. */
    heard({ status, detail = "" }) {
      if (status !== "failed") learn(undefined);
      else if (REFUSED.test(detail)) learn(oneLine(detail, 300));
    },
    /** Looks without a session. An account whose plan does not have Claude Code is logged in all the same. */
    async check() {
      const { stdout } = await runner("claude", ["auth", "status"], { timeout: 60_000 })
        .catch(() => ({ stdout: "" }));
      if (!stdout.toString()) return learn("`claude` is missing.");
      if (/"loggedIn":\s*false/.test(stdout.toString())) learn("Not logged in.");
    },
    /** Asks Claude for a word, as only an answer proves that it works. */
    async again() {
      const { stdout, stderr = "" } = await runner("claude", ["-p", "--model", "haiku", "--max-budget-usd", "0.1",
        "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--output-format",
        "json"], { input: "Answer with the word: ok", timeout: 120_000, cwd: tmpdir() })
        .catch(({ message }) => ({ stdout: "", stderr: message }));
      let said;
      try {
        said = JSON.parse(stdout.toString());
      } catch {
        return learn(oneLine(stderr || stdout.toString() || "`claude` gave no answer.", 300));
      }
      learn(said.is_error ? oneLine(String(said.result ?? said.subtype), 300) : undefined);
    },
  };
}

/** The one of this process. */
export const ownLogin = createLogin();
