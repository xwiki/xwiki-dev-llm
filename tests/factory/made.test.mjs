import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { earlierFiles, keepFiles, madeFile, takeFiles } from "../../factory/lib/made.mjs";

/** A sandbox whose `~/files` lists `files`: `[type, name, content, size]`. */
const box = (files) => async (command, args) => {
  const name = args.at(-2);
  const found = files.find(([, file]) => file === name);
  const listed = files.map(([type, file, content, size]) => `${type} ${size ?? content.length} ${file}\0`).join("");
  return { code: 0, stderr: "", stdout: Buffer.from(found ? found[2] : listed) };
};

test("only new or changed files are taken, and the operator knows of the others", async () => {
  const { files, left } = await takeFiles("factory-x", { "same.png": Buffer.from("a"), "new.html": Buffer.from("old") },
    box([["f", "same.png", "a"], ["f", "new.html", "b"], ["d", "folder", ""], ["l", "link.png", "/etc/passwd"],
      ["f", "caf\u00e9.png", "c"], ["f", ".hidden", "c"], ["f", "film.mov", "", 6 * 1024 * 1024]]));
  assert.deepEqual(Object.entries(files).map(([name, content]) => [name, content.toString()]), [["new.html", "b"]]);
  assert.deepEqual(left, ["folder: it is not a file", "link.png: it is not a file",
    "caf\u00e9.png: its name is not accepted", ".hidden: its name is not accepted", "film.mov: it is too large"]);
  // The name of a member that every object has.
  const { files: named } = await takeFiles("factory-x", {}, box([["f", "constructor", "a"]]));
  assert.deepEqual(Object.keys(named), ["constructor"]);
  const many = await takeFiles("factory-x", {}, box(Array.from({ length: 22 }, (_, i) => ["f", `${i}.png`, "a"])));
  assert.deepEqual([Object.keys(many.files).length, many.left.length], [20, 2]);
});

test("a kept file is served as what it is, without letting it do anything", async () => {
  const root = mkdtempSync(join(tmpdir(), "factory-made-"));
  try {
    const said = [{ by: "operator" }, { by: "claude", files: ["a.html", "a.svg", "a.zip"] }, { by: "operator" },
      { by: "claude", files: ["a.html"] }];
    const record = { data: { triageTalk: { said } }, path: (...names) => join(root, ...names) };
    await keepFiles(record, "triage", 1, { "a.html": "one", "a.svg": "s", "a.zip": "z", "secret.txt": "x" });
    await keepFiles(record, "triage", 3, { "a.html": "two" });
    const get = (name, at = "1", of = "triage") => madeFile(record, { of, at, name });
    const page = await get("a.html");
    assert.equal(page.content.toString(), "one");
    assert.match(page.headers["Content-Security-Policy"], /^sandbox; default-src 'none'/);
    assert.equal((await get("a.svg")).headers["Content-Type"], "image/svg+xml");
    assert.match((await get("a.zip")).headers["Content-Disposition"], /^attachment/);
    for (const asked of [["secret.txt"], ["../run.json"], ["a.html", "0"], ["a.html", "length"], ["a.html", "1", "x"],
      ["a.html", "1", "constructor"], ["a.zip", "3"]]) {
      assert.equal(await get(...asked), undefined, String(asked));
    }
    // The last version of each goes to the next session.
    const earlier = await earlierFiles(record, "triage", said);
    assert.deepEqual([Object.keys(earlier), earlier["a.html"].toString()], [["a.html", "a.svg", "a.zip"], "two"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
