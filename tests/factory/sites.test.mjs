import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createSites } from "../../factory/lib/sites.mjs";
import { openRecord, withLock } from "../../factory/lib/record.mjs";
import { openSites } from "../../factory/lib/show.mjs";

const SITES = { before: "http://b", after: "http://a" };
const config = { allowedAccess: [] };
let root;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "factory-live-test-"));
  for (const key of ["BLOG-1", "BLOG-2"]) {
    const record = await openRecord(key, root);
    Object.assign(record.data, { repository: "x/blog" });
    await record.save();
    writeFileSync(record.path("fix.patch"), `patch of ${key}`);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** The two XWikis of a test, whose `build` says how the build goes. */
function open({ build = async () => {} } = {}) {
  const seen = { sandboxes: 0, built: [], told: [] };
  const waiting = [];
  const outside = { now: () => 0, checkout: async () => "url", allowAccess: async () => {},
    takeRefusals: async () => {},
    prepare: async () => {
      seen.sandboxes += 1;
      assert.equal(seen.sandboxes, 1);
    },
    removeSandbox: async () => {
      if (seen.sandboxes === 0) throw new Error("not found");
      seen.sandboxes -= 1;
      seen.removed?.();
    },
    readChanges: async () => seen.changes ?? [],
    commitOf: async () => seen.commit ?? "c1",
    startSites: async (_, patch, repository, { built }) => {
      seen.built.push(built ? "kept" : patch.toString());
      await build(seen);
    },
    keepBuilt: async (_, file) => writeFileSync(file, "built"),
    openSites: async () => SITES };
  const live = createSites({ root, config, tell: async (text) => seen.told.push(text), changed: (key) => {
    for (const one of waiting.splice(0)) one(key);
  } }, outside);
  /** Resolves once the run is as `passes` wants. */
  const until = async (key, passes) => {
    while (!passes(live.of(key))) {
      assert.notEqual(live.of(key)?.state, "failed", live.of(key)?.problem);
      await new Promise((resolve) => {
        waiting.push(resolve);
      });
    }
    return live.of(key);
  };
  return { live, seen, until };
}
const isOpen = (one) => one?.state === "open";

test("two XWikis open for one issue, and leave the machine to the others", async () => {
  const { live, seen, until } = open();
  const end = live.start("BLOG-1");
  assert.equal(live.of("BLOG-1").state, "starting");
  assert.deepEqual((await until("BLOG-1", isOpen)).sites, SITES);
  assert.equal(live.of("BLOG-2"), undefined);
  // The turn is free.
  await withLock(async () => {}, root);
  // Asked again, it stays as it is.
  await live.start("BLOG-1");
  await live.stop("BLOG-1");
  await end;
  assert.deepEqual([live.of("BLOG-1"), seen.sandboxes, seen.built, seen.told], [undefined, 0, ["patch of BLOG-1"],
    ["BLOG-1: the two XWikis are open"]]);
});

test("what was built is used again until the fix or its base changes, and only the last one is kept", async () => {
  const { live, seen, until } = open();
  const again = async () => {
    const end = live.start("BLOG-1");
    await until("BLOG-1", isOpen);
    await live.stop("BLOG-1");
    await end;
  };
  await again();
  await again();
  seen.changes = [{ path: "ui/src/main/resources/Blog.xml", status: "M", content: "other" }];
  await again();
  // The fix was moved onto a newer main branch.
  seen.commit = "c2";
  await again();
  assert.deepEqual(seen.built, ["patch of BLOG-1", "kept", "patch of BLOG-1", "patch of BLOG-1"]);
  assert.equal(readdirSync(join(root, "runs", "BLOG-1")).filter((file) => file.startsWith("built")).length, 1);
});

test("those of another issue take their place", async () => {
  const { live, seen, until } = open();
  live.start("BLOG-1");
  await until("BLOG-1", isOpen);
  const end = live.start("BLOG-2");
  await until("BLOG-2", isOpen);
  assert.equal(live.of("BLOG-1"), undefined);
  await live.stop("BLOG-1");
  assert.ok(isOpen(live.of("BLOG-2")));
  await live.stop("BLOG-2");
  await end;
  assert.deepEqual([seen.sandboxes, seen.built.length], [0, 2]);
});

test("a build can be stopped, and one that fails says why", async () => {
  let started;
  const building = new Promise((resolve) => {
    started = resolve;
  });
  const cut = open({ build: (seen) => new Promise((_, reject) => {
    seen.removed = () => reject(new Error("cut"));
    started();
  }) });
  const end = cut.live.start("BLOG-1");
  await building;
  await cut.live.stop("BLOG-1");
  await end;
  assert.deepEqual([cut.live.of("BLOG-1"), cut.seen.sandboxes], [undefined, 0]);
  const failing = open({ build: async () => {
    throw new Error("The build failed");
  } });
  await failing.live.start("BLOG-1");
  assert.deepEqual([failing.live.of("BLOG-1").problem, failing.seen.sandboxes], ["The build failed", 0]);
});

test("another window of the factory keeps its own", async () => {
  const [one, other] = [open(), open()];
  const end = one.live.start("BLOG-1");
  await one.until("BLOG-1", isOpen);
  await other.live.clean();
  await other.live.start("BLOG-2");
  assert.match(other.live.of("BLOG-2").problem, /Another window/);
  assert.equal(one.seen.sandboxes, 1);
  await one.live.stop("BLOG-1");
  await end;
});

test("only this machine reaches them, each under its own name", async () => {
  const published = (ip) => async (_, args) => ({ code: 0, stderr: "", stdout: args.includes("8080") ? JSON.stringify(
    [[8080, 5000], [8081, 5001]].map(([port, at]) => ({ host_ip: ip, host_port: at, sandbox_port: port }))) : "" });
  const { before, after } = await openSites("factory-live", published("127.0.0.1"));
  assert.match(before, /^http:\/\/before-the-fix\.localhost:5000\/xwiki\//);
  assert.match(after, /^http:\/\/after-the-fix\.localhost:5001\/xwiki\//);
  await assert.rejects(openSites("factory-live", published("0.0.0.0")), /not open to this machine alone/);
});
