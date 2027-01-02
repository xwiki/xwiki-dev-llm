import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { changesOnlyWords, comparePatches, limitPatch } from "../../factory/lib/patches.mjs";
import {
  buildFiles, openCopy, openEditor, readComments, readEdits, showDiff,
} from "../../factory/lib/review.mjs";
import { readChanges } from "../../factory/lib/sandbox.mjs";

let root;
let checkout;
let folder;
let fix;

const git = (cwd, ...args) => execFileSync("git",
  ["-c", "user.name=a", "-c", "user.email=a@example.org", "-c", "commit.gpgsign=false", ...args], { cwd });
const open = (more) => openCopy({ checkout, folder, fix, unsent: join(root, "unsent.patch"), ...more });
const read = (path) => readFileSync(join(folder, path), "utf8");

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "factory-review-test-")));
  checkout = join(root, "checkout");
  folder = join(root, "review");
  execFileSync("git", ["init", "--quiet", checkout]);
  writeFileSync(join(checkout, "Page.xml"), "one\ntwo\nthree\n");
  writeFileSync(join(checkout, "Other.java"), "other\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Start");
  writeFileSync(join(checkout, "Page.xml"), "one\n2\nthree\n");
  writeFileSync(join(checkout, "PageTest.java"), "test\n");
  git(checkout, "add", "--all");
  fix = git(checkout, "diff", "--cached", "--binary");
  git(checkout, "reset", "--quiet", "--hard");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("the copy has the whole code with the fix, which stays uncommitted", async () => {
  assert.equal(await open(), false);
  assert.equal(read("Page.xml"), "one\n2\nthree\n");
  assert.equal(read("Other.java"), "other\n");
  assert.match(git(folder, "diff", "HEAD", "--stat").toString(), /2 files changed/);
  assert.equal(readFileSync(join(checkout, "Page.xml"), "utf8"), "one\ntwo\nthree\n");
  assert.equal((await readEdits(folder, fix)).edits.length, 0);
});

test("comments, corrections and new files are seen, whatever is staged; an editor's own files are not", async () => {
  await open();
  writeFileSync(join(folder, "Page.xml"), "one\n2 // REVIEW: why?\nthree\n");
  writeFileSync(join(folder, "New.java"), "new\n");
  git(folder, "add", "New.java");
  mkdirSync(join(folder, ".idea"));
  writeFileSync(join(folder, ".idea", "workspace.xml"), "mine");
  writeFileSync(join(folder, "x.iml"), "mine");
  const { patch, edits } = await readEdits(folder, fix);
  assert.match(edits.toString(), /^-2\n\+2 \/\/ REVIEW: why\?$/m);
  assert.match(edits.toString(), /^\+new$/m);
  assert.doesNotMatch(edits.toString(), /PageTest|mine/);
  const changes = await readChanges(checkout, "HEAD", patch);
  assert.deepEqual(changes.map(({ path }) => path), ["New.java", "Page.xml", "PageTest.java"]);
});

test("a test class that only gets more tests is told from one whose older tests change", async () => {
  let path = "a/src/test/java/ATest.java";
  const method = (name, ...body) => ["    @Test", `    void ${name}()`, "    {", ...body, "    }"];
  const type = (...members) => `${["class ATest", "{", "    private int a;", "", ...members, "}"].join("\n")}\n`;
  const write = (text) => {
    mkdirSync(join(checkout, dirname(path)), { recursive: true });
    writeFileSync(join(checkout, path), text);
  };
  const commit = () => {
    write(type(...method("one", "        a();", "", "        b();"), "", ...method("two", "        c();")));
    git(checkout, "add", path);
    git(checkout, "commit", "-qm", "test");
  };
  commit();
  const grows = async (text) => {
    write(text);
    const patch = git(checkout, "diff", "--", path);
    git(checkout, "checkout", "-q", "--", path);
    return (await readChanges(checkout, "HEAD", patch))[0].grows ?? false;
  };
  const [one, two] = [method("one", "        a();", "", "        b();"), method("two", "        c();")];
  const three = method("three", "        a();");
  assert.equal(await grows(type(...one, "", ...three, "", ...two)), true);
  assert.equal(await grows(type("    private int b;", "", ...one, "", ...two, "", ...three)), true);
  // What is above the class counts for its older tests.
  assert.equal(await grows(`@ComponentList(A.class)\n${type(...one, "", ...two, "", ...three)}`), false);
  // Older tests that do more, that no longer run, or that are gone.
  assert.equal(await grows(type(...one, "", ...method("two", "        c();", "        d();"), "", ...three)), false);
  assert.equal(await grows(type("    @Disabled", ...one, "", ...two)), false);
  assert.equal(await grows(type(...one, "", ...three)), false);
  // A new method that runs around the older ones.
  for (const annotation of ["@BeforeEach", "@AfterAll", "@Before", "@AfterClass", "@Override"]) {
    const around = [`    ${annotation}`, ...three.slice(1)];
    assert.equal(await grows(type(...one, "", ...two, "", ...around)), false, annotation);
  }
  for (const start of ["public ATest()", "static", "@Rule public A a = b;"]) {
    assert.equal(await grows(type(`    ${start}`, "    {", "    }", "", ...one, "", ...two)), false, start);
  }
  const inside = method("three", "        new A() {", "            @Override", "            void b() {}", "        };");
  assert.equal(await grows(type(...one, "", ...two, "", ...inside)), true);
  path = "a-test/a-test-pageobjects/src/main/java/APage.java";
  commit();
  assert.equal(await grows(type(...one, "", ...two, "", ...three)), true);
  path = "a/src/main/java/A.java";
  commit();
  assert.equal(await grows(type(...one, "", ...two, "", ...three)), false);
});

test("JavaScript tests that are only added are told from a change that can reach the older ones", async () => {
  const path = "a/src/one.test.js";
  const it = (name, ...body) => [`  it("${name}", async () => {`, ...body.map((line) => `    ${line}`), "  });"];
  const group = (name, ...lines) => [`describe("${name}", () => {`, ...lines, "});"];
  const file = (...lines) => `${['import { a } from "a";', "", ...lines].join("\n")}\n`;
  const [one, two] = [it("one", "expect(a()).toBe(1);"), it("two", "await a();", "expect(a()).toBe(2);")];
  const write = (text) => {
    mkdirSync(join(checkout, "a/src"), { recursive: true });
    writeFileSync(join(checkout, path), text);
  };
  write(file(...group("A", ...one, "", ...two)));
  git(checkout, "add", path);
  git(checkout, "commit", "-qm", "script test");
  const grows = async (text) => {
    write(text);
    const patch = git(checkout, "diff", "--", path);
    git(checkout, "checkout", "-q", "--", path);
    return (await readChanges(checkout, "HEAD", patch))[0].grows ?? false;
  };
  const three = it("three", "expect(a()).toBe(3);");
  const setUp = ["  beforeEach(() => {", "    a();", "  });", ""];
  assert.equal(await grows(file(...group("A", ...one, "", ...three, "", ...two))), true);
  assert.equal(await grows(file('import { b } from "b";', ...group("A", ...one, "", ...two), "",
    "// Why.", ...group("B", ...setUp, ...three))), true);
  assert.equal(await grows(file(...group("A", ...one, "", ...two, '  it("short", () => expect(a()).toBe(3));'))), true);
  const older = group("A", ...one, "", ...two);
  const shared = (name) => [`async function ${name}(): Promise<void> {`, "  await a();", "}", ""];
  assert.equal(await grows(file("type B = {", "  b?: string;", "};", "", ...shared("b"), ...older)), true);
  // What runs before the older tests, in place of what they use, or instead of them.
  assert.equal(await grows(file(...older, "", ...shared("expect"))), false);
  assert.equal(await grows(file(...shared("b").with(1, '  vi.mock("a");'), ...older)), false);
  assert.equal(await grows(file("function b() {} beforeEach(() => a()); {", "}", "", ...older)), false);
  assert.equal(await grows(file("const b = {", "  b: a(),", "};", "", ...older)), false);
  assert.equal(await grows(file(...group("A", ...setUp, ...one, "", ...two))), false);
  assert.equal(await grows(file('vi.mock("a");', ...group("A", ...one, "", ...two))), false);
  assert.equal(await grows(file(...group("A", ...one, "", ...two), ...group("B", '  vi.mock("a");', ...three))), false);
  for (const alone of ["it.only", "it.concurrent.only", "fit"]) {
    const only = three.map((line) => line.replace("it(", `${alone}(`));
    assert.equal(await grows(file(...group("A", ...one, "", ...two, "", ...only))), false);
    assert.equal(await grows(file(...group("A", ...one, "", ...two), "", ...group("B", ...only))), false, alone);
  }
  assert.equal(await grows(file(...group("A", ...one, "", ...two), "",
    ...group("B", "  beforeAll(() => {", "    vi.useFakeTimers();", "  });", ...three))), false);
  // An older test that does more, that expects something else, or that is gone.
  assert.equal(await grows(file(...group("A", ...it("one", "expect(a()).toBe(1);", "a();"), "", ...two))), false);
  assert.equal(await grows(file(...group("A", ...it("one", "expect(a()).toBe(4);"), "", ...two))), false);
  assert.equal(await grows(file(...group("A", ...one, "", ...three))), false);

  const typed = (...members) => file("type Options = {", "  a: string;", ...members, "};", "const options = {",
    "  a: 1,", "};", ...older);
  write(typed());
  git(checkout, "commit", "-qam", "typed script test");
  assert.equal(await grows(typed("  b?: (text: string) => void;")), true);
  assert.equal(await grows(typed('  }; vi.mock("a"); type Other = {')), false);
  assert.equal(await grows(typed().replace("  a: 1,", "  a: 1,\n  b: 2,")), false);
});

test("a test that only gets more statements is told from one whose older checks can change", async () => {
  const adds = async (path, before, after) => {
    const write = (lines) => writeFileSync(join(checkout, path), `${lines.join("\n")}\n`);
    mkdirSync(join(checkout, dirname(path)), { recursive: true });
    write(before);
    git(checkout, "add", path);
    git(checkout, "commit", "-qm", "older", "--allow-empty");
    write(after);
    const patch = git(checkout, "diff", "--", path);
    git(checkout, "checkout", "-q", "--", path);
    return (await readChanges(checkout, "HEAD", patch))[0].adds ?? false;
  };
  const java = ["import a.B;", "", "class ATest", "{", "    @Test", "    void one()", "    {", "        a = b();",
    "        // Why.", "        assertEquals(List.of(", '            "x"),', "            a);", "    }", "}"];
  // Adds `lines` under the line `after` of `older`.
  const under = (older, after, ...lines) => older.toSpliced(older.indexOf(after) + 1, 0, ...lines);
  const inJava = (after, ...lines) => adds("a/src/test/java/ATest.java", java, under(java, after, ...lines));
  assert.equal(await inJava("            a);", "        assertEquals(2, c);"), true);
  assert.equal(await inJava("    {", "        when(this.c.d()).thenReturn(2);"), true);
  assert.equal(await inJava("import a.B;", "import a.C;"), true);
  assert.equal(await inJava("    }", "", "    @Test", "    void two()", "    {", "        c();", "    }"), true);
  assert.equal(await inJava("        // Why.", "        // More."), true);
  assert.equal(await inJava("        assertEquals(List.of(", '            "w",'), false);
  for (const line of ["        return;", "        if (c)", "        /*", "        try {", "    @BeforeEach",
    "        assertThrows(A.class, () ->"]) {
    assert.equal(await inJava("        a = b();", line), false, line);
  }
  // Older checks that no longer run, or that are now expected to fail.
  const around = (older, first, last, open, close) => under(under(older, first, open), last, close);
  const aroundJava = (open, close) => adds("a/src/test/java/ATest.java", java,
    around(java, "        a = b();", "            a);", open, close));
  for (const [open, close] of [["        /**", "         */"], ["        {", "        }"],
    ["        assertThrows(AssertionError.class, () -> {", "        });"],
    ["        Runnable unused = () -> {", "        };"], ["        }", "        void unused() {"]]) {
    assert.equal(await aroundJava(open, close), false, open);
  }
  const helper = ["", "    private int c(int d)", "    {", "        if (d > 1) {", "            return 1;", "        }",
    "        return d;", "    }"];
  assert.equal(await inJava("    }", ...helper), true);
  assert.equal(await inJava("        a = b();", "        if (d) {", "            return;", "        }"), false);
  assert.equal(await inJava("        a = b();", "        d(() -> {", "            return 1;", "        });"), true);
  const comment = ["class ATest", "{", "    /* Off:", "    b();", "     */", "    int a;", "}"];
  assert.equal(await adds("a/src/test/java/ATest.java", comment, comment.toSpliced(4, 1)), false);
  // A method of a page object that does more changes every test that calls it.
  assert.equal(await adds("a-test/a-test-pageobjects/src/main/java/APage.java", java,
    under(java, "        a = b();", "        c();")), false);
  const moved = java.with(7, "        a = c();");
  assert.equal(await adds("a/src/test/java/ATest.java", java, moved), false);
  assert.equal(await adds("a/src/test/java/ATest.java", java, java.with(8, "        // Because.")), true);

  const script = ["import {", "  a,", '} from "a";', "", 'test("one", () => {', "  const b = a(`", "    x;", "  `);",
    "  expect(b).toEqual({", "    c: 1,", "  });", "});"];
  const inScript = (after, ...lines) => adds("a/src/one.test.ts", script, under(script, after, ...lines));
  assert.equal(await inScript("  });", "  expect(b).not.toContain(2);"), true);
  assert.equal(await inScript('test("one", () => {', "  a.d = false;"), true);
  assert.equal(await inScript("  a,", "  d,"), true);
  assert.equal(await inScript("});", "", 'test.each([4])("two", (d) => {', "  expect(a(d)).toBe(d);", "});"), true);
  assert.equal(await inScript("  expect(b).toEqual({", "    d: 2,"), false);
  assert.equal(await inScript("    c: 1,", "    d: 2,"), false);
  assert.equal(await inScript("    x;", "    y;"), false);
  assert.equal(await inScript('} from "a";', "beforeEach(() => a());"), false);
  assert.equal(await inScript('} from "a";', 'vi.mock("a");'), false);
  for (const [open, close] of [["  function unused() {", "  }"], ["  expect(() => {", "  }).toThrow();"]]) {
    assert.equal(await adds("a/src/one.test.ts", script, around(script, "  `);", "  });", open, close)), false, open);
  }
  for (const line of ["  return a;", "  return;"]) assert.equal(await inScript("  `);", line), false, line);
  assert.equal(await inScript('} from "a";', "", "function c(d) {", "  return a(d);", "}"), true);
  // Only code: one more line of what a page or a file holds can be what is expected.
  assert.equal(await adds("a/src/test/resources/a.test", ["a"], ["a", "b;"]), false);
});

test("the next fix replaces the copy in place, and work that was not sent is kept", async () => {
  await open();
  writeFileSync(join(folder, "Page.xml"), "sent\n");
  mkdirSync(join(folder, ".idea"));
  writeFileSync(join(folder, ".idea", "workspace.xml"), "mine");
  const { patch: sent } = await readEdits(folder, fix);
  assert.equal(await open({ sent }), false);
  assert.equal(read("Page.xml"), "one\n2\nthree\n");
  assert.equal(read(".idea/workspace.xml"), "mine");
  assert.equal(existsSync(join(root, "unsent.patch")), false);
  writeFileSync(join(folder, "Late.java"), "late\n");
  assert.equal(await open({ sent }), true);
  assert.equal(existsSync(join(folder, "Late.java")), false);
  assert.match(readFileSync(join(root, "unsent.patch"), "utf8"), /^\+late$/m);
});

test("a symbolic link added in the copy is refused before it is sent", async () => {
  await open();
  symlinkSync("/etc/hosts", join(folder, "link"));
  await assert.rejects(readChanges(folder, "HEAD", (await readEdits(folder, fix)).patch), /symbolic link/);
});

test("a patch can be limited to some files", async () => {
  const part = await limitPatch(checkout, "HEAD", fix, ["PageTest.java"]);
  assert.deepEqual((await readChanges(checkout, "HEAD", part)).map(({ path }) => path), ["PageTest.java"]);
});

test("the files that an editor may run are found", () => {
  const paths = ["pom.xml", "ui/pom.xml", "a/build.gradle.kts", "a/package.json", "a/Blog/pom.xml.vm", "A.java"];
  assert.deepEqual(buildFiles(paths.map((path) => ({ path }))), paths.slice(0, 4));
});

const OUTPUT = (comments, count) => ["difit server started on http://localhost:4966", "",
  "Comments from review session:", "=".repeat(50), comments, "=".repeat(50), `Total comments: ${count}`, ""].join("\n");

test("the comments are read from what the viewer prints, even when they look like its own lines", () => {
  const comments = `a/B.java:L3\nWhy?\n=====\na/C.xml:L4-L6\n${"=".repeat(50)}\nTotal comments: none`;
  assert.equal(readComments(OUTPUT(comments, 2)), comments);
  assert.equal(readComments("difit server started\nClient disconnected"), "");
});

test("the viewer runs on the copy, and its failure is told", async () => {
  await open();
  const program = join(root, "viewer.mjs");
  const said = [];
  writeFileSync(program, `console.log(${JSON.stringify(OUTPUT("X:L1\nHm", 1))}
    .replace("Hm", process.cwd() + " " + process.argv.slice(2).join(" ")));`);
  const comments = await showDiff(folder, { fresh: true, say: (text) => said.push(text), program });
  assert.equal(comments, `X:L1\n${folder} . --clean`);
  assert.match(said[0], /http:\/\/localhost:4966/);
  // The operator stops the run while the viewer starts: it ends, and nothing else does.
  writeFileSync(program, 'console.log("started on http://localhost:1"); setInterval(() => {}, 1000);');
  await assert.rejects(showDiff(folder, { program, say: () => {
    throw new Error("You stopped it.");
  } }), /You stopped it/);
  writeFileSync(program, 'console.error("no port"); process.exit(1);');
  await assert.rejects(showDiff(folder, { say: () => {}, program }), /no port/);
});

test("the editor's command gets the folder, and one that is missing is told", async () => {
  const mark = join(root, "opened");
  await openEditor(`touch ${mark}`, join(root, "folder"));
  for (let i = 0; i < 50 && !existsSync(join(root, "folder")); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(existsSync(mark) && existsSync(join(root, "folder")));
  await assert.rejects(openEditor("no-such-editor", folder), /could not be started/);
});

test("what changed between two fixes is only that", async () => {
  await open();
  writeFileSync(join(folder, "Page.xml"), "one\n2\n3\n");
  const { patch } = await readEdits(folder, fix);
  await assert.rejects(comparePatches(checkout, "HEAD", fix, Buffer.alloc(0)), /patch/);
  const text = await comparePatches(checkout, "HEAD", fix, patch);
  assert.match(text, /^-three\n\+3$/m);
  assert.doesNotMatch(text, /PageTest/);
});

test("a comment or a silenced warning in Java changes nothing in what runs", async () => {
  const before = "class A\n{\n    int a = 1;\n}\n";
  const change = async (path, content, old = before) => {
    const repository = mkdtempSync(join(root, "words-"));
    git(repository, "init", "-q");
    if (old) writeFileSync(join(repository, path), old);
    writeFileSync(join(repository, "other"), "");
    git(repository, "add", "-A");
    git(repository, "commit", "-q", "-m", "a");
    writeFileSync(join(repository, path), content);
    git(repository, "add", "-A");
    const patch = git(repository, "diff", "--cached", "HEAD");
    return changesOnlyWords(await comparePatches(repository, "HEAD", undefined, patch, { whole: true }));
  };
  const inside = (line) => before.replace("    int", `${line}\n    int`);
  for (const line of ["    // Why.", "", '    @SuppressWarnings("java:S1")', '    @SuppressWarnings({ "a", "b" })',
    "    /** The value. */", "    /**\n     * The value.\n     */",
    '    @SuppressWarnings(value = "a")']) assert.equal(await change("A.java", inside(line)), true, line);
  for (const line of ["    int b; // Why.", "    * 2", '    @SuppressWarnings("a") int b;', "    @Deprecated",
    '    String b = "// Shown";', '    String b = "@SuppressWarnings(1)";', "    /**\n     */ * 2",
    "    /* a */ int b; /* c */"]) assert.equal(await change("A.java", inside(line)), false, line);
  assert.equal(await change("A.java", before.replace("1", "2")), false);
  assert.equal(await change("A.java", before.replace("1", '"a  b"'), before.replace("1", '"a b"')), false);
  const text = `${before}String b = """\n${"line\n".repeat(9)}`;
  assert.equal(await change("A.java", `${text}// Shown\n""";\n`, `${text}""";\n`), false);
  assert.equal(await change("A.java", inside("    // \\u000a b();")), false);
  assert.equal(await change("A.xml", inside("// Shown to users")), false);
  assert.equal(await change("A.java", "// New\n", null), false);
});

test("the reviewer's findings are shown on their lines, and only what the operator answers comes back", async () => {
  await open();
  const program = join(root, "viewer.mjs");
  // Prints its comments as the real viewer does, with an answer to the second one.
  writeFileSync(program, `const given = process.argv.filter((arg) => arg.startsWith("{")).map((arg) => JSON.parse(arg));
    const texts = given.map(({ filePath, position, body }) => filePath + ":L" + position.line + "\\n" + body);
    texts[1] += "\\nReply 1 (User)\\nI disagree";
    console.log(["Comments from review session:", "=".repeat(50), texts.join("\\n=====\\n"), "=".repeat(50),
      "Total comments: 2"].join("\\n"));`);
  const findings = [1, 2].map((number) => ({ number, severity: "nit", title: "Name", path: "Page.xml", line: number,
    detail: "First\n=====\nSecond" }))
    .concat({ number: 3, severity: "nit", title: "T", path: "A", line: 0, detail: "" });
  const comments = await showDiff(folder, { say: () => {}, program, findings });
  assert.doesNotMatch(comments, /nit: T/);
  assert.match(comments, /^Page\.xml:L2\nReviewer, 2\. nit: Name[\s\S]*I disagree$/);
});
