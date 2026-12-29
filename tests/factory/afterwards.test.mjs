import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isListening, judgeRemarks, keepRemarks, lookForRemarks, readRemarks, releasedIn,
} from "../../factory/lib/afterwards.mjs";
import { CREDIT } from "../../factory/lib/writing.mjs";

const SINCE = "2026-12-24T15:17:00Z";
const said = (login, created, body) => ({ author: login && `The ${login}`, login, created, body });
/** Reads what was written since the merge, by `ann`, the operator, and by others. */
const read = (inIssue, comments = []) => readRemarks({ repository: "x/y", number: 1, key: "BLOG-1", since: SINCE,
  me: "ann" }, { pull: async () => ({ comments }), issue: async () => ({ comments: inIssue }) });

test("only the operator's comments in the issue are read without asking, as anyone can write there", async () => {
  const found = await read([said("ann", "2026-12-24T16:18:00.000+0100", "Mine"),
    { ...said("eve", "2026-12-24T16:19:00.000+0100", "Hers"), author: "ann" },
    said(undefined, "2026-12-24T16:20:00.000+0100", "Whose?")]);
  assert.deepEqual(found.map(({ body, outsider }) => [body, outsider]),
    [["Mine", undefined], ["Hers", "ann"], ["Whose?", "someone"]]);
});

test("what came before the merge and what the factory posted are not read", async () => {
  // One minute before the merge, in another time zone.
  assert.deepEqual(await read([said("eve", "2026-12-24T16:16:00.000+0100", "Before"),
    said("ann", "2026-12-24T16:18:00.000+0100", `Done.\n\n${CREDIT}`)]), []);
});

test("what someone else wrote with Claude is read", async () => {
  const body = `This breaks LDAP.\n\n${CREDIT}`;
  const found = await read([said("bob", "2026-12-24T16:18:00.000+0100", body)], [{ id: "comment-1", body }]);
  assert.equal(found.length, 2);
});

const RUN = { key: "BLOG-1", title: "A bug", publish: { url: "https://github.com/x/y/pull/1" },
  respond: { handled: ["comment-1"] }, after: { merge: { at: SINCE } }, stages: {}, repository: "x/y" };
const NEW = { id: "comment-2", author: "eve", body: "Thanks", outsider: "eve" };
const look = (judge, respond = RUN.respond, asked) => lookForRemarks({ ...RUN, respond, asked }, {}, {
  trackerUser: async () => "ann",
  readRemarks: async () => [{ id: "comment-1", body: "Old" }, NEW],
  judgeRemarks: (data, limits) => judgeRemarks(data, limits, async (name, { comments }) => {
    assert.deepEqual([name, comments.map(({ text }) => text)], ["remarks", ["Thanks"]]);
    return judge();
  }) });

test("a comment that asks for nothing is kept from the operator, one that cannot be judged is not", async () => {
  const quiet = {};
  keepRemarks(quiet, await look(() => ({ clear: true, said: "Eve says thanks." })));
  assert.deepEqual(quiet, { handled: ["comment-2"], quiet: ["Eve says thanks."], asRead: quiet.asRead });
  const unsure = {};
  keepRemarks(unsure, await look(() => {
    throw new Error("Not logged in");
  }));
  assert.deepEqual([unsure.news, unsure.talks], [[NEW], true]);
  assert.match(unsure.said, /Not logged in/);
});

test("a comment that was changed since, and the end of a long one, are not taken for read", async () => {
  const after = { merge: { at: SINCE } };
  const see = async (body) => {
    const found = await lookForRemarks({ ...RUN, respond: undefined, after }, {}, { trackerUser: async () => "ann",
      readRemarks: async () => [{ ...NEW, body }], judgeRemarks: async () => ({ clear: true, said: "Thanks." }) });
    if (found) keepRemarks(after, found);
    return found && [found.news.length, /too long/.test(found.said)];
  };
  assert.deepEqual([await see("Thanks"), await see("Thanks"), await see("It breaks"), await see("a".repeat(4001))],
    [[0, false], undefined, [0, false], [1, true]]);
});

test("whoever is asked for a review is heard after the merge, even with the others ignored", async () => {
  const found = await look(() => ({ clear: true, said: "" }), { ...RUN.respond, muted: true }, { login: "Eve" });
  assert.deepEqual(found.found, [NEW]);
});

test("those that the operator ignores on the pull request stay ignored after the merge", async () => {
  assert.equal(await look(() => assert.fail("read"), { ...RUN.respond, muted: true }), undefined);
});

test("comments are looked for until the fix is released, or for some days", async () => {
  const at = Date.parse(SINCE);
  const listens = (after, days = 1) => isListening({ publish: { ended: "merged" },
    after: { merge: { at: SINCE }, done: "now", ...after } }, { days: 120 }, at + days * 86_400_000);
  assert.deepEqual([listens({}), listens({ released: "2.0" }), listens({}, 121), listens({ done: undefined })],
    [true, false, false, false]);
  const released = (fix) => releasedIn("BLOG-1", { readClosing: async () => ({ now: { fix }, released: ["1.9"] }) });
  assert.deepEqual([await released(["2.0"]), await released(["2.0", "1.9"])], [undefined, "1.9"]);
});
