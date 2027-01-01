import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  PICTURE, mayShow, problemWithViews, sendPictures, showPrompt, shown, startSites, takePictures,
} from "../../factory/lib/show.mjs";
import { run } from "../../factory/lib/sbx.mjs";
import { TRY_ANSWER, problemWithTry } from "../../factory/lib/try.mjs";

const HEADER = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const png = (text) => Buffer.concat([HEADER, Buffer.from(text.padEnd(9))]);
const WEBM = Buffer.from("1a45dfa39f", "hex");
const VIEW = { title: "Home", look: "The button", before: "before.png", after: "after.png", foundBefore: "A button",
  foundAfter: "None" };
const DONE = { outcome: "done", problem: "", views: [VIEW] };
const PICTURES = { "before.png": png("one"), "after.png": png("two") };
const change = (path) => ({ path });

test("pictures are for a fix that touches a page or a style, or that a browser tests", () => {
  const no = { functionalTests: [] };
  assert.equal(mayShow([change("ui/src/main/resources/Blog/A.xml")], no), true);
  assert.equal(mayShow([change("ui/src/main/java/A.java"), change("ui/src/test/resources/A.xml")], no), false);
  assert.equal(mayShow([change("ui/src/main/java/A.java")], { functionalTests: [{}] }), true);
});

test("views that do not show the fix are refused", () => {
  const check = (more, pictures = PICTURES) => problemWithViews({ ...DONE, ...more }, pictures);
  assert.equal(check({}), undefined);
  assert.match(check({ views: [] }), /no view/);
  assert.match(check({ views: [VIEW, VIEW] }), /its own file name/);
  assert.match(check({ views: [{ ...VIEW, after: "tried-x.png" }] }), /starts with `tried-`/);
  assert.match(check({}, { "before.png": png("one") }), /no PNG picture .*after\.png/);
  assert.match(check({}, { "before.png": png("one"), "after.png": png("one") }), /are the same/);
  assert.match(check({ views: [{ ...VIEW, foundAfter: "A button " }] }), /the same thing in both/);
  const steps = [{ does: "Opens the menu", before: "one.png", after: "two.png" }];
  assert.match(check({ views: [{ ...VIEW, steps }] }), /no PNG picture .*one\.png/);
  // Nothing differs yet while users get there.
  assert.equal(check({ views: [{ ...VIEW, steps }] },
    { ...PICTURES, "one.png": png("same"), "two.png": png("same") }), undefined);
  assert.match(check({ views: [{ ...VIEW, steps: [{ ...steps[0], after: "after.png" }] }] }), /its own file name/);
  const video = [{ before: "before.webm", after: "after.webm" }];
  assert.match(check({ views: [{ ...VIEW, video }] }), /no WebM video .*before\.webm/);
  assert.match(check({ views: [{ ...VIEW, video: [{ ...video[0], after: "before.webm" }] }] }), /its own file name/);
  const recorded = (after) => check({ views: [{ ...VIEW, video }] },
    { ...PICTURES, "before.webm": WEBM, "after.webm": after });
  assert.match(recorded(WEBM), /The two videos of .* are the same/);
  assert.equal(recorded(Buffer.concat([WEBM, Buffer.from("other")])), undefined);
  assert.match(check({ outcome: "nothing", views: [] }), /Say in `problem`/);
  assert.equal(check({ outcome: "nothing", problem: "Only in the logs.", views: [] }), undefined);
});

test("what the tester answers can be shown", () => {
  const wrong = { title: "It is cut.", what: "The title.", cause: "fix", steps: "Open the page.",
    picture: "tried-x.png" };
  const checks = [{ what: "The page.", before: "", after: "It works.", change: "none", result: "wrong" }];
  assert.equal(problemWithTry({ checks, wrong: [wrong] }, { "tried-x.png": png("one") }), undefined);
  assert.match(problemWithTry({ checks, wrong: [wrong] }, {}), /no PNG picture/);
  assert.match(problemWithTry({ checks, wrong: [{ ...wrong, picture: "", steps: " " }] }, {}),
    /how to see this: It is cut/);
  assert.match(problemWithTry({ checks, wrong: [] }, {}), /does not say what is wrong with this: The page\./);
  // The operator reads the difference: it must be there.
  const differs = (now) => problemWithTry({ checks: [{ ...checks[0], result: "right", before: "Cut.", change: "other",
    after: now }], wrong: [] }, {});
  assert.deepEqual([differs("Whole."), differs("Cut.")?.slice(-9), differs("")?.slice(-9)],
    [undefined, "The page.", "The page."]);
  assert.match(problemWithTry({ checks: [{ ...checks[0], result: "right" }], wrong: [],
    angles: { rights: { how: "ran", why: "The same." }, narrow: { how: "notChecked", why: " " } } }, {}),
  /does not say what you saw, or why not, for: narrow\./);
  const told = (found, more) => problemWithTry({ checks: [{ ...checks[0], result: "right" }], wrong: [], ...more,
    expected: found }, {}, ["It is kept."]);
  const found = { holds: false, how: "ran", why: "Gone." };
  // What was expected is a check of its own.
  assert.equal(problemWithTry({ checks: [], wrong: [], expected: [{ ...found, holds: true }] }, {}, ["It is kept."]),
    undefined);
  assert.match(told([]), /has 0 answers for the 1 things expected/);
  assert.match(told([{ ...found, why: " " }]), /does not say what you saw for this one: It is kept\./);
  assert.match(told([found]), /which was expected: It is kept\./);
  assert.equal(told([{ ...found, how: "notChecked" }]), undefined);
  const { pattern } = TRY_ANSWER.properties.wrong.items.properties.picture;
  const longest = `tried-${"a".repeat(30)}.png`;
  assert.ok(new RegExp(pattern).test(longest) && PICTURE.test(longest));
  assert.ok(!new RegExp(pattern).test(`tried-${"a".repeat(31)}.png`));
});

test("only PNG pictures and WebM videos of a reasonable size leave the sandbox", async () => {
  const files = { "before.png": png("one"), "after.png": Buffer.from("<svg onload=alert(1)></svg>, and more text") };
  const runner = async (program, args) => {
    const file = args.at(-2);
    return { code: files[file] ? 0 : 1, stdout: files[file] ?? Buffer.alloc(0), stderr: "" };
  };
  assert.deepEqual(Object.keys(await takePictures("box", ["before.png", "after.png"], runner)), ["before.png"]);
  files["before.png"] = Buffer.concat([png("one"), Buffer.alloc(3 * 1024 * 1024)]);
  assert.deepEqual(await takePictures("box", ["before.png", "after.png"], runner), {});
  assert.deepEqual(await takePictures("box", ["none.png"], runner), {});
  // What a file is must be what its name says: the page sends it as such.
  Object.assign(files, { "a.webm": WEBM, "b.webm": png("one"), "c.png": WEBM });
  assert.deepEqual(Object.keys(await takePictures("box", ["a.webm", "b.webm", "c.png"], runner)), ["a.webm"]);
});

test("the pictures go in the sandbox that corrects the fix", async () => {
  const folder = mkdtempSync(join(tmpdir(), "factory-shots-"));
  try {
    for (const [name, content] of Object.entries(PICTURES)) writeFileSync(join(folder, name), content);
    const sent = [];
    const runner = async (program, args, { input }) => {
      sent.push([args.at(-1), input.equals(PICTURES[args.at(-1)])]);
      return { code: 0, stdout: Buffer.alloc(0), stderr: "" };
    };
    await sendPictures("box", folder, ["before.png", "after.png"], runner);
    assert.deepEqual(sent, [["before.png", true], ["after.png", true]]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("what looks wrong is told apart by its cause", () => {
  const wrong = [{ cause: "fix", what: "Cut" }, { cause: "before", what: "No icon" }];
  const data = (result) => ({ stages: { show: { result } } });
  const { wrong: mine, old, notThere } = shown(data({ answer: { ...DONE, wrong, notThere: ["Raw HTML"] } }));
  assert.deepEqual([mine, old, notThere], [["Cut"], ["No icon"], ["Raw HTML"]]);
  assert.deepEqual(shown(data({ failed: "No build" })), { views: [], wrong: [], old: [], failed: "No build" });
  assert.equal(shown(data()), undefined);
});

test("the session is told of the defects that the author of the fix supposes, to look for them", async () => {
  const fix = { background: "", change: "", effect: "", watchOut: [], otherDefects: "Raw HTML in the title" };
  assert.match(await showPrompt({ issue: {}, fix, version: "14.10.20" }), /"otherDefects": "Raw HTML in the title"/);
});

/** Plays the steps of the set-up: `results` holds what each one gives, by its first argument. */
function sites(results = {}, repository = "xwiki-contrib/application-blog", large = undefined, built = undefined) {
  const steps = [];
  const runner = async (program, args) => {
    if (args.includes("cp")) steps.push(args.slice(args.indexOf("cp")).join(" "));
    if (args.includes("cp")) return { code: 0, stderr: "", stdout: "" };
    const [step, ...rest] = args.slice(args.indexOf("factory") + 1);
    steps.push([step, ...rest].join(" "));
    const stdout = step === "version" ? "14.10.20\n" : "";
    return { code: 0, stderr: "", ...results[step], stdout: Buffer.from(results[step]?.stdout ?? stdout) };
  };
  return { steps, start: (patch = Buffer.from("fix")) =>
    startSites("box", patch, repository, { large, built }, runner) };
}

test("the fix is put on the code between the two builds, and each XWiki gets its own", async () => {
  const { steps, start } = sites();
  assert.equal(await start(), "14.10.20");
  const at = (step) => steps.findIndex((one) => one.startsWith(step));
  const project = "/home/agent/src/project";
  assert.ok(at(`build ${project} before`) < at(project) && at(project) < at(`build ${project} after`));
  assert.ok(at("xwiki 14.10.20") > 0);
  assert.deepEqual(steps.slice(-3), ["serve 8080 8081", "install before 8080", "install after 8081"]);
});

test("what was built before is not built again", async () => {
  const { steps, start } = sites({}, undefined, undefined, "/runs/built.tar");
  await start();
  // The code still gets the fix: a session reads it.
  assert.deepEqual(steps.filter((step) => /^(build|cp|take|\/)/.test(step)),
    ["cp /runs/built.tar box:/home/agent/built.tar", "take /home/agent/built.tar", "/home/agent/src/project"]);
});

test("without a fix, there is one XWiki, with the code as it is", async () => {
  const { steps, start } = sites();
  assert.equal(await start(""), "14.10.20");
  assert.deepEqual(steps.filter((step) => step.startsWith("build")), ["build /home/agent/src/project before"]);
  assert.deepEqual(steps.slice(-2), ["serve 8080", "install before 8080"]);
});

test("a build of XWiki's own modules takes the place of theirs before XWiki starts", async () => {
  const results = { version: { stdout: "19.0.0-SNAPSHOT" }, replace: { stdout: "12\n" } };
  const { steps, start } = sites(results, "xwiki/xwiki-rendering");
  assert.equal(await start(), "19.0.0-SNAPSHOT");
  assert.deepEqual(steps.slice(-5), ["replace before", "replace after", "serve 8080 8081", "install before 8080 part",
    "install after 8081 part"]);
  // Of a big repository, only what the fix needs is built.
  const some = sites(results, "xwiki/xwiki-platform", { modules: ["a", "b"], packages: ["node"] });
  await some.start();
  assert.deepEqual(some.steps.filter((step) => step.startsWith("build")).map((step) => step.split(" ").slice(2)),
    [["before", "a,b", "node"], ["after", "a,b", "node"]]);
  await assert.rejects(sites({ ...results, replace: { stdout: "0\n" } }, "xwiki/xwiki-rendering").start(),
    /XWiki has none of the modules/);
});

test("a step that fails says which one, and why", async () => {
  const broken = { code: 1, stdout: "[INFO] a\n[ERROR] No such module\n", stderr: "" };
  await assert.rejects(sites({ build: broken }).start(),
    { message: "The build without the fix failed. [ERROR] No such module" });
  await assert.rejects(sites({ install: { code: 1, stderr: "ui.xar could not be installed\n" } }).start(),
    /Installing the extension without the fix failed\. ui\.xar could not be installed/);
  await assert.rejects(sites({ version: { stdout: "null object\n" } }).start(), /Not a version of XWiki/);
});

test("the extension is built without the checks of the code, and takes the place of what XWiki installed", async () => {
  const home = mkdtempSync(join(tmpdir(), "factory-sites-"));
  try {
    const put = (path, text) => {
      mkdirSync(dirname(join(home, path)), { recursive: true });
      writeFileSync(join(home, path), text);
    };
    const read = (path) => readFileSync(join(home, path), "utf8");
    const built = (name) => put(`built/after/org/${name}/1.0-SNAPSHOT/${name}-1.0-SNAPSHOT.jar`, "with the fix");
    const installed = (name, type) =>
      `show/after/data/extension/repository/org%3A${name}/1%2E0/org%3A${name}-1%2E0.${type}`;
    put("env.sh", 'mvn() { echo "$*" >> "$HOME/mvn.txt"; }');
    put(".m2/repository/empty", "");
    for (const name of ["core", "editor", "other", "absent"]) built(name);
    put("show/after/webapps/xwiki/WEB-INF/lib/core-1.0.jar", "old");
    for (const [name, type] of [["editor", "webjar"], ["editor", "xed"], ["other", "jar"]]) {
      put(installed(name, type), "old");
    }
    const sites = async (...args) => run("bash", ["-s", ...args], { env: { HOME: home, PATH: process.env.PATH },
      input: readFileSync(new URL("../../factory/show/sites.sh", import.meta.url)) });
    // Verify has made the checks of the code. One that is red on the main branch too must not prevent looking.
    assert.equal((await sites("build", home, "before", "ui")).code, 0);
    for (const check of ["checkstyle", "revapi", "enforcer", "spoon"]) {
      assert.match(read("mvn.txt"), new RegExp(`install .*-Dxwiki\\.${check}\\.skip=true .*-pl ui`));
    }
    const replace = async () => sites("replace", "after");
    const { code, stdout } = await replace();
    assert.deepEqual([code, stdout.toString()], [0, "3\n"]);
    assert.deepEqual(["show/after/webapps/xwiki/WEB-INF/lib/core-1.0.jar", installed("editor", "webjar"),
      installed("editor", "xed"), installed("other", "jar")].map(read),
    ["with the fix", "with the fix", "old", "with the fix"]);
    // One that is there and stays as it was would show an XWiki without the fix.
    rmSync(join(home, installed("editor", "webjar")));
    const missing = await replace();
    assert.deepEqual([missing.code, missing.stderr], [1, "XWiki has editor, whose file was not found\n"]);
  } finally {
    rmSync(home, { recursive: true });
  }
});

test("what looks wrong has the answer of the author, when it was sent back to them", () => {
  const wrong = (title) => ({ cause: "fix", title, what: "See it.", steps: "", picture: "" });
  const answers = (titles, told, replies) => shown({ pictured: { told: told.map((title) => `${title} See it.`),
    replies: replies.map((comment) => ({ comment, reply: `About ${comment}` })) }, stages: {
    show: { result: { of: "1", answer: { outcome: "nothing", views: [] } } },
    try: { result: { of: "1", answer: { checks: [], notTried: [], wrong: titles.map(wrong) } } } } })
    .tried.wrong.map(({ reply }) => reply);
  const both = ["The menu is lost", "The menu is lost on mobile"];
  assert.deepEqual(answers(both, both, [both[1], "The `menu` is lost."]),
    ["About The `menu` is lost.", "About The menu is lost on mobile"]);
  const long = ["The menu is lost, on each page"];
  assert.deepEqual(answers(long, long, ["the menu is lost"]),
    ["About the menu is lost"]);
  assert.deepEqual(answers(["The menu"], ["The menu"], ["The menus overlap", ""]), [undefined]);
  // Found after the last time that the fix went back: the answer is about something else.
  assert.deepEqual(answers(["The menu is lost"], [], ["The menu is lost"]), [undefined]);
});
