import assert from "node:assert/strict";
import { test } from "node:test";
import { isFunctional, isReleased, isTest, isUi } from "../../factory/lib/paths.mjs";
import { forbidden, releasedContent, weakened } from "../../factory/lib/verify.mjs";

const NODE = "core/web/src/main/node/src";

test("the tests are known by their path, in Java and in JavaScript", () => {
  const kinds = (path) => [isTest(path), isFunctional(path), isReleased(path)];
  for (const path of ["ui/src/test/java/a/PageTest.java", "src/test/resources/a.xml", `${NODE}/a.test.ts`,
    `${NODE}/Grid.spec.tsx`, `${NODE}/components/__tests__/mocks.js`]) {
    assert.deepEqual(kinds(path), [true, false, false], path);
  }
  const shared = "core/xwiki-platform-test/xwiki-platform-test-ui/src/main/java/org/xwiki/test";
  for (const path of ["a-test/a-test-pageobjects/src/main/java/a/Page.java", `${shared}/ui/po/ViewPage.java`]) {
    assert.deepEqual(kinds(path), [false, true, false], path);
  }
  for (const path of ["ui/src/main/java/a/Test.java", `${NODE}/latest.ts`, `${NODE}/test.ts`, "ui/pom.xml",
    "ui/src/main/resources/Test.xml",
    "tool/xwiki-commons-tool-test/xwiki-commons-tool-test-component/src/main/java/A.java",
    "xwiki-rendering-test/src/main/java/A.java", "core/xwiki-commons-filter-test/src/main/java/A.java",
    `${shared}/ui/TestUtils.java`]) {
    assert.deepEqual(kinds(path), [false, false, true], path);
  }
  assert.equal(releasedContent([{ path: `${NODE}/a.test.ts`, status: "M", id: "1" }]), "[]");
});

test("what runs in the browser is seen by users, its tests are not", () => {
  for (const path of [`${NODE}/Pages.vue`, `${NODE}/a.tsx`, `${NODE}/a.scss`, "ui/src/main/resources/A/B.xml"]) {
    assert.equal(isUi(path), true, path);
  }
  for (const path of [`${NODE}/a.test.ts`, "a/src/main/java/A.java", "a/src/main/resources/META-INF/a.xml",
    `${NODE}/../vite.config.ts`, `${NODE}/env.d.ts`]) {
    assert.equal(isUi(path), false, path);
  }
});

test("a JavaScript test is not turned off, deleted nor emptied", () => {
  const change = (more) => weakened({ path: `${NODE}/a.test.ts`, status: "M", added: [], removed: [], ...more });
  for (const line of ['  it.skip("works", () => {', '  test.todo("x");', "  describe.skipIf(true)(",
    '  xit("x", () => {',
    '  it.concurrent.skip("x", () => {', '  it.fails("x", () => {']) {
    assert.match(change({ added: [line] }), /turns a test off/, line);
  }
  for (const line of ['  it.only("works", () => {', '  fdescribe("x", () => {']) {
    assert.match(change({ added: [line] }), /turns the other tests off/, line);
  }
  for (const line of ["  editor.fit();", "  expect(view.fit()).toBe(1);", "  this.test.skip = true;",
    "  $it.only(1);"]) {
    assert.equal(change({ added: [line] }), undefined, line);
  }
  assert.match(change({ status: "D" }), /A test was deleted/);
  assert.match(change({ removed: ['  it("works", () => {', "  test.each([1, 2])("] }), /fewer tests/);
  const moved = { removed: ['  it("works", () => {'], added: ['  it("works well", async () => {'] };
  assert.equal(change(moved), undefined);
  // The same words mean nothing in the code of the package.
  assert.equal(weakened({ path: `${NODE}/a.ts`, status: "M", added: ["  it.only(1);"], removed: [] }), undefined);
});

test("only the rules of an analyser that were agreed to can be silenced", () => {
  const silenced = (line, rules) => forbidden(
    [{ path: "a/src/main/java/A.java", status: "M", added: [line], removed: [] }], rules);
  const line = '  @SuppressWarnings("javabugs:S2259")';
  assert.match(silenced(line), /silences a check/);
  assert.match(silenced(line, ["java:S2259"]), /silences a check/);
  assert.equal(silenced(line, ["javabugs:S2259"]), undefined);
  assert.match(silenced('  @SuppressWarnings({ "javabugs:S2259", "java:S1" })', ["javabugs:S2259"]), /silences/);
  for (const other of ['  @SuppressWarnings("unchecked")', "  x(); // NOSONAR javabugs:S2259",
    '  @SuppressWarnings({ "javabugs:S2259", "all" })', '  @SuppressWarnings("javabugs:S2259") // CHECKSTYLE:OFF']) {
    assert.match(silenced(other, ["javabugs:S2259"]), /silences a check/, other);
  }
});
