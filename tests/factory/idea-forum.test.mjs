import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { askForProposal, dropProposal, lookAtIdea, postIdea, waitForForum } from "../../factory/lib/idea-forum.mjs";
import { answerSpec, newSpec, readSpecs, thinkSpec } from "../../factory/lib/spec.mjs";

const HOUR = 3_600_000;
const config = { repositories: {}, spec: { model: "m", budgetUsd: 5, minutes: 1 } };
const NONE = { title: "", category: "", tags: [], body: "" };
const answer = (more) => ({ title: "Digest", understood: "", decided: [], questions: [], later: [], outOfScope: [],
  spec: "", issues: [], proposal: NONE, ...more });
const QUESTION = { title: "How often?", text: "", why: "", options: [{ name: "Daily", text: "", file: "" },
  { name: "Weekly", text: "", file: "" }] };
const WRITTEN = answer({ spec: "# The digest" });
const PROPOSAL = { title: "A digest", category: "Development", tags: ["proposal"],
  body: "![Daily](<daily.png>) WDYT?" };

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-idea-forum-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** An idea whose sessions give the next of `answers`, and show the next of `made`. */
async function idea(answers, { made = [], url = "https://forum.xwiki.org/t/a-digest/7" } = {}) {
  const seen = { prompts: [], posted: [] };
  const outside = { seen, clock: Date.parse("2026-12-30T10:00:00Z"), now: () => outside.clock,
    findTarget: async () => ({ key: "", repository: "x/tool" }),
    checkout: async (_, folder) => {
      mkdirSync(folder);
      return "url";
    },
    prepare: async () => {}, removeSandbox: async () => {}, sendFiles: async () => {},
    takeFiles: async () => ({ files: made.shift() ?? {}, left: [] }),
    saveSession: async () => Buffer.from("s"), restoreSession: async () => {},
    runSession: async (_, { prompt }) => {
      seen.prompts.push(prompt);
      return { id: "s", status: "done", costUsd: 1, log: "", answer: answers.shift() };
    },
    readEntry: async (id) => ({ id, ...await outside.readTopic() }),
    readTopic: async () => ({ posts: [{ number: 1, author: "me", at: "" }, ...outside.posts] }),
    findTopic: async () => undefined,
    posts: [],
    postProposal: async (one) => {
      seen.posted.push(one);
      if (url instanceof Error) throw url;
      return url;
    } };
  const started = await newSpec({ root, config, where: "x/tool", idea: "A digest" }, outside);
  const think = () => thinkSpec({ root, config, started }, outside);
  await think();
  return { outside, seen, started, think, read: async () => (await readSpecs(root))[0],
    look: () => lookAtIdea(root, started, outside) };
}
const drawn = () => ({ made: [{}, { "daily.png": Buffer.from("P") }] });

test("a proposal is written beside the questions, which stay as they are", async () => {
  const { seen, started, think, read } = await idea([answer({ questions: [QUESTION] }), answer({ proposal: PROPOSAL }),
    answer({ proposal: { ...PROPOSAL, title: "Shorter" } }), WRITTEN], drawn());
  await askForProposal(root, { started });
  await assert.rejects(answerSpec(root, { started, choices: [{ option: 0 }] }), /nothing to answer now/);
  await think();
  const spec = await read();
  assert.deepEqual([spec.rounds.length, spec.rounds[0].answer.questions, spec.proposal, spec.rounds[0].files],
    [1, [QUESTION], PROPOSAL, ["daily.png"]]);
  await askForProposal(root, { started, words: "Shorter", proposal: { body: "Mine" } });
  await think();
  assert.match(seen.prompts[2], /as I say: Shorter[^]*"body": "Mine"/);
  assert.deepEqual([(await read()).proposal.title, (await read()).drafts], ["Shorter", 2]);
  await answerSpec(root, { started, choices: [{ option: 1 }] });
  assert.equal((await think()).rounds.length, 2);
});

test("the operator posts the proposal, then Claude goes on with the answers an hour after the last one", async () => {
  const { outside, seen, started, think, read, look } = await idea([WRITTEN, answer({ proposal: PROPOSAL }),
    answer({ questions: [QUESTION] })], drawn());
  await askForProposal(root, { started });
  await think();
  const post = (more) => postIdea(root, { started, proposal: { ...PROPOSAL, ...more } }, { days: 7 }, outside);
  await assert.rejects(post({ body: "![Other](<other.png>)" }), /no such picture: other\.png/);
  await assert.rejects(post({ tags: [] }), /must have `proposal`/);
  assert.equal(seen.posted.length, 0);
  await post({ title: "Mine" });
  assert.equal(seen.posted[0].title, "Mine");
  assert.match(seen.posted[0].body, /co-written with Claude Code/);
  assert.deepEqual(Object.keys(seen.posted[0].pictures), ["daily.png"]);
  await assert.rejects(post(), /a topic on the forum already/);
  assert.equal(await look(), undefined);

  const at = new Date(outside.clock).toISOString();
  outside.posts.push({ number: 2, author: "me", at, text: "One more thing" }, { number: 3, author: "ann", at,
    text: "Weekly is enough" });
  assert.equal(await look(), "changed");
  assert.equal((await read()).forum.answers, 1);
  outside.clock += HOUR;
  assert.equal(await look(), "think");
  await think();
  assert.match(seen.prompts[2], /People answered on the forum[^]*Weekly is enough/);
  assert.deepEqual([(await read()).forum.until, await look()], [undefined, undefined]);
  // What was read is not read again.
  await waitForForum(root, { started }, 7, outside);
  outside.clock += HOUR;
  assert.equal(await look(), undefined);
});

test("answers wait for the operator who has questions, and a topic without any comes back to them", async () => {
  const { outside, started, think, read, look } = await idea([answer({ questions: [QUESTION] }),
    answer({ proposal: { ...PROPOSAL, body: "WDYT?" } })]);
  await askForProposal(root, { started });
  await think();
  await postIdea(root, { started, proposal: { ...PROPOSAL, body: "WDYT?" } }, { days: 7 }, outside);
  outside.posts.push({ number: 2, author: "ann", at: new Date(outside.clock).toISOString(), text: "Fine" });
  outside.clock += 2 * HOUR;
  assert.equal(await look(), "changed");
  assert.equal((await read()).rounds[0].replies, undefined);
  // Also when nobody can read the topic any more.
  outside.readTopic = async () => {
    throw new Error("Not everyone can read the topic");
  };
  assert.equal(await look(), undefined);
  outside.clock += 7 * 24 * HOUR;
  assert.equal(await look(), "changed");
  assert.equal((await read()).forum.until, undefined);
});

test("a topic that a moderator holds is followed once people can see it", async () => {
  const { outside, started, think, read, look } = await idea([WRITTEN,
    answer({ proposal: { ...PROPOSAL, body: "B" } })]);
  outside.postProposal = async () => undefined;
  await askForProposal(root, { started });
  await think();
  await postIdea(root, { started, proposal: { ...PROPOSAL, body: "B" } }, { days: 7 }, outside);
  assert.equal((await read()).forum.held.title, "A digest");
  assert.equal(await look(), undefined);
  outside.findTopic = async () => "https://forum.xwiki.org/t/a-digest/8";
  assert.equal(await look(), "changed");
  const { about, forum } = await read();
  assert.deepEqual([about.id, forum.held, forum.until], ["forum:8", undefined, "2027-01-06T10:00:00.000Z"]);
});

test("a topic that a moderator holds is looked for even when the operator goes on without waiting", async () => {
  const { outside, started, think, read, look } = await idea([WRITTEN,
    answer({ proposal: { ...PROPOSAL, body: "B" } })]);
  outside.postProposal = async () => undefined;
  await askForProposal(root, { started });
  await think();
  await postIdea(root, { started, proposal: { ...PROPOSAL, body: "B" } }, { days: 7 }, outside);
  await waitForForum(root, { started }, 0, outside);
  assert.equal(await look(), undefined);
  // A month later, a moderator probably refused it: it is looked for again only if the operator wants it.
  let count = 0;
  outside.findTopic = async () => {
    count += 1;
  };
  outside.clock += 30 * 24 * HOUR;
  assert.deepEqual([await look(), await look(), count], ["changed", undefined, 1]);
  assert.equal((await read()).forum.held.lost, true);
  await waitForForum(root, { started }, 7, outside);
  assert.equal(await look(), undefined);
  assert.equal(count, 2);
  await waitForForum(root, { started }, 0, outside);
  outside.findTopic = async () => "https://forum.xwiki.org/t/a-digest/8";
  assert.equal(await look(), "changed");
  const { about, forum } = await read();
  assert.deepEqual([about.id, forum.held, forum.until], ["forum:8", undefined, undefined]);
  // Its answers wait for the operator to ask for them.
  assert.equal(await look(), undefined);
});

test("a proposal that may be posted is said to be so", async () => {
  const { outside, started, think, read } = await idea([WRITTEN, answer({ proposal: { ...PROPOSAL, body: "B" } })],
    { url: Object.assign(new Error("No answer"), { unsure: true }) });
  await askForProposal(root, { started });
  await think();
  await assert.rejects(postIdea(root, { started, proposal: { ...PROPOSAL, body: "B" } }, { days: 7 }, outside),
    /may be posted: look at the forum first\. No answer/);
  assert.equal((await read()).proposalTried, true);
  await dropProposal(root, { started });
  assert.equal((await read()).proposal, undefined);
});
