import assert from "node:assert/strict";
import { test } from "node:test";
import { filesOf, isEasy, whyAsk } from "../../factory/lib/easy-answers.mjs";

const config = { oneDecision: { codeLines: 40, correctionLines: 3 } };
const item = { kind: "comment", decision: "fix", needsYou: "", reply: "" };

test("a round is easy only when each comment is, and comes from people who can commit", () => {
  assert.equal(isEasy(config, [item, { ...item, decision: "decline", reply: "It is the id." }]), true);
  assert.equal(isEasy(config, [item, { ...item, decision: "none" }]), true);
  assert.equal(isEasy(config, [item, { ...item, decision: "none", outsider: "bob" }]), false);
  for (const other of [{ kind: "check" }, { kind: "conflict" }, { outsider: "bob" }, { decision: "separate" },
    { decision: "decline" }, { needsYou: "Which name?" }, { needsYou: undefined }]) {
    assert.equal(isEasy(config, [item, { ...item, ...other }]), false, JSON.stringify(other));
  }
  assert.equal(isEasy(config, []), false);
  assert.equal(isEasy({ oneDecision: { codeLines: 40 } }, [item]), false);
  assert.equal(isEasy({}, [item]), false);
});

const patch = (path, body) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@ A\n${body}\n`;
const MAIN = "a/src/main/java/A.java";
const TEST = "a/src/test/java/ATest.java";
const agreed = { look: ["It changes 45 lines of code outside the tests."], warnings: 1, round: 2 };
const data = { review: { round: 2, comments: "" }, stages: { sum: { result: { answer: { watchOut: ["One"] } } } } };
const ask = (text, more = {}, look = []) =>
  whyAsk(config, { ...data, ...more }, { patch: text, look, agreed }).join(" ");

test("the files of a patch have their lines, also when git quotes or removes them", () => {
  const text = `${patch(MAIN, "-a\n+b\n c")}diff --git "a/\\303\\251.vm" "b/\\303\\251.vm"\n`
    + '--- "a/\\303\\251.vm"\n+++ /dev/null\n'
    + "@@ -1 +0,0 @@\n-x\ndiff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n";
  assert.deepEqual(filesOf(text), [{ path: MAIN, added: ["b"], removed: ["a"], binary: false },
    { path: "\\303\\251.vm", added: [], removed: ["x"], binary: false },
    { path: "i.png", added: [], removed: [], binary: true }]);
});

test("a small correction needs nobody, and anything new about the fix does", () => {
  assert.equal(ask(patch(MAIN, "-a();\n+b();\n+// Why")), "");
  assert.equal(ask(patch(TEST, "+a();\n+b();\n+c();\n+assertEquals(1, d());")), "");
  assert.equal(ask(patch(MAIN, "+b();"), {}, ["It changes 46 lines of code outside the tests."]), "");
  assert.match(ask(patch(MAIN, "+a();\n+b();\n+c();\n+d();")), /changes 4 lines/);
  assert.match(ask(patch(TEST, "-assertEquals(1, a());\n+a();")), /what a test checks/);
  assert.match(ask(patch(TEST, '-  "the right result",\n+  "another result",')), /what a test checks/);
  const advised = (decision) => whyAsk(config, data, { patch: patch(MAIN, "+b();"), look: [], agreed,
    advice: { decision, why: "Guests see private pages." } }).join();
  assert.equal(advised("merge"), "");
  assert.match(advised("ask"), /would not merge it yet\. Guests see/);
  assert.match(ask("diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n"), /not text/);
  assert.match(ask(""), /changed nothing/);
  assert.match(ask(patch(MAIN, "+b();"), {}, ["It breaks another feature."]), /breaks another/);
  assert.match(ask(patch(MAIN, "+b();"), { review: { round: 3 } }), /changed again/);
  assert.match(ask(patch(MAIN, "+b();"), { review: { round: 2, comments: "Wait" } }), /not sent yet/);
  assert.match(ask(patch(MAIN, "+b();"),
    { stages: { sum: { result: { answer: { watchOut: ["One"], notChecked: ["Two"] } } } } }), /warns of something new/);
});
