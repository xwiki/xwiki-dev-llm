import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAdvisory, findAdvisory, openFork, problemWithAdvisory, problemWithNeutral, productLines, productsOf,
  readPolicy, tellingWord, whyNoSecurity,
} from "../../factory/lib/advisory.mjs";
import { linkAdvisory } from "../../factory/lib/issue-fields.mjs";

const PRODUCT = { name: "org.xwiki.platform:xwiki-platform-oldcore", vulnerable: ">= 5.4.2, < 16.10.19",
  fixed: "16.10.19" };
const ADVISORY = { title: "T", description: "D", cvss: "CVSS:4.0/AV:N/AC:L", cwe: "CWE-862", products: [PRODUCT] };
const REPOSITORY = "xwiki/xwiki-platform";
const FORK = `${REPOSITORY}-ghsa-aaaa-bbbb-cccc`;

/** A `gh` that gives the next of `answers`: an object, or the text of an error. */
function github(...answers) {
  const calls = [];
  return { calls, runner: async (command, [, path, ...args], { input } = {}) => {
    calls.push([args[args.indexOf("--method") + 1] ?? "GET", path, input && JSON.parse(input)]);
    const next = answers.shift();
    return typeof next === "string" ? { code: 1, stdout: "", stderr: next }
      : { code: 0, stdout: JSON.stringify(next), stderr: "" };
  } };
}

test("an advisory goes to GitHub only as GitHub takes it", () => {
  assert.equal(problemWithAdvisory(ADVISORY), undefined);
  assert.deepEqual(productsOf(`${productLines([PRODUCT])}\n\n`), [PRODUCT]);
  for (const line of ["oldcore | < 1.0 | 1.0", "a:b | > 1.0,<2.0 | 2.0", "a:b | < 1.0 | 1.0 | 2.0", "a:b"]) {
    assert.match(problemWithAdvisory({ ...ADVISORY, products: productsOf(line) }), /This affected product/, line);
  }
  assert.match(problemWithAdvisory({ ...ADVISORY, cvss: "8.7" }), /vector/);
  assert.match(problemWithAdvisory({ ...ADVISORY, cwe: "862" }), /CWE-862/);
  assert.match(problemWithAdvisory({ ...ADVISORY, products: [] }), /affected product/);
});

test("the commit of a confidential issue has neither its title nor a word that tells", () => {
  const hidden = { start: "BLOG-1: ", hidden: "A guest can read it" };
  assert.equal(problemWithNeutral("BLOG-1: Read it once", hidden), undefined);
  assert.match(problemWithNeutral("BLOG-1: ", hidden), /what the commit does/);
  assert.match(problemWithNeutral("BLOG-1: Read it\n\n* a guest can read it", hidden), /has the title/);
  // Everyone can read the title of the other ones already.
  assert.equal(problemWithNeutral("BLOG-1: A bug\n\n* Read", { start: "BLOG-1: A bug" }), undefined);
  assert.match(problemWithNeutral("BLOG-1: Read", { start: "BLOG-1: A bug" }), /must be "BLOG-1: A bug"/);
  assert.equal(tellingWord("BLOG-1: Fix the XSS", false), "XSS");
  assert.equal(tellingWord("BLOG-1: Fix the XSS\n\n* Escape", true), undefined);
  assert.equal(tellingWord("BLOG-1: Check it\n\n* no bypass", true), "bypass");
});

test("the advisory of an issue is found while it is a draft, by its whole key", async () => {
  const one = (state, description) => ({ ghsa_id: state, html_url: "u", state, summary: "S", description,
    private_fork: { full_name: FORK } });
  const { runner } = github([[one("published", "XWIKI-12"), one("triage", "XWIKI-123")],
    [one("draft", "See XWIKI-12.")]]);
  assert.deepEqual(await findAdvisory({ repository: REPOSITORY, keys: ["XWIKI-12"] }, runner),
    { id: "draft", url: "u", fork: FORK });
});

test("the security team reads the advisory once it is created, and it is kept when they cannot", async () => {
  const created = { ghsa_id: "GHSA-1", html_url: "u" };
  const { calls, runner } = github(created, {});
  assert.deepEqual(await createAdvisory({ repository: REPOSITORY, ...ADVISORY }, runner),
    { id: "GHSA-1", url: "u", fork: undefined });
  assert.deepEqual(calls[0][2].vulnerabilities, [{ package: { ecosystem: "maven", name: PRODUCT.name },
    vulnerable_version_range: PRODUCT.vulnerable, patched_versions: PRODUCT.fixed }]);
  assert.deepEqual(calls[1], ["PATCH", `repos/${REPOSITORY}/security-advisories/GHSA-1`,
    { collaborating_teams: ["security"] }]);
  const { untold } = await createAdvisory({ repository: REPOSITORY, ...ADVISORY }, github(created, "HTTP 422").runner);
  assert.match(untold, /HTTP 422/);
});

test("nothing is sent before the fork can be used, nor to one that is not private", async () => {
  let clock = 0;
  const time = { now: () => clock, wait: async (ms) => {
    clock += ms;
  } };
  const { calls, runner } = github({}, { full_name: FORK }, "HTTP 404", { private: true }, "HTTP 404",
    { private: true }, {});
  const open = (gh) => openFork({ repository: REPOSITORY, id: "GHSA-1", base: "master" }, gh, time);
  assert.equal(await open(runner), FORK);
  assert.equal(calls.filter(([method]) => method === "POST").length, 1);
  // The one that is there is used.
  const there = { private_fork: { full_name: FORK } };
  await open(github(there, { private: true }, {}).runner);
  await assert.rejects(open(github(there, { private: false }).runner), /not private/);
  await assert.rejects(open(github({ private_fork: { full_name: REPOSITORY } }).runner), /does not look like one/);
  await assert.rejects(open(github(there, ...Array(200).fill("HTTP 404")).runner), /not ready yet/);
});

test("the address of the advisory is put once on its issue", async () => {
  const sent = [];
  const request = (links) => async (url, { method, body }) => {
    if (method === "POST") sent.push(JSON.parse(body));
    return { ok: true, json: async () => links };
  };
  await linkAdvisory("BLOG-1", "u", { token: "t", request: request([{ object: { url: "u" } }]) });
  assert.deepEqual(sent, []);
  await linkAdvisory("BLOG-1", "u", { token: "t", request: request([]) });
  assert.deepEqual(sent, [{ object: { url: "u", title: "Security Advisory" } }]);
});

test("only a committer who can read the security repository works on a vulnerability", async () => {
  const PRIVATE = "repos/xwiki/xwiki-dev-security-llm";
  const plugins = JSON.stringify([{ id: "xwiki-security@a", version: "1.0.0", enabled: true, installPath: "/p" }]);
  const why = (push, readable, installed = plugins) => whyNoSecurity(REPOSITORY, async (command, [, path]) => {
    if (command === "claude") return { code: 0, stdout: installed, stderr: "" };
    if (path === PRIVATE && readable !== true) return { code: 1, stdout: "", stderr: readable };
    return { code: 0, stdout: JSON.stringify({ permissions: { push } }), stderr: "" };
  });
  assert.equal(await why(true, true), undefined);
  // The plugin can have been copied.
  assert.match(await why(true, "HTTP 404"), /private repository/);
  assert.match(await why(false, true), /Only a committer of xwiki\/xwiki-platform/);
  assert.match(await why(true, true, "[]"), /not installed/);
  await assert.rejects(why(true, "HTTP 502"), /did not say/);
});

test("the security policy is asked for by name, as its site refuses who gives none", async () => {
  const answer = (status) => async (url, { headers }) => {
    assert.ok(headers["User-Agent"]);
    return { ok: status === 200, status, json: async () => ({ content: "The template" }) };
  };
  assert.equal(await readPolicy(answer(200)), "The template");
  await assert.rejects(readPolicy(answer(403)), /answered 403/);
});
