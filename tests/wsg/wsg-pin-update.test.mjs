import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexGuidelines, loadPin } from "../../xwiki/scripts/wsg.mjs";
import { diffGuidelines, main, renderBody } from "../../scripts/wsg-pin-update.mjs";

const doc = (lastModified, guidelines) => ({ lastModified, category: [{ id: "3", guidelines: guidelines.map(([id, guideline]) => ({ id, guideline })) }] });
const OLD = doc("2026-08-25", [["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]]);
// new "n" inserted first (a, b, c shift), b retitled, c removed, d added
const NEW = doc("2026-09-30", [["n", "Newcomer"], ["a", "Alpha"], ["b", "Beta renamed"], ["d", "Delta"]]);

test("diff matches by slug: added, removed, renumbered, retitled, unclassified, stale scope", () => {
  const d = diffGuidelines(indexGuidelines(OLD), indexGuidelines(NEW), ["3.1", "3.3", "3.4"]);
  assert.deepEqual(d.added.map((g) => g.id), ["3.1", "3.4"]);
  assert.deepEqual(d.removed.map((g) => g.id), ["3.3"]);
  assert.deepEqual(d.renumbered.map((r) => `${r.from}>${r.to}`), ["3.1>3.2", "3.2>3.3"]);
  assert.deepEqual(d.retitled.map((r) => r.id), ["3.3"]);
  assert.deepEqual(d.unclassified.map((g) => g.id), []);
  assert.deepEqual(d.shiftedInScope.map((r) => r.from), ["3.1"]);
  assert.deepEqual(d.missingFromScope, []);
  assert.deepEqual(diffGuidelines(indexGuidelines(OLD), indexGuidelines(NEW), ["3.2"]).unclassified.map((g) => g.id), ["3.1", "3.4"]);
  assert.deepEqual(diffGuidelines(indexGuidelines(OLD), indexGuidelines(doc("x", [["a", "Alpha"]])), ["3.3"]).missingFromScope, ["3.3"]);
});

test("the body lists each section and the compare link", () => {
  const pin = loadPin();
  const d = diffGuidelines(indexGuidelines(OLD), indexGuidelines(NEW), ["3.2"]);
  const body = renderBody(pin, { sha: "f".repeat(40), lastModified: "2026-09-30" }, d, ["3.2"]);
  assert.match(body, /compare\/.*\.\.\.f{40}/);
  assert.match(body, /### Unclassified[^#]*- 3\.1 Newcomer/);
  assert.match(body, /### Removed\n\n- 3\.3 Gamma/);
});

function setup(latestSha) {
  const dir = mkdtempSync(join(tmpdir(), "wsg-"));
  const pinFile = join(dir, "wsg-pin.json");
  const bodyFile = join(dir, "body.md");
  const pin = loadPin();
  writeFileSync(pinFile, JSON.stringify(pin));
  const fetchImpl = async (url) => {
    const text = url.includes("api.github.com") ? JSON.stringify([{ sha: latestSha }]) : JSON.stringify(url.includes(pin.sha) ? OLD : NEW);
    return { ok: true, status: 200, text: async () => text };
  };
  const out = [];
  return { pinFile, bodyFile, fetchImpl, out, pin, run: () => main(["--body", bodyFile], { fetchImpl, pinFile, out: (s) => out.push(s), env: {} }) };
}

test("an unchanged upstream commit changes nothing", async () => {
  const t = setup(loadPin().sha);
  assert.equal(await t.run(), 0);
  assert.deepEqual(t.out, ["changed=false"]);
  assert.equal(JSON.parse(readFileSync(t.pinFile, "utf8")).sha, t.pin.sha);
});

test("a newer upstream commit bumps the pin and writes the body", async () => {
  const sha = "a".repeat(40);
  const t = setup(sha);
  assert.equal(await t.run(), 0);
  assert.deepEqual(t.out, ["changed=true"]);
  const pin = JSON.parse(readFileSync(t.pinFile, "utf8"));
  assert.equal(pin.sha, sha);
  assert.equal(pin.lastModified, "2026-09-30");
  assert.equal(pin.repo, t.pin.repo);
  assert.match(readFileSync(t.bodyFile, "utf8"), /### Added/);
});

test("an unreadable upstream exits 2 and leaves the pin", async () => {
  const t = setup("b".repeat(40));
  const err = [];
  const code = await main([], { fetchImpl: async () => ({ ok: false, status: 503 }), pinFile: t.pinFile, out: () => {}, err: (s) => err.push(s), env: {} });
  assert.equal(code, 2);
  assert.match(err[0], /503/);
  assert.equal(JSON.parse(readFileSync(t.pinFile, "utf8")).sha, t.pin.sha);
});
