import assert from "node:assert/strict";
import { test } from "node:test";
import { whatIs } from "../../factory/web/start.js";

test("one field takes an issue, a pull request, a topic of the forum or an idea", () => {
  const found = (text) => {
    const { kind, key, id } = whatIs(text);
    return [kind, key ?? id];
  };
  for (const text of [" blog-273 ", "https://jira.xwiki.org/browse/BLOG-273",
    "https://jira.xwiki.org/browse/BLOG-273?a=b",
    "https://op.xwiki.org/work_packages/BLOG-273", "https://op.xwiki.org/projects/x/work_packages/BLOG-273/activity"]) {
    assert.deepEqual(found(text), ["issue", "BLOG-273"], text);
  }
  for (const text of ["https://github.com/xwiki/xwiki-docker/pull/118",
    "https://github.com/xwiki/xwiki-docker/pull/118/changes#r1"]) {
    assert.deepEqual(found(text), ["pull", "gh:xwiki/xwiki-docker#118"], text);
  }
  for (const text of ["https://forum.xwiki.org/t/19132", "https://forum.xwiki.org/t/first-draft-2/19132/7"]) {
    assert.deepEqual(found(text), ["topic", "forum:19132"], text);
  }
  assert.deepEqual(found("Fix what BLOG-273 left open"), ["idea", undefined]);
  // Nothing starts with these, and the operator is told why.
  for (const text of ["", "faster search", "https://example.org/a", "https://github.com/xwiki/xwiki-docker"]) {
    assert.equal(found(text)[0], undefined, text);
  }
  assert.match(whatIs("faster search").says, /Say a little more/);
});
