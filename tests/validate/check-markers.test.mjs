import { test } from "node:test";
import assert from "node:assert/strict";
import { malformedMarkers } from "../../scripts/check-markers.mjs";

test("a stopgap marker naming its issue is accepted", () => {
  assert.deepEqual(malformedMarkers("- Never do X (check: XCOMMONS-1234).\n- Nor Y (check: XWIKI-1)"), []);
});

test("a marker the consolidation routine would not find is reported", () => {
  assert.deepEqual(malformedMarkers("X (check: TODO), Y (Check: XWIKI-12), Z (check:XWIKI-3), T (check: XWIKI-4"),
    ["(check: TODO)", "(Check: XWIKI-12)", "(check:XWIKI-3)", "(check: XWIKI-4"]);
});

test("an issue named for another reason is no marker", () => {
  assert.deepEqual(malformedMarkers("Velocity cannot handle `Optional` until XCOMMONS-1930 is fixed"), []);
});
