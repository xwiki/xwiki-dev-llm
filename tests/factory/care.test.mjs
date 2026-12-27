import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  KINDS, carePicture, careRun, closeCare, dropFinding, fileFinding, isPending, readCare,
} from "../../factory/lib/care.mjs";
import { openPages } from "../../factory/lib/page.mjs";

const LIMITS = { model: "m", budgetUsd: 5, minutes: 1 };
const config = { repositories: { BLOG: "x/application-blog" }, care: { most: 5, read: LIMITS, check: LIMITS } };
const PNG = Buffer.from("not looked at here");
const finding = (title, more = {}) => ({ title, why: "Users lose data", proof: "mvn test passes", places: ["A.java:1"],
  size: "small", security: false, picture: "", issue: { type: "Bug", title, description: "D", affects: ["1.0"],
    components: [] }, ...more });
const found = (...findings) => ({ looked: [{ what: "A", result: "Fine" }], notLooked: ["B"], findings });
const checked = (...verdicts) => ({ checks: verdicts.map((verdict, i) =>
  ({ number: i + 1, verdict, why: "Did it again", better: "", issue: { title: "", description: "" } })) });

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-care-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** What a care run does outside, where each session gives the next of `answers`. */
function world(answers, { now = "2026-12-26T10:00:00Z", pictures = {}, token = true } = {}) {
  const seen = { asked: [], sandboxes: 0, sites: 0, created: [], attached: [] };
  return { seen, root, now: () => Date.parse(now), canCorrect: () => token,
    checkout: async (_, folder) => {
      mkdirSync(folder);
      return "url";
    },
    findTarget: async (where) => where === "BLOG" ? { key: "BLOG", repository: "x/application-blog" }
      : { key: "", repository: where },
    readyTemplate: async (repository) => assert.equal(repository, config.repositories.BLOG),
    commitOf: async () => "c1",
    readProject: async () => ({ versions: ["1.0"], components: [] }),
    openTitles: async () => ["BLOG-9: Known already"],
    prepare: async () => {
      seen.sandboxes += 1;
    },
    removeSandbox: async () => {
      seen.sandboxes -= 1;
    },
    startSites: async (name, patch, repository) => {
      assert.deepEqual([patch, repository], [undefined, config.repositories.BLOG]);
      seen.sites += 1;
    },
    takePictures: async (_, names) => Object.fromEntries(names.filter((name) => pictures[name])
      .map((name) => [name, pictures[name]])),
    runSession: async (_, asked) => {
      seen.asked.push(asked);
      return { id: "s", status: "done", costUsd: 1, log: "log", answer: answers.shift() };
    },
    createIssue: async (project, issue) => {
      seen.created.push([project, issue.title]);
      return `${project}-50`;
    },
    attachToIssue: async (...what) => seen.attached.push(what),
    alreadyReported: async (project, { title }) => `${project} has ${title} already`,
  };
}
const go = (outside, kind = "tests") => careRun({ root, config, where: "BLOG", kind }, outside);

test("what a session finds is checked by another one, and both are kept", async () => {
  const outside = world([found(finding("One"), finding("Two")), checked("confirmed", "refuted")]);
  const care = await go(outside);
  assert.deepEqual(care.findings.map(({ title, check }) => [title, check.verdict]),
    [["One", "confirmed"], ["Two", "refuted"]]);
  assert.deepEqual([care.costUsd, care.commit, outside.seen.sandboxes, outside.seen.sites], [2, "c1", 0, 0]);
  assert.match(outside.seen.asked[0].prompt, /tests that miss errors[^]*BLOG-9: Known already/);
  // The second one does not go on with the first.
  assert.equal(outside.seen.asked[1].resume, undefined);
  // Only what the operator reads is searched.
  assert.deepEqual(care.findings.map(({ reported }) => reported), ["BLOG has One already", undefined]);
  assert.deepEqual(await readCare(root), [care]);
  assert.equal(existsSync(join(root, "care", "2026-12-26T10-00-00-000Z", "checkout")), false);
});

test("what was found stays when the second session fails", async () => {
  const outside = world([found(finding("One"))]);
  const care = await go(outside);
  assert.ok(care.stopped);
  assert.deepEqual((await readCare(root)).map(({ costUsd, findings }) => [costUsd, findings[0].check.verdict]),
    [[2, "unchecked"]]);
});

test("a search that the factory did not end is still there, and the next one closes it", async () => {
  await go(world([found(finding("One")), checked("confirmed")], { now: "2026-12-26T09:00:00Z" }));
  const folder = join(root, "care", "2026-12-26T09-00-00-000Z");
  const [{ ended, ...cut }] = await readCare(root);
  writeFileSync(join(folder, "care.json"), JSON.stringify(cut));
  mkdirSync(join(folder, "checkout"));
  assert.ok(isPending((await readCare(root))[0]));
  await assert.rejects(dropFinding(root, { started: cut.started, number: 1, reason: "No" }), /still under way/);
  await closeCare(root);
  assert.match((await readCare(root))[0].stopped, /was stopped/);
  writeFileSync(join(folder, "care.json"), JSON.stringify(cut));
  await go(world([found()]));
  const [, closed] = await readCare(root);
  assert.match(closed.stopped, /was stopped/);
  assert.equal(existsSync(join(folder, "checkout")), false);
});

test("a search is kept from its start", async () => {
  const outside = world([found()]);
  outside.commitOf = async () => {
    assert.ok(isPending((await readCare(root))[0]));
    return "c1";
  };
  assert.equal((await go(outside)).stopped, undefined);
});

test("a repository too big to be built whole is not searched", async () => {
  const large = { ...config, large: { [config.repositories.BLOG]: {} } };
  const go = (more, outside = world([])) => careRun({ root, config: large, where: "BLOG", kind: "tests", ...more },
    outside);
  await assert.rejects(go(), /too big.*say in which part/);
  await assert.rejects(go({ only: "the editor", kind: "ui" }), /too big to build/);
  const outside = world([found()]);
  assert.equal((await go({ only: " the editor " }, outside)).part, "the editor");
  assert.match(outside.seen.asked[0].prompt, /"only": "the editor"/);
});

test("a repository without a project in the trackers can be searched, and gets no issue from the factory", async () => {
  const outside = world([found(finding("One", { issue: { ...finding("One").issue, affects: [] } })),
    checked("confirmed")]);
  const care = await careRun({ root, config, where: "x/tool", kind: "tests" }, outside);
  assert.deepEqual([care.repository, care.key, care.stopped, care.findings[0].reported], ["x/tool", "", undefined,
    undefined]);
  assert.doesNotMatch(outside.seen.asked[0].prompt, /"project"|Known already/);
  await assert.rejects(fileFinding(root, { started: care.started, number: 1 }, outside), /no project/);
  await assert.rejects(careRun({ root, config, where: " ", kind: "tests" }, outside), /where to look/);
});

test("the issue has the texts as the second session corrected them", async () => {
  const { checks: [check] } = checked("confirmed");
  const answer = { checks: [{ ...check, better: "The panel too", issue: { title: "Both", description: "" } }] };
  const { findings: [{ issue, check: kept }] } = await go(world([found(finding("One")), answer]));
  assert.deepEqual([issue.title, issue.description, issue.type], ["Both", "D", "Bug"]);
  assert.deepEqual([kept.better, kept.issue], ["The panel too", undefined]);
});

test("the next run knows what was found, what was dropped and what was not looked at", async () => {
  const care = await go(world([found(finding("One")), checked("confirmed")]));
  await dropFinding(root, { started: care.started, number: 1, reason: "On\npurpose" });
  const outside = world([found()], { now: "2026-12-27T10:00:00Z" });
  await go(outside);
  assert.equal(outside.seen.asked.length, 1);
  assert.match(outside.seen.asked[0].prompt,
    /"notLookedLastTime": \[\s*"B"[^]*"title": "One"[^]*"dropped": "On purpose"/);
});

test("an answer without proof, or with a version that JIRA does not have, goes back to the session", async () => {
  const issue = { ...finding("One").issue, affects: ["9.9"] };
  const outside = world([found(finding("One", { proof: " " })), found(finding("One", { issue }))]);
  const care = await go(outside);
  assert.match(outside.seen.asked[1].prompt, /no proof of this: One/);
  assert.match(care.stopped, /The tracker has no such released version or component: 9\.9/);
  assert.equal((await readCare(root))[0].findings.length, 0);
});

test("a problem of a page comes with its picture, which the issue gets", async () => {
  const outside = world([found(finding("Cut", { picture: "gone.png" })), found(finding("Cut", { picture: "cut.png" })),
    checked("confirmed")], { pictures: { "cut.png": PNG } });
  const { started } = await go(outside, "ui");
  assert.match(outside.seen.asked[1].prompt, /no PNG picture .*gone\.png/);
  assert.equal(outside.seen.sites, 2);
  assert.deepEqual(await carePicture(root, started, "cut.png"), PNG);
  assert.equal(await carePicture(root, started, "../care.json"), undefined);
  assert.equal(await fileFinding(root, { started, number: 1, title: "Cut\nat 400 px", description: " " }, outside),
    "BLOG-50");
  assert.deepEqual(outside.seen.attached, [["BLOG-50", "cut.png", PNG]]);
  // Asked twice, it is created once.
  assert.equal(await fileFinding(root, { started, number: 1 }, outside), "BLOG-50");
  assert.deepEqual(outside.seen.created, [["BLOG", "Cut at 400 px"]]);
});

test("a possible vulnerability is never published by the factory", async () => {
  const outside = world([found(finding("Open to all", { security: true })), checked("confirmed")]);
  const { started } = await go(outside);
  await assert.rejects(fileFinding(root, { started, number: 1 }, outside), /restricted issue/);
  assert.equal(outside.seen.created.length, 0);
});

test("only one search is under way, of a kind and a project that exist", async () => {
  await assert.rejects(go(world([]), "constructor"), /no such care run/);
  let end;
  const outside = world([found()]);
  const { checkout } = outside;
  outside.checkout = async (...args) => {
    await new Promise((resolve) => {
      end = resolve;
    });
    return checkout(...args);
  };
  const first = go(outside);
  while (!end) await new Promise((resolve) => { setTimeout(resolve, 5); });
  await assert.rejects(go(world([])), { code: "BUSY" });
  end();
  assert.equal((await first).stopped, undefined);
});

test("the page starts a search, shows what it found with its picture, and sends the decision", async () => {
  const outside = world([found(finding("Cut", { picture: "cut.png" })), checked("confirmed")],
    { pictures: { "cut.png": PNG } });
  let ended;
  const care = { start: (asked) => {
    ended = careRun({ root, config, ...asked }, outside);
    return ended;
  }, file: (asked) => fileFinding(root, asked, outside), drop: (asked) => dropFinding(root, asked),
  picture: (at, name) => carePicture(root, at, name),
  read: async () => ({ kinds: KINDS, done: await readCare(root) }) };
  const pages = await openPages({ care, log: () => {}, tell: async () => {}, show: async () => {} });
  const post = (name, body) => fetch(`${pages.url}${name}`, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: new URL(pages.url).origin } });
  try {
    assert.equal((await post("care-start", { where: "BLOG", kind: "ui" })).status, 204);
    await ended;
    const { done: [{ started }] } = await (await fetch(`${pages.url}care`)).json();
    const picture = await fetch(`${pages.url}care-picture?of=${encodeURIComponent(started)}&file=cut.png`);
    assert.deepEqual(Buffer.from(await picture.arrayBuffer()), PNG);
    assert.equal((await fetch(`${pages.url}care-picture?of=${encodeURIComponent(started)}&file=no.png`)).status, 404);
    await post("care-file", { started, number: 1 });
    assert.equal((await readCare(root))[0].findings[0].issueKey, "BLOG-50");
    assert.equal((await fetch(`${pages.url}care.js`)).status, 200);
  } finally {
    await pages.close?.();
  }
});
