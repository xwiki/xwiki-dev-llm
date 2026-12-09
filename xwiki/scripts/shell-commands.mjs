// Shell command-line semantics for the hooks that read a Bash command: which simple commands a line
// runs, the directory each runs in, and the git or gh subcommand each is. The one module that knows the
// shell, so its callers only filter what it returns. Not a shell: good enough for the shapes an agent
// writes. Its contract:
//
//   parseLine(command, cwd, options) → { commands, bodies }, or null when the quoting does not balance
//   (every caller then treats the line as "cannot tell"). Each command is `{ tokens, piped, dir }`:
//     - tokens: `{ value, flag }`, `flag` telling an unquoted token (`-m`) from a quoted value that
//       merely looks like one; a token holding a HEREDOC placeholder is fed the body of `bodies` it names;
//     - piped: its stdin is the previous command's output;
//     - dir: the absolute directory it runs in, `cwd` moved by the `cd`s and `pushd`s before it, or null
//       when that cannot be known (`cd "$X"`); each caller decides what an unknown directory means to it.
//   subcommand(cmd, "git" | "gh") → { name, args, dir } or null: the subcommand after the program's
//   global options (`git -C dir -c k=v commit`), the tokens after it, and `cmd.dir` moved by git's `-C`.
//   resolvePath(dir, path) → an absolute path, `~` expanded, or null when it cannot be known.
//   simpleCommands(command) → the same commands, tokens only, for a caller that needs no directory.
//
// Not modelled: subshell scope (`(cd x)` moves the rest of the line too), variables, CDPATH.

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

// Placeholder left where a heredoc's `<<TAG` stood (control characters, which no command holds),
// naming the body it fed.
export const HEREDOC = /\u0001(\d+)\u0001/;

// Pull heredoc bodies out of a shell command. Each `<<TAG` (`<<'TAG'`, `<<"TAG"`, `<<-TAG`) becomes a
// placeholder, and its body — the lines after the operator's line up to the one that is TAG (or TAG
// followed by the `)` closing a `$(cat <<EOF …)`) — is removed, so what remains parses as a command
// line and each body stays tied to the command it feeds. An operator whose terminator never comes is
// left alone: it was text (`a << b` in a message), not a heredoc.
export function extractHeredocs(command) {
  const lines = command.split("\n");
  const bodies = [];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let next = i + 1;
    let rest = "";
    const line = lines[i].replace(/<<(?!<)-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/g, (op, _q, tag) => {
      const end = new RegExp(`^[ \\t]*${tag}[ \\t]*(\\).*)?\\r?$`);
      let j = next;
      while (j < lines.length && !end.test(lines[j])) j++;
      if (j >= lines.length) return op;
      bodies.push(lines.slice(next, j).join("\n"));
      rest += end.exec(lines[j])[1] ?? "";
      next = j + 1;
      return ` \u0001${bodies.length - 1}\u0001 `;
    });
    out.push(line + rest);
    i = next - 1;
  }
  return { bodies, stripped: out.join("\n") };
}

// Split a shell command line into its simple commands — at unquoted `;`, `&`, `&&`, `|`, `||`, `(`,
// `)` and newlines — each a list of tokens `{ value, flag }`, `flag` telling an unquoted token (`-m`)
// from a quoted value that merely looks like one, and `piped` marking a command whose stdin is the
// previous one's output. Good enough for the shapes an agent actually writes; null when the quoting
// does not balance, and the caller then stays silent rather than guessing.
export function parseCommands(line) {
  const commands = [];
  let tokens = [];
  let piped = false;
  let cur = "";
  let started = false;
  let flag = false;
  const endToken = () => {
    if (started) tokens.push({ value: cur, flag });
    cur = "";
    started = false;
  };
  const endCommand = (nextPiped) => {
    endToken();
    if (tokens.length) commands.push({ tokens, piped });
    tokens = [];
    piped = nextPiped;
  };
  const take = (text, quoted) => {
    if (!started) flag = !quoted;
    cur += text;
    started = true;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end === -1) return null;
      take(line.slice(i + 1, end), true);
      i = end;
    } else if (c === '"') {
      // Inside double quotes a backslash escapes only `"`, `\`, `$`, `` ` `` and a newline.
      let text = "";
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === "\\" && '"\\$`\n'.includes(line[j + 1] ?? "x")) {
          if (line[j + 1] !== "\n") text += line[j + 1];
          j++;
        } else {
          text += line[j];
        }
      }
      if (j >= line.length) return null;
      take(text, true);
      i = j;
    } else if (c === "\\") {
      if (line[i + 1] !== "\n" && i + 1 < line.length) take(line[i + 1], false);
      i++;
    } else if (c === "|") {
      const pipe = line[i + 1] !== "|"; // `|` and `|&` pipe; `||` does not
      if (!pipe || line[i + 1] === "&") i++;
      endCommand(pipe);
    } else if (c === "&" && !/[<>]/.test(line[i - 1] ?? "") && line[i + 1] !== ">") {
      if (line[i + 1] === "&") i++;
      endCommand(false);
    } else if (c === ";" || c === "\n" || c === "(" || c === ")") {
      endCommand(false);
    } else if (c === "#" && !started) {
      while (i + 1 < line.length && line[i + 1] !== "\n") i++;
    } else if (/\s/.test(c)) {
      endToken();
    } else {
      take(c, false);
    }
  }
  endCommand(false);
  return commands;
}

/** A command line's simple commands, its heredocs already pulled out: `{ commands, bodies }`, or null. */
export function simpleCommands(command) {
  const { bodies, stripped } = extractHeredocs(command);
  const commands = parseCommands(stripped);
  return commands && { commands, bodies };
}

const GIT_COMMIT = /(?:^|[\s;&|(`"'])git(?:\s+-[cC]\s+\S+|\s+--?[\w.-]+(?:=\S+)?)*\s+commit(?=$|[\s;&|)`"'])/;
/** Whether a shell command runs `git commit` (also `git -C dir commit`, after `&&`, inside `bash -c "…"`). */
export const isGitCommit = (command) => typeof command === "string" && GIT_COMMIT.test(command);

/** Whether the commit also takes changes not staged yet: `-a`/`--all`, or a `git add` in the same command. */
export const takesUnstaged = (command) => /(?:^|[\s;&|(])git\s+add\b/.test(command)
  || /\scommit\b.*?\s(?:-[a-zA-Z]*a[a-zA-Z]*|--all)(?=\s|$)/.test(command);

// A path whose value the shell computes (a variable, a command substitution, `~user`) cannot be known.
const UNKNOWN_PATH = /[$`]|^~[^/]/;

/** `path` resolved against `dir`, a leading `~` being the home directory; null when it cannot be known. */
export function resolvePath(dir, path) {
  if (typeof path !== "string" || UNKNOWN_PATH.test(path)) return null;
  const expanded = path.replace(/^~(?=\/|$)/, homedir());
  if (isAbsolute(expanded)) return resolve(expanded);
  return dir == null ? null : resolve(dir, expanded);
}

// The directory each command of a line runs in, as a shell moves it: `cd dir`, a bare `cd` (home),
// `cd -` (back to the directory the previous move left, unknown before the line's first move), `pushd
// dir` and `popd` (a stack the line starts empty). Returns a function taking one command's tokens, which
// answers where that command runs, then applies the command's own move to those after it.
// TEMPORARY, each removed by a fix after this refactor: `pushd: false` reproduces check-commit-text's
// reader, which followed `cd` only; `legacyCd` the two readers' ways of getting `cd -` wrong, "literal"
// (a directory named `-`) or "stay" (ignored), both ignoring a bare `cd` and `popd`.
function directories(cwd, { pushd = true, legacyCd } = {}) {
  let dir = cwd ?? null;
  let previous = null;
  const stack = [];
  const go = (to) => {
    previous = dir;
    dir = to;
  };
  return (tokens) => {
    const here = dir;
    const name = tokens[0]?.value;
    const args = tokens.slice(1).map((t) => t.value);
    if (legacyCd) {
      const arg = args[0];
      const moves = name === "cd" || (pushd && name === "pushd");
      if (moves && arg !== undefined && (legacyCd === "literal" || arg !== "-")) dir = resolvePath(dir, arg);
    } else if (name === "cd") {
      // `-L`, `-P`, `-e`, `-@` choose how symbolic links are followed, which leaves the path as written.
      let k = 0;
      while (k < args.length && /^-[LPe@]+$/.test(args[k])) k++;
      if (args[k] === "--") k++;
      const target = args[k];
      go(target === undefined ? homedir() : target === "-" ? previous : resolvePath(dir, target));
    } else if (name === "pushd") {
      if (args.length === 0) {
        // A bare `pushd` swaps the two top directories.
        if (stack.length) {
          const top = stack.pop();
          stack.push(dir);
          go(top);
        }
      } else {
        stack.push(dir);
        go(args.length === 1 && !/^[-+]/.test(args[0]) ? resolvePath(dir, args[0]) : null);
      }
    } else if (name === "popd") {
      if (args.length) go(null); // `popd +N`, `-n`: not modelled
      else if (stack.length) go(stack.pop());
    }
    return here;
  };
}

/** A line's simple commands, each with the directory it runs in: see the contract at the top. */
export function parseLine(command, cwd, options = {}) {
  const parsed = typeof command === "string" && simpleCommands(command);
  if (!parsed) return null;
  const move = directories(cwd, options);
  return {
    commands: parsed.commands.map(({ tokens, piped }) => ({ tokens, piped, dir: move(tokens) })),
    bodies: parsed.bodies,
  };
}

// Each program's global options that take their value as the next token.
const GLOBAL_VALUED = { git: /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/, gh: /^(?:-R|--repo)$/ };

/** The subcommand a command runs `program` (git or gh) with: see the contract at the top. */
export function subcommand(cmd, program) {
  const { tokens } = cmd;
  const start = tokens.findIndex((t) => t.flag && t.value === program);
  if (start === -1) return null;
  let dir = cmd.dir ?? null;
  for (let i = start + 1; i < tokens.length; i++) {
    const { value, flag } = tokens[i];
    if (flag && GLOBAL_VALUED[program]?.test(value)) {
      if (program === "git" && value === "-C" && tokens[i + 1]) dir = resolvePath(dir, tokens[i + 1].value);
      i++;
    } else if (!(flag && value.startsWith("-"))) {
      return { name: value, args: tokens.slice(i + 1), dir };
    }
  }
  return null;
}
