import assert from "node:assert/strict";
import { test } from "node:test";
import { differences, partAround } from "../../factory/web/compare.js";
import { changedWords, filesOf, linesOf } from "../../factory/web/diff.js";

const isTest = (path) => path.includes("/src/test/");
const file = (path, ...lines) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${
  lines.join("\n")}\n`;

test("the files of a patch come with the code first, then a pom, then the tests", () => {
  const patch = file("ui/src/test/java/ATest.java", "+a", "+b", "+c") + file("ui/pom.xml", "-1", "+2")
    + file("ui/src/main/java/Small.java", "+a") + file("ui/src/main/java/Big.java", "-a", "+b", "+c");
  const files = filesOf(patch, isTest);
  assert.deepEqual(files.map(({ name }) => name), ["Big.java", "Small.java", "pom.xml", "ATest.java"]);
  assert.deepEqual([files[0].module, files[0].added, files[0].removed, files[3].test], ["ui", 2, 1, true]);
  assert.deepEqual([files[2].module, filesOf("diff --git a/a.png b/a.png\nBinary files differ\n", isTest)[0].lines],
    ["ui", []]);
});

test("only the words that changed are marked, in lines that have enough in common", () => {
  assert.deepEqual(changedWords("render(\"${a}x\")", "render(\"$!{a}x\")"),
    [[["render(\"${a}x\")", false]], [["render(\"$", false], ["!", true], ["{a}x\")", false]]]);
  // A space more is nothing to look at.
  assert.deepEqual(changedWords("#set($a)", "#set ($a)")[1], [["#set ($a)", false]]);
  assert.equal(changedWords("return null;", "for (String one : names) {"), undefined);
  assert.equal(changedWords("a ".repeat(500), "a ".repeat(501)), undefined);
});

test("a line that is gone goes with the new one that is like it, and no text is lost", () => {
  const lines = ["@@ -1 +1 @@", " same", "-int count = 1;", "-foo();", "+// Why", "+int count = 2;", " end"];
  const shown = linesOf(lines);
  assert.deepEqual(shown.map(({ parts }) => parts.map(([text]) => text).join("")), lines);
  assert.deepEqual(shown.map(({ kind }) => kind), ["hunk", undefined, "del", "del", "add", "add", undefined]);
  const marked = shown.map(({ parts }) => parts.filter(([, changed]) => changed).map(([text]) => text).join());
  assert.deepEqual(marked, ["", "", "1", "", "", "2", ""]);
  assert.deepEqual(linesOf(["-a = 1;"]).map(({ kind }) => kind), ["del"]);
});

test("a block that is all new is shown at once, however long", () => {
  const long = (mark, word) => Array.from({ length: 400 }, (_, i) => `${mark}${`${word}${i} `.repeat(150)}`);
  const start = performance.now();
  const shown = linesOf([...long("-", "old"), ...long("+", "new")]);
  assert.equal(shown.every(({ parts }) => parts.length === 1), true);
  // Comparing all with all took minutes.
  assert.ok(performance.now() - start < 3000);
});

/** A white picture with black squares, as [x, y, side]. */
const picture = (width, height, ...squares) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [left, top, side] of squares) {
    for (let y = top; y < top + side; y += 1) data.fill(0, (y * width + left) * 4, (y * width + left + side) * 4);
  }
  return { width, height, data };
};

test("two screenshots differ where something was added, moved or is longer", () => {
  const before = picture(400, 200, [16, 16, 8]);
  assert.deepEqual(differences(before, picture(400, 200, [16, 16, 8])), []);
  assert.deepEqual(differences(before, picture(400, 200, [16, 16, 8], [200, 80, 8])),
    [{ x: 200, y: 80, width: 8, height: 8 }]);
  // What is close is one difference.
  assert.deepEqual(differences(before, picture(400, 200, [16, 16, 8], [200, 80, 8], [224, 80, 8])),
    [{ x: 200, y: 80, width: 32, height: 8 }]);
  assert.deepEqual(differences(before, picture(400, 240, [16, 16, 8])), [{ x: 0, y: 200, width: 400, height: 40 }]);
});

test("the part shown keeps what is beside while it can be read", () => {
  const boxes = [{ x: 500, y: 300, width: 100, height: 20 }];
  assert.deepEqual(partAround(boxes, { width: 820, height: 1000 }), { x: 0, y: 260, width: 820, height: 100 });
  assert.deepEqual(partAround(boxes, { width: 2000, height: 1000 }), { x: 460, y: 260, width: 900, height: 100 });
  assert.deepEqual(partAround(boxes, { width: 2000, height: 1000 }, 520), { x: 460, y: 260, width: 520, height: 100 });
  assert.deepEqual(partAround([{ x: 1900, y: 0, width: 100, height: 20 }], { width: 2000, height: 40 }),
    { x: 1100, y: 0, width: 900, height: 40 });
});
