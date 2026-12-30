import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { bringUpToDate, countNewer, createRestart } from "../../factory/lib/restart.mjs";

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-restart-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("only a checkout that nobody works in is brought to the newest version", async () => {
  const [origin, mine] = ["origin", "mine"].map((name) => join(root, name));
  const git = (folder, ...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@b", ...args],
    { cwd: folder, stdio: "pipe" }).toString().trim();
  const change = (folder, file, text) => {
    mkdirSync(join(folder, file, ".."), { recursive: true });
    writeFileSync(join(folder, file), text);
    git(folder, "add", "--all");
    git(folder, "commit", "--quiet", "-m", text);
  };
  execFileSync("git", ["init", "--quiet", "-b", "master", origin]);
  change(origin, "factory/a.mjs", "one");
  execFileSync("git", ["clone", "--quiet", origin, mine], { stdio: "pipe" });
  const there = join(mine, "factory");
  assert.equal(await countNewer(there), 0);
  change(origin, "eval/b.mjs", "of something else");
  assert.equal(await countNewer(there), 0);
  change(origin, "factory/a.mjs", "two");
  change(origin, "xwiki/c.md", "three");
  assert.equal(await countNewer(there), 2);

  git(mine, "checkout", "--quiet", "-b", "work");
  assert.equal(await countNewer(there), 0);
  git(mine, "checkout", "--quiet", "--detach");
  assert.equal(await bringUpToDate(there), true);
  assert.equal(readFileSync(join(there, "a.mjs"), "utf8"), "two");
  assert.equal(await bringUpToDate(there), false);

  change(origin, "factory/a.mjs", "four");
  change(mine, "factory/own.mjs", "own");
  assert.equal(await bringUpToDate(there), false);
  assert.equal(readFileSync(join(there, "a.mjs"), "utf8"), "two");
});

test("a restart waits for what is at work, starts nothing meanwhile, and can be given up", async () => {
  const seen = [];
  let work = ["A-1"];
  const restart = createRestart({ busy: () => work, hold: (on) => seen.push(on ? "held" : "free"), everyMs: 5,
    changed: () => seen.push(restart.waits()?.join() ?? "none"), leave: async () => seen.push("left") });
  const wait = () => new Promise((resolve) => {
    setTimeout(resolve, 40);
  });
  restart.start();
  await wait();
  restart.cancel();
  work = [];
  await wait();
  assert.deepEqual(seen, ["held", "A-1", "free", "none"]);
  work = ["A-1", "A-2"];
  const end = restart.start();
  await wait();
  work = ["A-2"];
  await wait();
  work = [];
  await end;
  assert.deepEqual(seen.slice(4), ["held", "A-1,A-2", "A-2", "", "left"]);
});
