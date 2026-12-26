import assert from "node:assert/strict";
import { test } from "node:test";
import { inline, markdown } from "../../factory/web/markdown.js";

const tags = (text) => markdown(text).map(([tag]) => tag);

test("code, stress and addresses are read in a text, and nothing else", () => {
  assert.deepEqual(inline("Use `a*b*` and **not `c`**, *really*: [the page](https://x.org/a) or https://y.org/b."), [
    "Use ", ["code", ["a*b*"]], " and ", ["strong", ["not ", ["code", ["c"]]]], ", ", ["em", ["really"]], ": ",
    ["a", ["the page"], { href: "https://x.org/a" }], " or ", ["a", ["https://y.org/b"], { href: "https://y.org/b" }],
    "."]);
  for (const text of ["2 * 3 * 4", "a_b_c", "[x](javascript:alert(1))", "<img src=x onerror=alert(1)>", "* "]) {
    assert.deepEqual(inline(text), [text]);
  }
});

test("the answers that JIRA-110 got are read as they were meant", () => {
  const text = ["**Table:** no empty cells.", "```", "| a | b |", "* not a list", "```", "", "To decide:", "- One",
    "  goes on", "- Two:", "  1. first", "  2. second", "", "| Type | Key |", "|---|:-:|", "| Bug | `A|B` |", "| x |",
    "## Next", "> quoted", "---", "End"].join("\n");
  assert.deepEqual(tags(text), ["p", "pre", "p", "ul", "table", "h4", "blockquote", "hr", "p"]);
  const [, pre, , list, table] = markdown(text);
  assert.deepEqual(pre, ["pre", ["| a | b |\n* not a list"]]);
  assert.deepEqual(list[1][0], ["li", ["One", " ", "goes on"]]);
  assert.deepEqual(list[1][1][1][1][0], "ol");
  const [, body] = table[1];
  assert.deepEqual(body[1].map(([, cells]) => cells.map(([, content]) => content)),
    [[["Bug"], [["code", ["A|B"]]]], [["x"], []]]);
});

test("lists keep their numbers and what is in them, and a line break stays", () => {
  assert.deepEqual(markdown("3. a\n\n4. b"), [["ol", [["li", ["a"]], ["li", ["b"]]], { start: 3 }]]);
  assert.deepEqual(tags("- a\n\n  ```\n  x\n  ```\n- b\n\nEnd"), ["ul", "p"]);
  assert.deepEqual(markdown("a\nb"), [["p", ["a", ["br", []], "b"]]]);
  assert.deepEqual(tags("- a\n1. b"), ["ul", "ol"]);
  assert.deepEqual(tags("- - -\n- a\n---"), ["ul", "hr"]);
});

test("a title keeps a # that is a part of it", () => {
  assert.deepEqual(markdown("## About C#\n# Two ##"), [["h4", ["About C#"]], ["h4", ["Two"]]]);
});

test("any text is read to its end", () => {
  for (const text of ["", "```", "```\nx", "|", "| a\n|-", "- ", "-", ">", "    x", "- a\n\n\n", "  - a\n- b", "#",
    "**", "1) a\n   - b\n 2) c", "a\n    - b"]) {
    assert.ok(Array.isArray(markdown(text)), text);
  }
});
