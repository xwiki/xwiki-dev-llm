import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chooseEasy, easiestIssues, nextEasy, openIssues } from "../../factory/lib/intake.mjs";
import { tooMany, undecided } from "../../factory/lib/record.mjs";
import { turnOf } from "../../factory/lib/queue.mjs";

const answering = (issues, asked) => async (url) => {
  asked.push(new URL(url).searchParams.get("jql"));
  return { ok: true, json: async () => ({ issues: issues.map(([key, created]) => ({ key, fields: { created } })) }) };
};

test("only what was created since the factory first looked is new", async () => {
  const asked = [];
  const get = answering([["BLOG-1", "2026-12-25T23:30:00.000+0100"],
    ["BLOG-2", "2026-12-26T00:30:00.000+0100"]], asked);
  const search = { projects: ["BLOG", "JIRA"], types: ["Bug"] };
  assert.deepEqual(await openIssues({ ...search, since: "2026-12-25T23:00:00.000Z" }, get), ["BLOG-2"]);
  assert.match(asked[0], /^project in \("BLOG","JIRA"\) .*issuetype in \("Bug"\) AND created >= "2026-12-24" ORDER BY/);
  assert.deepEqual(await openIssues(search, get), ["BLOG-1", "BLOG-2"]);
  assert.doesNotMatch(asked[1], /created >=|not in \(BLOG/);
  await openIssues({ ...search, known: ["BLOG-7", "JIRA-8"] }, get);
  assert.match(asked[2], / AND key not in \(BLOG-7,JIRA-8\) ORDER BY/);
});

test("the Triage of an issue that the factory suggests comes after everything else", () => {
  assert.equal(turnOf("triage", { proposed: "new" }), "proposed");
  assert.equal(turnOf("triage", {}), "triage");
  assert.equal(turnOf("reproduce", { proposed: "new" }), "reproduce");
});

test("a session chooses the easiest issues, only among those that nobody has", async () => {
  const jql = [];
  const get = async (url) => {
    jql.push(new URL(url).searchParams.get("jql"));
    return { ok: true, json: async () => ({ issues: ["BLOG-1", "BLOG-2", "BLOG-3"].map((key) => ({ key,
      fields: { summary: `Title of ${key}`, description: "d".repeat(5000), components: [{ name: "UI" }] } })) }) };
  };
  const ask = async (stage, { most, issues }, schema, limits) => {
    assert.deepEqual([stage, most, limits], ["easy", 2, "LIMITS"]);
    assert.deepEqual([issues[0].title, issues[0].components, issues[0].description.length],
      ["Title of BLOG-1", ["UI"], 700]);
    return { easiest: ["BLOG-3", "XWIKI-9", "BLOG-3", "BLOG-1", "BLOG-2"].map((key) => ({ key, why: "One line" })) };
  };
  const search = { projects: ["BLOG"], types: ["Bug"], known: ["BLOG-7"], most: 2, limits: "LIMITS" };
  assert.deepEqual(await easiestIssues(search, get, ask), ["BLOG-3", "BLOG-1"]);
  assert.match(jql[0], /assignee is EMPTY .*key not in \(BLOG-7\) ORDER BY created DESC$/);
  assert.deepEqual(await easiestIssues(search, async () => ({ ok: true, json: async () => ({ issues: [] }) }),
    async () => assert.fail("nothing to choose from")), []);
});

test("another easy issue takes the place of one that cannot go on by itself", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "factory-easy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const keep = (key, data) => {
    mkdirSync(join(root, "runs", key), { recursive: true });
    writeFileSync(join(root, "runs", key, "run.json"), JSON.stringify({ key, stages: {}, ...data }));
  };
  assert.deepEqual(await nextEasy(root), []);
  keep("BLOG-9", {});
  const keys = ["BLOG-1", "BLOG-2", "BLOG-3", "BLOG-4"];
  const chosen = await chooseEasy({ root, projects: ["BLOG"], count: 2 }, { easiestIssues: async (search) => {
    assert.deepEqual([search.known, search.most], [["BLOG-9"], 4]);
    return keys;
  } });
  assert.equal(chosen, 4);
  assert.deepEqual(await nextEasy(root), ["BLOG-1", "BLOG-2"]);
  const triage = { result: { answer: { outcome: "done" } } };
  keep("BLOG-1", { stages: { triage: { attempts: 1 } } });
  keep("BLOG-2", { stages: { triage }, outcome: { state: "accepted" } });
  assert.deepEqual(await nextEasy(root), []);
  for (const stuck of [{ stages: { triage } }, { stages: { triage }, outcome: { state: "refused" } },
    { stages: { triage, reproduce: { result: { answer: { outcome: "blocked" } } } }, outcome: { state: "accepted" } },
    { stages: { triage, fix: { stopped: "It cost too much" } }, outcome: { state: "accepted" } },
    { stages: { triage: { stopped: "The session ended early (no answer). no result" } } }]) {
    keep("BLOG-1", stuck);
    assert.deepEqual(await nextEasy(root), ["BLOG-3"], JSON.stringify(stuck));
  }
  // Claude refuses every session: the next issue would stop too.
  keep("BLOG-1", { stages: { triage: { stopped: "The session ended early (failed). You've hit your limit" } } });
  assert.deepEqual(await nextEasy(root), []);
  const show = { result: { answer: { outcome: "nothing" } } };
  const went = { stages: { triage, show }, outcome: { state: "accepted" } };
  keep("BLOG-1", went);
  assert.deepEqual(await nextEasy(root), []);
  // It turned out to need a plan, which waits for the operator.
  const planned = { ...went, stages: { triage, plan: { result: { answer: { outcome: "done" } } } } };
  keep("BLOG-1", planned);
  assert.deepEqual(await nextEasy(root), ["BLOG-3"]);
  keep("BLOG-1", { ...planned, plan: { approved: { kinds: [] } } });
  assert.deepEqual(await nextEasy(root), []);
  // One that the operator took off the board is not started again, nor replaced.
  renameSync(join(root, "runs", "BLOG-1"), join(root, "runs", "BLOG-1.2026-12-28T00-00-00-000Z"));
  assert.deepEqual(await nextEasy(root), []);
  assert.equal(existsSync(join(root, "runs", "BLOG-1")), false);
});

test("an easy issue takes no place of another until it has a pull request", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "factory-easy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const keep = (data) => {
    mkdirSync(join(root, "runs", "BLOG-1"), { recursive: true });
    writeFileSync(join(root, "runs", "BLOG-1", "run.json"), JSON.stringify({ stages: {}, ...data }));
  };
  const accepted = { proposed: "easy", outcome: { state: "accepted" } };
  for (const data of [{ proposed: "easy" }, accepted]) {
    keep(data);
    assert.equal(await tooMany("BLOG-2", 1, root), undefined);
    assert.deepEqual(await undecided(root), []);
  }
  keep({ ...accepted, publish: { url: "https://github.com/a/b/pull/1" } });
  assert.match(await tooMany("BLOG-2", 1, root), /^1 issues are under way \(BLOG-1\)/);
  // Nobody but someone else can do anything about it.
  const days = (count) => new Date(Date.now() + count * 86_400_000).toISOString();
  const forum = (more) => ({ answers: [], waits: { last: 1, from: days(-1), until: days(1), ...more } });
  for (const [data, refused] of [[{ forum: forum() }, false], [{ forum: forum({ until: days(-1) }) }, true],
    [{ forum: { ...forum(), answers: [{ number: 2 }] } }, true], [{ asked: { login: "ann" } }, true],
    [{ asked: { login: "ann", waits: true }, publish: { url: "https://github.com/a/b/pull/1" } }, false],
    [{ asked: { login: "ann", waits: false }, publish: { url: "https://github.com/a/b/pull/1" } }, true]]) {
    keep({ outcome: { state: "accepted" }, ...data });
    assert.equal(Boolean(await tooMany("BLOG-2", 1, root)), refused, JSON.stringify(data));
    // It goes on when the factory starts again, whatever took its place.
    mkdirSync(join(root, "runs", "BLOG-9"), { recursive: true });
    writeFileSync(join(root, "runs", "BLOG-9", "run.json"), JSON.stringify({ outcome: { state: "accepted" } }));
    assert.equal(await tooMany("BLOG-1", 1, root), undefined, JSON.stringify(data));
    rmSync(join(root, "runs", "BLOG-9"), { recursive: true });
  }
  keep({ ...accepted, publish: { url: "https://github.com/a/b/pull/1" } });
  // The factory was started again after the merge: what is left of it goes on, whatever else is under way.
  mkdirSync(join(root, "runs", "BLOG-2"));
  const merged = { outcome: { state: "accepted" }, publish: { url: "u", ended: "merged" } };
  for (const [after, refused] of [[undefined, false], [{ done: true }, true]]) {
    writeFileSync(join(root, "runs", "BLOG-2", "run.json"), JSON.stringify({ ...merged, after }));
    assert.equal(Boolean(await tooMany("BLOG-2", 1, root)), refused);
  }
  writeFileSync(join(root, "runs", "BLOG-2", "run.json"), JSON.stringify(merged));
  assert.match(await tooMany("BLOG-2", 1, root, { restart: true }), /^1 issues/);
  assert.match(await tooMany("BLOG-3", 1, root), /^1 issues/);
  // One that the factory proposed by itself waits for the operator, and stops the next ones.
  keep({ proposed: true });
  assert.deepEqual(await undecided(root), ["BLOG-1"]);
});
