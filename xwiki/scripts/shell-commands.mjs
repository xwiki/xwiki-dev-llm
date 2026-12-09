// Shell command-line semantics for the hooks that read a Bash command: which simple commands a line
// runs, the directory each runs in, and the git or gh subcommand each is. The one module that knows the
// shell, so its callers only filter what it returns. Not a shell: good enough for the shapes an agent
// writes. Its contract:
//
//   parseLine(command, cwd) → { commands, bodies }, or null when the quoting does not balance
//   (every caller then treats the line as "cannot tell"). Each command is `{ tokens, piped, depth, dir }`:
//     - tokens: `{ value, flag }`, `flag` telling an unquoted token (`-m`) from a quoted value that
//       merely looks like one; a token holding a HEREDOC placeholder is fed the body of `bodies` it names;
//     - piped: its stdin is the previous command's output;
//     - depth: 0, or how many shell wrappers deep it is: the script of a `bash -c '…'` (sh, zsh, ksh,
//       dash; `-lc`, `-o pipefail` too), or a heredoc on a shell's stdin (`bash <<'EOF'`), is parsed in
//       its turn, MAX_WRAPPER_DEPTH deep, its commands following the wrapper's and starting in its
//       directory; a script that does not parse adds nothing;
//     - dir: the absolute directory it runs in, `cwd` moved as a shell would by the `cd`, `cd -`,
//       `pushd` and `popd` before it (a `cd -` before any move fails, as in a fresh shell, and stays), or
//       null when that cannot be known (`cd "$X"`); each caller decides what an unknown directory means
//       to it.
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

// Pull heredoc bodies out of a shell command. Each `<<TAG` (`<<'TAG'`, `<<"TAG"`, `<<\TAG`, `<<-TAG`) becomes a
// placeholder, and its body — the lines after the operator's line up to the one that is TAG (or TAG
// followed by the `)` closing a `$(cat <<EOF …)`) — is removed, so what remains parses as a command
// line and each body stays tied to the command it feeds. An operator whose terminator never comes is
// left alone: it was text (`a << b` in a message), not a heredoc. Placeholders count from `first`.
export function extractHeredocs(command, first = 0) {
  const lines = command.split("\n");
  const bodies = [];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let next = i + 1;
    let rest = "";
    const line = lines[i].replace(/<<(?!<)-?[ \t]*\\?(['"]?)([A-Za-z_]\w*)\1/g, (op, _q, tag) => {
      const end = new RegExp(`^[ \\t]*${tag}[ \\t]*(\\).*)?\\r?$`);
      let j = next;
      while (j < lines.length && !end.test(lines[j])) j++;
      if (j >= lines.length) return op;
      bodies.push(lines.slice(next, j).join("\n"));
      rest += end.exec(lines[j])[1] ?? "";
      next = j + 1;
      return ` \u0001${first + bodies.length - 1}\u0001 `;
    });
    out.push(line + rest);
    i = next - 1;
  }
  return { bodies, stripped: out.join("\n") };
}

const ANSI_C = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v", "\\": "\\",
  "'": "'", '"': '"', "?": "?" };

// Split a shell command line into its simple commands — at unquoted `;`, `&`, `&&`, `|`, `||`, `(`,
// `)` and newlines — each a list of tokens `{ value, flag }`, `flag` telling an unquoted token (`-m`)
// from a quoted value (`'…'`, `"…"`, `$'…'`) that merely looks like one, and `piped` marking a command whose stdin is the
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
    if (c === "$" && line[i + 1] === "'") {
      // ANSI-C quoting: a backslash escapes, `\'` included.
      let text = "";
      let j = i + 2;
      for (; j < line.length && line[j] !== "'"; j++) {
        if (line[j] !== "\\") {
          text += line[j];
          continue;
        }
        const e = line[++j] ?? "";
        const hex = e === "x" && /^[0-9a-fA-F]{1,2}/.exec(line.slice(j + 1));
        if (hex) {
          text += String.fromCharCode(parseInt(hex[0], 16));
          j += hex[0].length;
        } else {
          text += ANSI_C[e] ?? `\\${e}`;
        }
      }
      if (j >= line.length) return null;
      take(text, true);
      i = j;
    } else if (c === "'") {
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
// `cd -` (back to the directory the previous move left; before any move it fails and stays), `pushd
// dir` and `popd` (a stack the line starts empty). Returns a function taking one command's tokens, which
// answers where that command runs, then applies the command's own move to those after it.
function directories(cwd) {
  let dir = cwd ?? null;
  let previous; // undefined until the line moves; null when the directory left was unknown
  const stack = [];
  const go = (to) => {
    previous = dir;
    dir = to;
  };
  return (tokens) => {
    const here = dir;
    const name = tokens[0]?.value;
    const args = tokens.slice(1).map((t) => t.value);
    if (name === "cd") {
      // `-L`, `-P`, `-e`, `-@` choose how symbolic links are followed, which leaves the path as written.
      let k = 0;
      while (k < args.length && /^-[LPe@]+$/.test(args[k])) k++;
      if (args[k] === "--") k++;
      const target = args[k];
      // A fresh shell has no previous directory: a `cd -` before any move fails and stays.
      if (target === "-") {
        if (previous !== undefined) go(previous);
      } else {
        go(target === undefined ? homedir() : resolvePath(dir, target));
      }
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

export const MAX_WRAPPER_DEPTH = 3;
const SHELL = /^(?:ba|z|k|d)?sh$/;

// The script a command runs through a shell (bash, sh, zsh, ksh, dash), or undefined: its `-c` argument
// (`bash -c '…'`, `sh -lc "…"`, `bash -euo pipefail -c '…'`), else, with no script file named (or with
// `-s`), the heredoc fed to its stdin. Options are skipped, `-o`/`+o`/`-O`/`+O` (alone or ending a
// cluster) with their argument.
function wrappedScript(tokens, bodies) {
  const at = tokens.findIndex((t) => t.flag && SHELL.test(t.value.replace(/^.*\//, "")));
  if (at === -1) return undefined;
  let stdin = false;
  let i = at + 1;
  for (; i < tokens.length && tokens[i].flag && /^[-+]/.test(tokens[i].value); i++) {
    const { value } = tokens[i];
    if (value.startsWith("--")) continue;
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(value)) return tokens[i + 1]?.value;
    if (/^-[A-Za-z]*s/.test(value)) stdin = true;
    if (/[oO]$/.test(value)) i++;
  }
  const heredoc = tokens.slice(at + 1).find((t) => t.flag && HEREDOC.test(t.value));
  const named = tokens[i] && !(tokens[i].flag && HEREDOC.test(tokens[i].value));
  return heredoc && (stdin || !named) ? bodies[Number(HEREDOC.exec(heredoc.value)[1])] : undefined;
}

/** A line's simple commands, each with the directory it runs in: see the contract at the top. */
export function parseLine(command, cwd) {
  if (typeof command !== "string") return null;
  const bodies = [];
  const commands = [];
  // A heredoc the outer line already pulled out of a script keeps its placeholder; the script's own are
  // numbered after the line's.
  const parse = (line, start, depth) => {
    const heredocs = extractHeredocs(line, bodies.length);
    const parsed = parseCommands(heredocs.stripped);
    if (!parsed) return false;
    bodies.push(...heredocs.bodies);
    const move = directories(start);
    for (const { tokens, piped } of parsed) {
      const cmd = { tokens, piped, dir: move(tokens), depth };
      commands.push(cmd);
      const script = depth < MAX_WRAPPER_DEPTH ? wrappedScript(tokens, bodies) : undefined;
      if (script !== undefined) parse(script, cmd.dir, depth + 1);
    }
    return true;
  };
  return parse(command, cwd ?? null, 0) ? { commands, bodies } : null;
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
