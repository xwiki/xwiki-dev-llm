import assert from "node:assert/strict";
import { test } from "node:test";
import { riskOf } from "../../factory/lib/plan.mjs";

const high = (why, ...kinds) => ({ level: "high", kinds, why });
const risk = (triage, plan, raised) => riskOf({ raised, stages: {
  triage: { result: { answer: { tier: triage } } }, plan: plan && { result: { answer: { tier: plan } } } } });

test("the plan gives the reason of the risk again, and takes no risk away", () => {
  const first = high("It migrates data.", "migration");
  assert.deepEqual(risk(first).why, ["It migrates data."]);
  assert.deepEqual(risk(first, high("It migrates the credentials.", "migration", "api")).why,
    ["It migrates the credentials."]);
  assert.deepEqual(risk(first, high("It changes an API.", "api"), [{ kinds: [], why: "It is long." }]).why,
    ["It migrates data.", "It changes an API.", "It is long."]);
  const low = risk(first, { level: "low", kinds: [], why: "" });
  assert.deepEqual([low.kinds, low.why], [["migration"], ["It migrates data."]]);
});
