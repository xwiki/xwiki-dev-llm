import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addFact, factTexts, problemWithFact, withFact } from "../../factory/lib/knowledge.mjs";

const SOURCE = { url: "https://dev.xwiki.org/xwiki/bin/view/Community/Testing", version: "3.1", sections: ["Rules"] };
const FACT = { outcome: "done", problem: "", title: "where a test goes", fact: "Put it\nthere.", sources: [SOURCE],
  target: "kb/testing/strategy.md", probe: "Where?", note: "Puts it elsewhere, see #12." };
const entry = (id, target, status = "candidate") =>
  ({ id, fact: "A fact", sources: [SOURCE], kb_target: target, probe: "What?", status, note: "A note" });
const ENTRIES = [entry("F04", "kb/a/a.md", "done"), entry("B01", FACT.target), entry("B02", "kb/a/b.md"),
  entry("B03", "kb/a/b.md", "dropped")];

test("a fact goes after those that wait for the same file, with an id of its own", () => {
  const ids = (target) => withFact(ENTRIES, { ...FACT, target }).entries.map(({ id }) => id);
  assert.deepEqual(ids(FACT.target), ["F04", "B01", "F05", "B02", "B03"]);
  assert.deepEqual(ids("kb/new/file.md"), ["F04", "B01", "B02", "F05", "B03"]);
  assert.deepEqual(withFact([], FACT).entries.map(({ id }) => id), ["F01"]);
  assert.equal(withFact(ENTRIES, FACT).entry.fact, "Put it there.");
});

test("a fact needs a page of the project, a file of the knowledge base and a question", () => {
  assert.equal(problemWithFact(FACT, ENTRIES), undefined);
  assert.equal(problemWithFact({ outcome: "blocked" }, ENTRIES), undefined);
  for (const [wrong, reason] of [[{ target: "README.md" }, /`target` is a file/], [{ probe: "" }, /probe/],
    [{ sources: [] }, /sources/], [{ sources: [{ ...SOURCE, url: "https://forum.xwiki.org/t/1" }] }, /sources/]]) {
    assert.match(problemWithFact({ ...FACT, ...wrong }, ENTRIES), reason);
  }
});

test("the patch only adds the fact, and leaves the clone as it was", async () => {
  const checkout = mkdtempSync(join(tmpdir(), "factory-knowledge-test-"));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b",
      "-c", "commit.gpgsign=false", ...args], { cwd: checkout, encoding: "utf8" });
    const file = join(checkout, "eval", "backlog.json");
    const before = `${JSON.stringify(ENTRIES, null, 2)}\n`;
    mkdirSync(join(checkout, "eval"));
    writeFileSync(file, before);
    git("init", "--quiet");
    git("add", "-A");
    git("commit", "--quiet", "-m", "a");
    const { patch, entry: added } = await addFact(checkout, FACT);
    assert.equal(added.id, "F05");
    assert.equal(readFileSync(file, "utf8"), before);
    const lines = patch.toString().split("\n");
    assert.equal(lines.filter((line) => /^-(?!--)/.test(line)).length, 0);
    assert.ok(lines.includes('+    "id": "F05",'));
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});

test("the pull request says which page states the rule, and that nothing enters the knowledge base yet", () => {
  const { title, commit, body } = factTexts({ finding: { issues: ["BLOG-1"] }, title: FACT.title,
    entry: withFact(ENTRIES, FACT).entry, proof: { passed: 9 }, model: "Claude Opus 5.6" });
  assert.equal(title, "[Misc] KB backlog: where a test goes");
  assert.match(commit, /\n\n\* F05: .*\n\nCo-Authored-By: Claude Opus 5\.6 /);
  assert.match(body, /Community\/Testing \(version 3\.1, Rules\)/);
  assert.match(body, /see `#12`/);
});
