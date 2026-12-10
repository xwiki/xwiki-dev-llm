// What every script that can also be run as a command needs to get right, and that a one-liner per
// script got wrong: whether it is the script being run, and how to exit without losing its output.
//
// invokedDirectly: whether a module is the script the runtime was asked to run, rather than one imported
// by another module (an opencode plugin imports the hook scripts for their exported checks). Compared by
// real path, since a script may be invoked through a symlink or from a path holding a space, which
// `import.meta.url === \`file://${process.argv[1]}\`` survives neither of: the script then loads, does
// nothing and exits 0. It never throws: opencode's compiled Bun binary reports a virtual argv[1]
// (`/$bunfs/root/src/index.js`) that realpath cannot resolve, and a throw at import time makes the
// importing plugin load nothing, so its guard is silently gone.
//
// exitAfterOutput: exits with `code` once what was written to stdout and stderr has been flushed. A piped
// stdout or stderr is asynchronous on macOS, so process.exit() right after a write can truncate it. The
// returned promise never settles: `await` it to stop the script there.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function invokedDirectly(moduleUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

export function exitAfterOutput(code) {
  return new Promise(() => {
    let pending = 2;
    const flushed = () => { if (--pending === 0) process.exit(code); };
    process.stdout.write("", flushed);
    process.stderr.write("", flushed);
  });
}
