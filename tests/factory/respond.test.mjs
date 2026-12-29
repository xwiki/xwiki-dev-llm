import assert from "node:assert/strict";
import { test } from "node:test";
import { askItems, needsNothing, problemWithAnswer, silenceable } from "../../factory/lib/respond.mjs";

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

test("only what is judged, and leaves nothing to decide, needs nothing", () => {
  const settled = (more) => needsNothing({ kind: "comment", decision: "none", needsYou: "", ...more });
  assert.ok(settled());
  assert.ok(settled({ kind: "check", decision: "unrelated" }));
  for (const more of [{ needsYou: undefined }, { needsYou: "Not proven" }, { decision: "decline" },
    { kind: "conflict", decision: "fix" }, { kind: "check", decision: "fix" },
    { kind: "check" }]) {
    assert.ok(!settled(more), JSON.stringify(more));
  }
  assert.match(problemWithAnswer({ items: [item(1, "none", "Thanks")] }, [item(1)]), /about 1, so leave `reply` empty/);
  assert.equal(problemWithAnswer({ items: [item(1, "none")] }, [item(1)]), undefined);
});

test("a rule is silenced only for a red check that is corrected, or when the operator names it", () => {
  const problem = (more, kind) => problemWithAnswer({ items: [{ ...item(1, "fix"), silences: ["java:S1"], ...more }] },
    [item(1, undefined, "", kind)]);
  assert.equal(problem({}, "check"), undefined);
  assert.match(problem({}, "comment"), /leave it empty for 1/);
  assert.match(problem({ decision: "unrelated" }, "check"), /leave it empty for 1/);
  assert.deepEqual(silenceable({}), []);
  assert.deepEqual(silenceable({ respond: { silences: ["java:S1"] }, review: { asked: [{ comments: "", edits: "",
    more: "Silence javabugs:S2259, as java:S1 is." }] } }), ["java:S1", "javabugs:S2259"]);
});

test("only a red check that is for another issue holds one to create, which then comes first", async () => {
  const older = { ...item(1, "separate", "", "check"), issues: [{ title: "NPE" }] };
  const problem = (more, kind = "check") => problemWithAnswer({ items: [{ ...older, ...more }] },
    [item(1, undefined, "", kind)]);
  assert.equal(problem({}), undefined);
  for (const wrong of [problem({ decision: "fix" }), problem({}, "comment"), problem({ issues: [{}, {}] })]) {
    assert.match(wrong, /only for a red check that is `separate`: correct it for 1/);
  }
  const { choices, result } = await asked([older], "c");
  assert.equal(Object.keys(choices)[0], "c");
  assert.deepEqual(result.first, { title: "NPE" });
});

test("when nothing is to correct nor to answer, leaving it comes first", async () => {
  const { title, choices, result } = await asked([item(1, "unrelated", "", "check")], "i",
    { after: "once ann agrees" });
  assert.equal(title, "Claude would not change the fix. Is that right?");
  assert.deepEqual(Object.keys(choices), ["i", "n", "f", "s", "q"]);
  assert.deepEqual([result.items[0].decision, result.hold], ["ignore", false]);
});
