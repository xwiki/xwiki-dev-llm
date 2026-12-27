import assert from "node:assert/strict";
import { test } from "node:test";
import { alreadyReported, compare, mostAlike, readLikely, termsOf } from "../../factory/lib/known-issues.mjs";
import { readLikely as readWorkPackages } from "../../factory/lib/openproject.mjs";

const LIMITS = { model: "m", budgetUsd: 1, minutes: 1 };
const DRAFT = { title: "The space of the FAQ JSON page is not escaped", description: "In FAQCode.FAQJSON." };
const issue = (key, title, more = {}) => ({ key, title, description: "", state: "Open", restricted: false, ...more });

/** Sets the token of JIRA for `action` alone. */
async function withToken(value, action) {
  const before = process.env.JIRA_API_TOKEN;
  if (value) process.env.JIRA_API_TOKEN = value;
  else delete process.env.JIRA_API_TOKEN;
  try {
    return await action();
  } finally {
    if (before === undefined) delete process.env.JIRA_API_TOKEN;
    else process.env.JIRA_API_TOKEN = before;
  }
}

test("the issues that share rare words come first", () => {
  const all = [issue("FAQ-1", "The page of the macro"), issue("FAQ-2", "The page is slow"),
    issue("FAQ-3", "Injection in the results page (FAQCode.FAQJSON)"), issue("FAQ-4", "The page of a page")];
  assert.equal(mostAlike(DRAFT, all)[0].key, "FAQ-3");
  assert.equal(mostAlike(DRAFT, all, 2).length, 2);
});

test("the operator is told of a restricted issue, by what this machine knows of it", async () => {
  const read = async () => [issue("FAQ-41", "HQL injection\nin FAQJSON", { restricted: true })];
  const judge = async () => [{ key: "FAQ-41", why: "The same query" }, { key: "FAQ-99", why: "Not one it was given" }];
  assert.equal(await withToken("t", () => alreadyReported("FAQ", DRAFT, LIMITS, { read, judge })),
    'JIRA may have it already. FAQ-41 (restricted, Open), "HQL injection in FAQJSON": The same query');
  // The issue under way says the same as itself.
  assert.match(await alreadyReported("FAQ", DRAFT, LIMITS, { except: "FAQ-41", read, judge }),
    /^No issue of JIRA says/);
});

test("it says what was not searched", async () => {
  const none = { read: async () => [], judge: async () => assert.fail("nothing to compare") };
  assert.match(await withToken("", () => alreadyReported("FAQ", DRAFT, LIMITS, none)),
    /^No issue of JIRA says the same\. Restricted ones were not searched, as JIRA_API_TOKEN is not set/);
  assert.match(await alreadyReported("FAQ", DRAFT, LIMITS, { read: async () => {
    throw new Error("JIRA answered 503");
  } }), /could not be searched.*503/);
});

test("the session that compares can only answer", async () => {
  const seen = [];
  const runner = async (program, args, options) => {
    seen.push({ program, args, options });
    return { code: 0, stderr: "", stdout: Buffer.from(JSON.stringify({ type: "result", total_cost_usd: 0.1,
      structured_output: { same: [{ key: "FAQ-41", why: "W" }] } })) };
  };
  const found = await compare(DRAFT, [issue("FAQ-41", "T", { description: "x".repeat(9000) })], LIMITS, runner);
  assert.deepEqual(found, [{ key: "FAQ-41", why: "W" }]);
  const [{ program, args, options }] = seen;
  assert.equal(program, "claude");
  assert.ok("JIRA_API_TOKEN" in options.env && options.env.JIRA_API_TOKEN === undefined);
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--setting-sources") + 1], "");
  assert.ok(args.includes("--strict-mcp-config") && args.includes("--no-session-persistence"));
  assert.ok(options.input.length < 5000);
  await assert.rejects(compare(DRAFT, [], LIMITS, async () => ({ code: 1, stdout: Buffer.from(""), stderr: "no" })),
    /failed/);
});

test("JIRA is asked with the token, by words only when a project is too big to read whole", async () => {
  const asked = [];
  const jira = (total) => async (url, { headers }) => {
    asked.push([new URL(url).searchParams.get("jql"), headers.Authorization]);
    return { ok: true, json: async () => ({ total, issues: [{ key: "FAQ-41", fields: { summary: "S", description: null,
      status: { name: "Closed" }, resolution: { name: "Fixed" }, security: { name: "Confidential" } } }] }) };
  };
  assert.deepEqual(await readLikely("FAQ", DRAFT, { token: "t", request: jira(49) }),
    [{ key: "FAQ-41", title: "S", description: "", state: "Fixed", restricted: true }]);
  assert.deepEqual(asked.at(-1), ['project = "FAQ" ORDER BY updated DESC', "Bearer t"]);
  await readLikely("XWIKI", DRAFT, { token: "", request: jira(25_000) });
  assert.deepEqual(asked.at(-1),
    ['project = "XWIKI" AND (text ~ "escaped" OR text ~ "space" OR text ~ "JSON" OR text ~ "page") '
      + "ORDER BY updated DESC", undefined]);
  // What is in a title never reaches JIRA as a query.
  assert.deepEqual(termsOf({ title: 'A "quoted" title) OR key' }), ["quoted", "title"]);
});

test("OpenProject is read whole, closed issues included", async () => {
  const asked = [];
  const request = async (url) => {
    asked.push(url);
    return { ok: true, status: 200, json: async () => (url.includes("work_packages") ? { _embedded: { elements: [
      { displayId: "DA-37", subject: "S", description: { raw: "D" },
        _links: { status: { title: "Closed - Won't Fix" } } }] } } : { id: 7 }) };
  };
  assert.deepEqual(await readWorkPackages("DA", {}, { token: "t", request }),
    [{ key: "DA-37", title: "S", description: "D", state: "Closed - Won't Fix", restricted: false }]);
  assert.match(decodeURIComponent(asked[1]), /"project":\{"operator":"=","values":\["7"\].*"status":\{"operator":"\*"/);
});
