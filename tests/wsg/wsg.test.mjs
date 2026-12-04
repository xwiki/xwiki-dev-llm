import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { indexGuidelines, loadPin, loadScope, main, renderGuideline, resolveRequest, sourceUrl } from "../../xwiki/scripts/wsg.mjs";

const fixture = readFileSync(fileURLToPath(new URL("./guidelines-fixture.json", import.meta.url)), "utf8");
const okFetch = async () => ({ ok: true, status: 200, text: async () => fixture });

// scope ids of the fixture: its own, so the test does not depend on the real list's contents
const run = async (argv, fetchImpl = okFetch) => {
  const out = [];
  const err = [];
  const code = await main(argv, { fetchImpl, out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

test("the pin names a full commit SHA and the file it matches", () => {
  const pin = loadPin();
  assert.match(pin.sha, /^[0-9a-f]{40}$/);
  assert.match(pin.lastModified, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(sourceUrl(pin), `https://raw.githubusercontent.com/w3c/sustainableweb-wsg/${pin.sha}/guidelines.json`);
});

test("the in-scope list holds IDs only and none of the excluded ones", () => {
  const scope = loadScope();
  const excluded = ["2.1", "2.2", "2.3", "2.7", "2.8", "2.13", "2.14", "2.15", "2.16", "2.17", "3.1", "3.6", "3.8", "3.13", "3.15"];
  for (const id of scope) assert.match(id, /^[23]\.\d+$/);
  for (const id of excluded) assert.ok(!scope.includes(id), id);
});

test("guidelines are numbered by section and position", () => {
  const byId = indexGuidelines(JSON.parse(fixture));
  assert.equal(byId.get("3.2").guideline, "Minify and remove unused code");
  assert.equal(byId.get("3.3").id, "3.3");
});

test("a section expands to its in-scope rules, an out-of-scope ID is skipped", () => {
  const scope = ["3.2", "3.3", "2.4"];
  assert.deepEqual(resolveRequest(["3"], scope), { ids: ["3.2", "3.3"], skipped: [] });
  assert.deepEqual(resolveRequest(["3.2", "3.1", "9"], scope), { ids: ["3.2"], skipped: ["3.1", "9"] });
});

test("a rule renders with its criteria", () => {
  const g = indexGuidelines(JSON.parse(fixture)).get("3.2");
  assert.match(renderGuideline(g), /## WSG 3\.2 Minify and remove unused code\n.*\n.*\n- Minification \(minification\): Minify assets\./);
});

test("main prints only the asked rule, from the pinned URL", async () => {
  const urls = [];
  const { code, out } = await run(["3.2"], async (url) => (urls.push(url), okFetch()));
  assert.equal(code, 0);
  assert.match(out, /WSG 3\.2/);
  assert.doesNotMatch(out, /3\.3|Set goals/);
  assert.equal(urls.length, 1);
  assert.ok(urls[0].includes(loadPin().sha));
});

test("a failed fetch exits 2 and tells the caller to cite nothing", async () => {
  const { code, out, err } = await run(["3.2"], async () => ({ ok: false, status: 503, text: async () => "" }));
  assert.equal(code, 2);
  assert.equal(out, "");
  assert.match(err, /citations are missing/);
  const thrown = await run(["3.2"], async () => { throw new Error("offline"); });
  assert.equal(thrown.code, 2);
});

test("no argument is a usage error", async () => {
  assert.equal((await run([])).code, 1);
});

test("--json carries the pin, the rules and what was out of scope", async () => {
  const { out } = await run(["3.2", "3.1", "--json"]);
  const parsed = JSON.parse(out);
  assert.equal(parsed.pin, loadPin().sha);
  assert.equal(parsed.rules[0].id, "3.2");
  assert.deepEqual(parsed.outOfScope, ["3.1"]);
});
