import assert from "node:assert/strict";
import { test } from "node:test";
import { askItems } from "../../factory/lib/respond.mjs";

const item = (number, decision, reply = "", kind = "comment") =>
  ({ number, kind, decision, reply, title: "ann: Rename it", why: "Because" });

/** The question about `items`, with its answers, and what comes of `answer`. */
async function asked(items, answer = "q", more = {}) {
  let question;
  const term = { page: true, say() {}, ask: async (title, choices) => {
    question = { title: title.replace("BLOG-1: ", ""), choices };
    assert.ok(Object.hasOwn(choices, answer));
    return answer;
  } };
  const result = await askItems({ term, key: "BLOG-1", items, ...more });
  return { ...question, result };
}

test("each answer says what it does to the items, and one that would do nothing is not offered", async () => {
  const one = await asked([item(1, "decline", "It is right.")]);
  assert.equal(one.title, "Claude would not change the fix. Reply?");
  assert.deepEqual(one.choices, { g: "reply", f: "correct the fix anyway", s: "say what to correct",
    i: "leave the pull request as it is", q: "decide later" });
  const several = await asked([item(1, "fix", "Done."), item(2, "decline", "No."), item(3, "unrelated", "", "check"),
    item(4, "fix", "", "check")]);
  assert.equal(several.title, "correct the fix?");
  assert.equal(several.choices.g, "correct the fix for 1 and 4, and reply to 2");
  assert.equal(several.choices.f, "correct the fix for 1, 2, 3 and 4");
  const all = await asked([item(1, "fix"), item(2, "fix")]);
  assert.equal(all.choices.g, "correct the fix for 1 and 2");
  assert.ok(!Object.hasOwn(all.choices, "f"));
});

test("when nothing is to correct nor to answer, leaving it comes first", async () => {
  const { title, choices, result } = await asked([item(1, "unrelated", "", "check")], "i",
    { after: "once ann agrees" });
  assert.equal(title, "Claude would not change the fix. Is that right?");
  assert.deepEqual(Object.keys(choices), ["i", "n", "f", "s", "q"]);
  assert.deepEqual([result.items[0].decision, result.hold], ["ignore", false]);
});
