// The only place that starts `sbx` (Docker Sandboxes): everything else asks for a sandbox operation, so
// that the stages can move to another kind of machine without touching the rest of the factory.
import { spawn } from "node:child_process";

/** What `sbx exec` returns when it could not run the command at all, as opposed to the command failing. */
const SBX_FAILED = 125;

const MAX_OUTPUT = 64 * 1024 * 1024;

/** What `sbx` says, having done nothing, while the machine wakes up or has no network. */
const NOT_NOW = /^error: .*docker login service unavailable[^]*try again/m;
const TRIES = 30;

/**
 * Calls `done` once the machine was awake for `ms`: a laptop that sleeps in the middle of a stage has not used its
 * time. Returns what cancels it.
 */
export function afterAwake(ms, done, { now = Date.now, every = Math.min(ms, 5000) } = {}) {
  let left = ms;
  let last = now();
  const timer = setInterval(() => {
    const at = now();
    // Much more than one interval: it slept.
    left -= Math.max(0, Math.min(at - last, every * 2));
    last = at;
    if (left > 0) return;
    clearInterval(timer);
    done();
  }, every);
  return () => clearInterval(timer);
}

/** Keeps a Mac from going to sleep by itself until the program `pid` ends. Closing the lid still does. */
function keepAwake(pid) {
  if (process.platform !== "darwin" || !pid) return;
  spawn("caffeinate", ["-i", "-w", String(pid)], { stdio: "ignore" }).on("error", () => {}).unref();
}

/** Runs what starts `sbx`, again while it only answers that it cannot now. */
async function whenAwake(start) {
  for (let i = 1; ; i += 1) {
    const result = await start();
    if (result.code === 0 || i === TRIES || !NOT_NOW.test(result.stderr)) return result;
    await new Promise((resolve) => {
      setTimeout(resolve, 10_000);
    });
  }
}

/**
 * Runs a program without a shell and resolves to `{ code, stdout, stderr }`, whatever its exit code.
 * `stdout` is a Buffer: a patch can hold binary files. Rejects when the program cannot start, writes more
 * than 64 MiB, or exceeds `timeout` (ms awake): a cut result must never be read as a complete one. `watch` is given the
 * standard output as it comes.
 */
export function run(program, args, { input, timeout = 120_000, cwd, env, watch } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    let size = 0;
    let failure;
    const stop = (message) => {
      failure ??= new Error(`${program} ${args.slice(0, 3).join(" ")}: ${message}`);
      child.kill("SIGKILL");
    };
    const cancel = afterAwake(timeout, () => stop(`no answer within ${timeout / 1000} s`));
    if (program === "sbx" && timeout > 120_000) keepAwake(child.pid);
    const collect = (list) => (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) stop("too much output");
      else list.push(chunk);
    };
    child.stdout.on("data", collect(out));
    if (watch) child.stdout.on("data", watch);
    child.stderr.on("data", collect(err));
    // A program that exits without reading its input closes the pipe; its exit code tells what happened.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      cancel();
      reject(error);
    });
    child.on("close", (code, signal) => {
      cancel();
      if (failure) reject(failure);
      else resolve({ code: code ?? 128, signal, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString() });
    });
    child.stdin.end(input);
  });
}

/** Runs an `sbx` command that must succeed, and resolves to its standard output as text. */
export async function sbx(args, options = {}, runner = run) {
  const { code, stdout, stderr } = await whenAwake(() =>
    runner("sbx", ["--no-input", ...args], options));
  if (code !== 0) throw new Error(`sbx ${args.slice(0, 3).join(" ")} failed (${code}): ${stderr.trim() || stdout}`);
  return stdout.toString();
}

/**
 * Runs a Bash script in the sandbox and resolves to `{ code, stdout, stderr }`: the exit code is the
 * script's own. `args` become `$1`, `$2`…, never part of the script text.
 */
export async function execIn(name, script, { args = [], ...options } = {}, runner = run) {
  const result = await whenAwake(() =>
    runner("sbx", ["exec", "-i", name, "bash", "-c", script, "factory", ...args], options));
  if (result.code === SBX_FAILED) throw new Error(`sbx could not run a command in ${name}: ${result.stderr.trim()}`);
  return result;
}

/** Sends the output of one program to another, for what is too big to hold in memory. Both must succeed. */
export async function pipe([from, ...fromArgs], [to, ...toArgs], { timeout = 900_000 } = {}) {
  const { failed } = await whenAwake(async () => {
    const source = spawn(from, fromArgs, { stdio: ["ignore", "pipe", "pipe"] });
    const target = spawn(to, toArgs, { stdio: [source.stdout, "ignore", "pipe"] });
    source.stdout.destroy();
    keepAwake(target.pid);
    let late = "";
    const cancel = afterAwake(timeout, () => {
      late = `no answer within ${timeout / 1000} s`;
      for (const child of [source, target]) child.kill("SIGKILL");
    });
    const end = (child, name) => new Promise((resolve, reject) => {
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr = (stderr + chunk).slice(-2000);
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ name, code, stderr: late || stderr.trim() }));
    });
    try {
      const ends = await Promise.all([end(target, to), end(source, from)]);
      // What receives says why: the other one then only finds its pipe closed.
      const broken = ends.find(({ code }) => code !== 0);
      return { code: broken ? 1 : 0, stderr: broken?.stderr, failed: broken };
    } finally {
      cancel();
    }
  });
  if (failed) throw new Error(`${failed.name} failed (${failed.code}): ${failed.stderr}`);
}
