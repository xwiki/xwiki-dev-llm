import assert from "node:assert/strict";
import { test } from "node:test";
import { CREATE_ISSUE } from "../../factory/lib/review.mjs";
import { pictureLines, stageRules } from "../../factory/lib/writing.mjs";

const rows = [{ label: "Today", mark: "wrong", cells: ["null", "Blog.Categories"] },
  { label: "After the fix", mark: "right", cells: ["Blog", "Blog.Categories"] }];

test("a picture is drawn as text for the terminal and the files", () => {
  assert.deepEqual(pictureLines({ kind: "table", columns: ["$postsLocation", "$other"], rows }), [
    "                $postsLocation   $other",
    "Today           null             Blog.Categories",
    "After the fix   Blog             Blog.Categories"]);
  assert.deepEqual(pictureLines({ kind: "steps", columns: [], rows: rows.slice(0, 1) }),
    ["Today:", "  null → Blog.Categories"]);
  assert.deepEqual(pictureLines({ kind: "none", columns: [], rows: [] }), []);
  assert.deepEqual(pictureLines(undefined), []);
});

test("a row with too many or too few cells is still drawn, and no text can rewrite the terminal", () => {
  const odd = [{ label: "A\u001b[2K", cells: [] }, { label: "B", cells: ["1", "2\n3"] }];
  assert.deepEqual(pictureLines({ kind: "table", columns: ["x"], rows: odd }).map((line) => line.trim()),
    ["x", "A\uFFFD[2K", "B       1   2 3"]);
  const short = [{ label: "r1", cells: ["longvalue1", "longvalue2", "z"] }, { label: "r2", cells: ["x"] }];
  assert.equal(pictureLines({ kind: "table", columns: ["Before", "After", "Why"], rows: short })[0],
    "     Before       After        Why");
});

test("every stage gets the rules for what the operator reads", async () => {
  for (const stage of ["triage", "reproduce", "plan", "fix", "review", "respond", "publish", "close"]) {
    const rules = await stageRules(stage);
    assert.match(rules, new RegExp(`^You are the ${stage} stage`, "i"));
    assert.match(rules, /\n## How to write for the operator\n/);
  }
});

test("the discussion names the button that creates an issue as the operator sees it", async () => {
  const button = `${CREATE_ISSUE[0].toUpperCase()}${CREATE_ISSUE.slice(1)}`;
  assert.ok((await stageRules("discuss")).includes(`**${button}**`));
});
