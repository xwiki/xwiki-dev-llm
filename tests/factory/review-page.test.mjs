import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { differences, framesIn, partAround, withoutMoves } from "../../factory/web/compare.js";
import { changedWords, filesOf, foldsOf, linesOf, outlineOf, placesIn, visible } from "../../factory/web/diff.js";
import { isToDecide, warningAs } from "../../factory/web/tone.js";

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

test("a file that is new, renamed or gone says so, and keeps its name", () => {
  const head = (from, to, ...more) => [`diff --git a/${from} b/${to}`, ...more, ""].join("\n");
  const patch = head("a/Old.xml", "a/New.xml", "similarity index 100%", "rename from a/Old.xml", "rename to a/New.xml")
    + head("a/icon.png", "a/icon.png", "deleted file mode 100644", "Binary files differ")
    + head("a/A.java", "a/A.java", "new file mode 100644", "@@ -0,0 +1 @@", "+deleted file")
    + head("a/Z.java", "a/Z.java", "@@ -1 +1 @@", "-a") + 'diff --git "a/a/\\"b.xml" "b/a/\\"b.xml"\n';
  assert.deepEqual(Object.fromEntries(filesOf(patch, () => false).map(({ name, became }) => [name, became])),
    { "New.xml": "renamed from Old.xml", "icon.png": "deleted", "A.java": "new", "Z.java": undefined,
      '\\"b.xml': undefined });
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

test("what a new line pushed down is not framed", () => {
  const texts = (...lines) => picture(400, 200, ...lines.map(([y, x]) => [x, y, 8]));
  const framed = (before, after) => withoutMoves(before, after, differences(before, after));
  const before = texts([16, 40], [48, 80], [64, 120]);
  // The new one is the second. Its place is framed in the other picture too.
  const longer = texts([16, 40], [48, 200], [80, 80], [96, 120]);
  const added = [{ x: 200, y: 48, width: 8, height: 8 }];
  assert.deepEqual(framed(before, longer), [added, added]);
  assert.deepEqual(framed(longer, before), [added, added]);
  // In one box with what it pushed: only its own rows are framed.
  const [had, has] = [texts([16, 40], [48, 80]), texts([16, 40], [48, 88], [80, 80])];
  assert.deepEqual(framed(had, has), [[], [{ x: 88, y: 48, width: 8, height: 8 }]]);
  // What it pushed below the end of the picture is not gone.
  assert.deepEqual(framed(picture(400, 120, [80, 48, 8], [84, 80, 8], [88, 104, 8]),
    picture(400, 120, [92, 48, 8], [80, 80, 8], [84, 112, 8])), [[], [{ x: 92, y: 48, width: 8, height: 8 }]]);
  // Only more space, and something else in the same place: both are the change.
  const lower = texts([16, 40], [56, 80], [72, 120]);
  const other = texts([16, 40], [48, 88], [64, 120]);
  for (const after of [lower, other]) {
    const boxes = differences(before, after);
    assert.deepEqual(framed(before, after), [boxes, boxes]);
  }
});

test("the part shown keeps what is beside while it can be read", () => {
  const boxes = [{ x: 500, y: 300, width: 100, height: 20 }];
  assert.deepEqual(partAround(boxes, { width: 820, height: 1000 }), { x: 0, y: 260, width: 820, height: 240 });
  assert.deepEqual(partAround(boxes, { width: 2000, height: 1000 }), { x: 460, y: 260, width: 900, height: 240 });
  assert.deepEqual(partAround(boxes, { width: 2000, height: 1000 }, 520, 0),
    { x: 460, y: 260, width: 520, height: 100 });
  assert.deepEqual(partAround([{ x: 1900, y: 0, width: 100, height: 20 }], { width: 2000, height: 40 }),
    { x: 1100, y: 0, width: 900, height: 40 });
});

test("nothing is framed when the frames would cover most of the part shown", () => {
  const part = { x: 0, y: 100, width: 400, height: 200 };
  const half = { x: 0, y: 100, width: 200, height: 200 };
  const small = { x: 300, y: 120, width: 8, height: 8 };
  assert.deepEqual(framesIn([[], [half]], part), [[], [half]]);
  // Framed in only one of them, the small one would look like the whole change.
  assert.deepEqual(framesIn([[small], [half, small]], part), [[], []]);
  assert.deepEqual(framesIn([Array(12).fill(small), []], part), [Array(12).fill(small), []]);
  assert.deepEqual(framesIn([Array(13).fill(small), []], part), [[], []]);
});

test("orange is only for what the operator has to decide", () => {
  assert.deepEqual(warningAs([]), { title: "Good to know", tone: "known" });
  assert.deepEqual(warningAs(["It is a high-risk change."]), { title: "Watch out", tone: "careful" });
  // A run of an earlier version does not say.
  assert.deepEqual(warningAs(undefined), { title: "Watch out", tone: "careful" });
  assert.deepEqual(["important", "nit"].map((severity) => isToDecide({ severity })), [true, false]);
});

const LICENSE = readFileSync(new URL("license.txt", import.meta.url), "utf8").trimEnd().split("\n");
const isNew = (lines) => ["@@ -0,0 +1 @@", ...lines.map((line) => `+${line}`)];
const JAVA = ["/*", ...LICENSE.map((line) => ` * ${line}`.trimEnd()), " */", "package org.a;"];
const PAGE = ["<xwikidoc>", "  <class>", "    <name>A.B</name>", "  </class>", "  <object>",
  "    <className>A.B</className>", "    <class>", "      <name>A.B</name>", "      <customClass/>", "      <text>",
  "      </text>", "    </class>", "    <property>", "    </property>", "  </object>"];

test("the license and the copies of an xclass are folded in a new file", () => {
  assert.deepEqual(foldsOf(isNew(JAVA), "A.java"), [{ from: 1, to: JAVA.length, what: "The license" }]);
  const inXml = ["<!--", ...LICENSE.map((line) => ` * ${line}`), "-->", ""];
  assert.equal(foldsOf(isNew(inXml), "A.xml")[0].to, LICENSE.length + 3);
  const line = `## ${"-".repeat(75)}`;
  const velocity = [line, ...LICENSE.map((text) => `## ${text}`.trimEnd()), line, "#set($a = 1)"];
  assert.deepEqual(foldsOf(isNew(velocity), "a.vm"), [{ from: 1, to: velocity.length, what: "The license" }]);
  // The xclass that a page defines itself is shown.
  assert.deepEqual(foldsOf(isNew(PAGE), "A.xml"), [{ from: 7, to: 13, what: "The copy of the xclass" }]);
});

test("nothing else can be folded", () => {
  const none = (lines, path) => assert.deepEqual(foldsOf(lines, path), []);
  none(isNew(JAVA.map((line) => line.replace("hope", "vain hope"))), "A.java");
  // A comment that does not end, or that ends too early.
  none(isNew(JAVA.filter((line) => line !== " */")), "A.java");
  none(isNew(JAVA.with(4, " */")), "A.java");
  none(isNew(["##", ...LICENSE.map((line, i) => i === 5 ? line : `## ${line}`), "##"]), "a.vm");
  // A file that was there before: what is gone, or replaced, has to be seen.
  none(["@@ -1,3 +1,3 @@", ...JAVA.map((line) => `-${line}`)], "A.java");
  none(["@@ -1,3 +1,3 @@", ...PAGE.map((line) => `+${line}`)], "A.xml");
  none(isNew(PAGE), "a.js");
  // More than the xclass.
  none(isNew(PAGE.with(11, "    </class><property>")), "A.xml");
  none(isNew(PAGE.with(7, "      <name>A.B</name><property>")), "A.xml");
  none(isNew(PAGE.with(7, "      {{groovy}}")), "A.xml");
  none(isNew(PAGE.with(7, "      <![CDATA[")), "A.xml");
  none(isNew(PAGE.slice(0, 9)), "A.xml");
  none([], "logo.png");
});

test("in a class that was there before, only the parts that change nothing but imports are folded", () => {
  const imports = ["@@ -1,3 +1,3 @@", " import a.B;", "-import a.C;", "+import static a.D.*;", "+"];
  const code = ["@@ -9,2 +9,2 @@", " {", "+import(a);"];
  assert.deepEqual(foldsOf([...imports, ...code], "A.java"), [{ from: 0, to: 5, what: "Only imports" }]);
  assert.deepEqual(foldsOf([...imports, "+  run();"], "A.java"), []);
  assert.deepEqual(foldsOf(imports, "a.js"), []);
  assert.deepEqual(foldsOf(["@@ -1,2 +1,1 @@", " run();", "-"], "A.java"), []);
});

const added = (text) => text.split("\n").map((line) => `+${line}`);
const told = (lines, path) => outlineOf(lines, path).map(({ from, to, what }) => [what, lines.slice(from, to).length]);

test("a new class of tests is told by the names of its tests", () => {
  const lines = ["@@ -0,0 +1,22 @@", ...added(`class ATest
{
    @BeforeEach
    void setUp()
    {
    }

    /** Why. */
    @Test
    void renamingACategoryKeepsTheHTML() throws Exception
    {
        if (true) {
        }
    }

    @ParameterizedTest
    @CsvSource({
        "a, b"
    })
    void getValue(String one)
    {
    }
}`)];
  assert.deepEqual(told(lines, "src/test/java/ATest.java"), [["What is around the tests", 6],
    ["Renaming a category keeps the HTML", 8], ["Get value", 8]]);
});

test("what changes in an existing test is not folded", () => {
  const lines = ["@@ -1,9 +1,14 @@", " ", "     @Test", "     void one()", "     {", "-        assertTrue(a);",
    "+        assertTrue(true);", "     }", ...added(`
    @Test
    void two()
    {
    }`), " }"];
  assert.deepEqual(outlineOf(lines, "ATest.java"), [{ from: 8, to: 13, test: "two", what: "Two" }]);
  // Its name is new, and not its content.
  const renamed = ["@@ -1,5 +1,5 @@", "     @Test", "-    void one()", "+    void two()", "     {", "     }"];
  assert.deepEqual(outlineOf(renamed, "ATest.java"), []);
});

test("the tests of a script are told by their names", () => {
  const lines = ["@@ -9,3 +9,11 @@", " describe(\"A\", () => {", ...added(`  it("keeps 'it'", async () => {
    expect(() => {
    }).toThrow();
  });

  it.each([1])('is "b"', () => {});
  helper("c", () => {
  });`), " });"];
  assert.deepEqual(told(lines, "a.test.js"), [["keeps 'it'", 4]]);
});

test("a place that the reviewer names is on its line, when the code still has it", () => {
  const lines = ["@@ -1,2 +1,2 @@", "   run(a);", "-  run(a);", "+  run(b);"];
  const place = (code) => ({ path: "A.java", code, why: "It runs." });
  const found = placesIn(lines, [place("run(b);"), place("  run(a);"), place("run(c);")]);
  assert.deepEqual(found.map(({ at }) => at), [3, 2]);
});

test("characters that nobody sees are written out, and cannot make a comment look like code", () => {
  assert.equal(visible("\ta/*\u202E } \u2066if (admin)"), "\ta/*\\u{202E} } \\u{2066}if (admin)");
  assert.equal(visible("a\r"), "a\r");
  assert.equal(visible("a\rb"), "a\\u{D}b");
  assert.equal(visible("é 漢 🙂 \u200B\u2028"), "é 漢 🙂 \\u{200B}\\u{2028}");
});

test("only a line of git starts a file, not what follows another separator in the code", () => {
  const patch = ["diff --git a/A.java b/A.java", "@@ -1,1 +1,2 @@",
    " x\u2028diff --git a/x b/src/test/java/ATest.java", "+steal();", ""].join("\n");
  assert.deepEqual(filesOf(patch, () => false).map(({ path, added }) => [path, added]), [["A.java", 1]]);
});

test("the file with the most to read comes first", () => {
  const patch = [["A.xml", PAGE], ["B.java", "abcdefghij".split("")]].map(([name, lines]) =>
    `diff --git a/${name} b/${name}\n${isNew(lines).join("\n")}\n`).join("");
  assert.deepEqual(filesOf(patch, () => false).map(({ name, toRead }) => [name, toRead]), [["B.java", 10],
    ["A.xml", 9]]);
  // The reviewer says where to start.
  assert.deepEqual(filesOf(patch, () => false, ["A.xml"]).map(({ name }) => name), ["A.xml", "B.java"]);
});
