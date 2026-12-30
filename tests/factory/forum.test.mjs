import assert from "node:assert/strict";
import { test } from "node:test";
import { findTopic, picturesIn, postProposal } from "../../factory/lib/forum.mjs";

const BODY = "Hi\n\n![A: text](<Design A - Text.png>)\n![b](b%20c.png) ![d](https://x.org/d.png) [e](e.png)";
const PROPOSAL = { title: "A title", category: "Development", tags: ["proposal", "ui"], body: BODY,
  pictures: { "Design A - Text.png": Buffer.from("A"), "b c.png": Buffer.from("B") } };

/** A forum that notes what it is sent. */
function forum(answers = {}) {
  const sent = [];
  const replies = { "/site.json": { categories: [{ id: 13, name: "Development" }] },
    "/tags.json": { tags: [{ id: 1, name: "proposal" }, { id: "ui" }] },
    "/posts.json": { topic_id: 7, topic_slug: "a-title" }, ...answers };
  const request = async (url, { body, headers, method = "GET" }) => {
    const path = new URL(url).pathname;
    if (method !== "GET") sent.push({ path, body, headers });
    if (replies[path] instanceof Error) throw replies[path];
    if (replies[path] instanceof Response) return replies[path];
    return Response.json(replies[path] ?? { short_url: `upload://${body.get("file").name.length}` });
  };
  return { sent, post: () => postProposal(PROPOSAL, { headers: { "Api-Key": "k" }, request }) };
}

test("a proposal is posted with its pictures in place of their names", async () => {
  const { sent, post } = forum();
  assert.equal(await post(), "https://forum.xwiki.org/t/a-title/7");
  assert.deepEqual(sent.map(({ path }) => path), ["/uploads.json", "/uploads.json", "/posts.json"]);
  assert.ok(sent.every(({ headers }) => headers["Api-Key"] === "k"));
  assert.deepEqual(JSON.parse(sent[2].body), { title: "A title", category: 13, tags: ["proposal", "ui"],
    raw: `Hi\n\n![A: text](upload://19)\n![b](upload://7) ![d](https://x.org/d.png) [e](e.png)` });
});

test("nothing goes to the forum when it has no such category or tag, rather than a new tag", async () => {
  for (const [path, answer, message] of [["/tags.json", { tags: [{ id: 1, name: "proposal" }] }, /no such tag: ui/],
    ["/site.json", { categories: [] }, /no category "Development"/]]) {
    const { sent, post } = forum({ [path]: answer });
    await assert.rejects(post(), message);
    assert.equal(sent.length, 0);
  }
});

test("a post without an answer may be there all the same", async () => {
  await assert.rejects(forum({ "/posts.json": new Error("timeout") }).post(), { unsure: true });
  const refused = { "/posts.json": Response.json({ errors: ["Title is too short"] }, { status: 422 }) };
  await assert.rejects(forum(refused).post(), (error) => /422.*too short/.test(error.message) && !error.unsure);
});

test("a post that waits for a moderator has no address yet", async () => {
  assert.equal(await forum({ "/posts.json": { action: "enqueued" } }).post(), undefined);
});

test("a topic is found once a moderator approved it, whatever the forum changed in its title", async () => {
  const held = { title: "New event: when a form is refused!", since: "2026-12-30T10:00:00Z" };
  const topic = (id, title, at) => ({ id, slug: "new-event", title, created_at: at });
  const older = topic(5, held.title, "2026-11-30T10:00:00Z");
  const other = topic(6, "New event", "2026-12-30T10:01:00Z");
  const asked = [];
  const find = (topics, headers) => findTopic(held, { headers, request: async (url) => {
    asked.push(new URL(url).pathname);
    return Response.json({ current_user: { username: "me too" }, topic_list: { topics } });
  } });
  assert.equal(await find([other, older], { "Api-Username": "me" }), undefined);
  assert.equal(await find([other, topic(7, "New event: When a form is refused", "2026-12-30T10:00:02Z"), older],
    { "User-Api-Key": "k" }), "https://forum.xwiki.org/t/new-event/7");
  assert.deepEqual(asked, ["/topics/created-by/me.json", "/session/current.json",
    "/topics/created-by/me%20too.json"]);
});

test("the pictures of a text are its files", () => {
  assert.deepEqual(picturesIn(BODY), ["Design A - Text.png", "b c.png"]);
  assert.deepEqual(picturesIn("![chart](50%.png)"), ["50%.png"]);
});
