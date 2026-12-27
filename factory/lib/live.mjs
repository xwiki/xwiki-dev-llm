// What a session or a build is doing now, in short lines for the operator. It is only shown, never decided upon.
import { EventEmitter } from "node:events";
import { oneLine } from "./terminal.mjs";

/** Emits "activity" with `{ kind, text, detail, progress }`. One run at a time works in a process. */
export const live = new EventEmitter();
// Each issue of the board listens.
live.setMaxListeners(0);

const file = (path) => String(path ?? "").split("/").at(-1);

/** What a shell command is for, as far as its text tells. */
function describeCommand(command) {
  if (/\bmvn\b/.test(command)) {
    const [, tests] = /-D(?:it\.)?test=["']?([^\s"']+)/.exec(command) ?? [];
    return tests ? `Runs ${tests} with Maven` : "Builds with Maven";
  }
  const names = command.match(/[\w$-]+\.(?:java|xml|vm|js|ts|css|less|properties|md)\b/g) ?? [];
  const files = [...new Set(names)];
  const writes = /\bsed -i|\bgit apply\b|<<|(?<![\d&>])>\s*(?!\/dev\/null)[\w~./$"]/.test(command);
  if (files.length > 0) {
    const others = files.length > 3 ? ` and ${files.length - 3} more` : "";
    return `${writes ? "Changes or tries" : "Looks at"} ${files.slice(0, 3).join(", ")}${others}`;
  }
  return `Runs ${command.replace(/^\s*cd [^;&\n]*(?:;|&&|\n)\s*/, "").split("\n")[0]}`;
}

const TOOLS = {
  Bash: ({ description, command }) => description || describeCommand(String(command ?? "")),
  Read: ({ file_path: path }) => `Reads ${file(path)}`,
  Edit: ({ file_path: path }) => `Changes ${file(path)}`,
  Write: ({ file_path: path }) => `Writes ${file(path)}`,
  Skill: ({ skill }) => `Loads the skill ${skill}`,
  WebSearch: ({ query }) => `Searches the web: ${query}`,
};

/** What a line of a session's event log says of its work: a list, empty for most lines. */
export function describeSession(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return [];
  }
  if (event?.type !== "assistant" || !Array.isArray(event.message?.content)) return [];
  return event.message.content.flatMap(({ type, text, name, input }) => {
    if (type === "text" && text?.trim()) return [{ kind: "says", text: oneLine(text, 400) }];
    if (type !== "tool_use") return [];
    if (name === "StructuredOutput") return [{ kind: "does", text: "Gives its answer" }];
    const described = Object.hasOwn(TOOLS, name) ? TOOLS[name](input ?? {}) : "";
    return [{ kind: "does", text: oneLine(described || name, 200), detail: input?.command }];
  });
}

/** Reads the output of a Maven build line by line; `progress` tells how far it is. */
export function mavenReader() {
  let progress = { tests: 0, failures: 0 };
  return (line) => {
    const built = /^\[INFO\] Building (.+?)\s+\[(\d+)\/(\d+)\]$/.exec(line);
    if (built) {
      progress = { ...progress, module: Number(built[2]), modules: Number(built[3]) };
      return [{ kind: "build", text: `Builds ${oneLine(built[1])}`, progress }];
    }
    // Maven repeats the counts of all the classes at the end, without a class name.
    const ran = /Tests run: (\d+), Failures: (\d+), Errors: (\d+).* - in (\S+)$/.exec(line);
    if (ran) {
      const failures = Number(ran[2]) + Number(ran[3]);
      progress = { ...progress, tests: progress.tests + Number(ran[1]), failures: progress.failures + failures };
      const name = ran[4].split(".").at(-1);
      return [{ kind: "build", progress,
        text: `${name}: ${ran[1]} tests, ${failures > 0 ? `${failures} failed` : "all pass"}` }];
    }
    const running = /^\[INFO\] Running ((?:\w+\.)+[\w$]+)$/.exec(line);
    if (running) return [{ kind: "build", text: `Runs ${running[1].split(".").at(-1)}`, progress }];
    const end = /^\[INFO\] BUILD (SUCCESS|FAILURE)$/.exec(line);
    if (!end) return [];
    // The tests of the unfixed code fail without failing the build.
    const passes = progress.failures > 0 ? "The build is finished" : "The build passes";
    return [{ kind: "build", text: end[1] === "SUCCESS" ? passes : "The build fails", progress }];
  };
}

/** Takes the output of a program as it comes, and emits what `describe` finds in each complete line. */
export function watcher(describe) {
  const decoder = new TextDecoder();
  let rest = "";
  return (chunk) => {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop();
    for (const line of lines) for (const activity of describe(line)) live.emit("activity", activity);
  };
}
