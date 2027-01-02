import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { archiveRecord, openRecord, withLock, writeJson } from "../../factory/lib/record.mjs";

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-record-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("two runs set aside at the same moment are both kept", async () => {
  const now = new Date("2026-12-23T22:46:10.163Z");
  const kept = [];
  for (let i = 0; i < 3; i += 1) {
    await (await openRecord("BLOG-1", root)).save();
    kept.push(await archiveRecord("BLOG-1", root, now));
  }
  assert.equal(new Set(kept).size, 3);
  assert.ok(kept.every((folder) => existsSync(join(folder, "run.json"))));
  assert.equal(await archiveRecord("BLOG-1", root, now), undefined);
});

test("a lock is held against others, by name, and released at the end", async () => {
  await withLock(async () => {
    await assert.rejects(withLock(() => {}, root), { code: "BUSY" });
    assert.equal(await withLock(() => "other", root, join("runs", "BLOG-1.lock")), "other");
  }, root);
  assert.equal(await withLock(() => "free", root), "free");
});

test("a lock whose process number is now that of another program is not held", async () => {
  const file = join(root, "lock");
  writeFileSync(file, String(process.pid));
  await assert.rejects(withLock(() => {}, root), /under way/);
  // From before this process started.
  const before = Date.now() / 1000 - process.uptime() - 3600;
  utimesSync(file, before, before);
  assert.equal(await withLock(() => "taken", root), "taken");
});

test("the lock is held by one at a time, even when many ask at the same moment", async () => {
  // What a run that was killed left.
  writeFileSync(join(root, "lock"), "999999999");
  let inside = 0;
  let most = 0;
  let turns = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let i = 0; i < 100; i += 1) {
      try {
        await withLock(async () => {
          inside += 1;
          turns += 1;
          most = Math.max(most, inside);
          await new Promise((resolve) => { setTimeout(resolve, 1); });
          inside -= 1;
        }, root);
      } catch (error) {
        assert.equal(error.code, "BUSY");
        await new Promise((resolve) => { setTimeout(resolve, Math.random() * 3); });
      }
    }
  }));
  assert.ok(turns > 0);
  assert.equal(most, 1);
  assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("lock")), []);
});

test("two parts of the factory can save a run at the same time", async () => {
  const record = await openRecord("BLOG-9", root);
  await Promise.all(Array.from({ length: 20 }, (_, i) => {
    record.data.count = i;
    return record.save();
  }));
  assert.equal((await openRecord("BLOG-9", root)).data.count, 19);
});

test("two writes of the same file do not take the new file of each other, and the last one stays", async () => {
  const file = join(root, "a.json");
  await assert.rejects(writeJson(join(root, "none", "a.json"), {}), /ENOENT/);
  await Promise.all(Array.from({ length: 20 }, (_, i) => writeJson(file, { i })));
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { i: 19 });
  assert.deepEqual(readdirSync(root).filter((name) => name.endsWith(".new")), []);
});
