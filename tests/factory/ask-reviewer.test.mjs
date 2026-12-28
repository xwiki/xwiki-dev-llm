import assert from "node:assert/strict";
import { test } from "node:test";
import { answerOf, askReview, whoKnows, whyNotAsk } from "../../factory/lib/ask-reviewer.mjs";

const text = (value) => ({ code: 0, stdout: Buffer.from(JSON.stringify(value)), stderr: "" });
/** GitHub, where only `team` can be asked, and `commits` has those of each file. */
const github = ({ team = [], commits = {} }, sent = []) => async (program, [, path, ...args], { input } = {}) => {
  if (path === "user") return text({ login: "me" });
  const member = /collaborators\/(.*)$/.exec(path)?.[1];
  if (member) return team.includes(member) ? { code: 0, stdout: "", stderr: "" } : { code: 1, stderr: "HTTP 404" };
  if (path.endsWith("/requested_reviewers")) {
    sent.push([path, args[1], JSON.parse(input)]);
    return text({ updated_at: "2026-12-28T10:00:00Z", requested_reviewers: team.map((login) => ({ login })) });
  }
  return text(commits[new URL(path, "https://x").searchParams.get("path")]);
};
const commit = (sha, login, date, type = "User") =>
  ({ sha, author: login && { login, type }, commit: { author: { date, name: `${login} Él` } } });
const change = (path, status = "M") => ({ path, status, added: ["a"], removed: [] });

test("who wrote the last changes of the code is suggested, when GitHub can ask them", async () => {
  const commits = { "ui/A.ts": [commit("1", "ann", "2026-10-15T10:00:00Z"), commit("2", "bob", "2026-10-14T10:00:00Z"),
    commit("3", "bob", "2026-10-13T10:00:00Z"), commit("4", "me", "2026-10-12T10:00:00Z"),
    commit("5", "left", "2026-10-11T10:00:00Z"), commit("6", "bot", "2026-10-10T10:00:00Z", "Bot"),
    commit("7", undefined, "2026-10-09T10:00:00Z")] };
  const changes = [change("ui/A.ts"), change("ui/A.test.ts"), change("ui/New.ts", "A")];
  assert.deepEqual(await whoKnows({ repository: "x/y", changes }, github({ team: ["ann", "bob", "me"], commits })), [
    { login: "bob", why: "2 of the last 7 changes of A.ts, the last one on 14 October 2026" },
    { login: "ann", why: "1 of the last 7 changes of A.ts, the last one on 15 October 2026" }]);
  assert.deepEqual(await whoKnows({ repository: "x/y", changes: changes.slice(1) }, github({})), []);
  // Who reported the issue comes first, if they know the code.
  const [first] = await whoKnows({ repository: "x/y", changes, reporter: "Ann El" },
    github({ team: ["ann", "bob"], commits }));
  assert.deepEqual(first, { login: "ann",
    why: "reported this issue, and made 1 of the last 7 changes of A.ts, the last one on 15 October 2026" });
});

test("someone that GitHub cannot ask is refused with the reason, and an error is not a refusal", async () => {
  const why = (login) => whyNotAsk({ repository: "x/y", login }, github({ team: ["ann", "me"] }));
  assert.equal(await why("ann"), undefined);
  assert.match(await why("ghost"), /ghost: this account does not exist, or has no access to x\/y/);
  assert.match(await why("Me"), /yours/);
  assert.match(await why("../../user"), /not the name of a GitHub account/);
  await assert.rejects(whyNotAsk({ repository: "x/y", login: "ann" }, async (_, [, path]) =>
    path === "user" ? text({ login: "me" }) : { code: 1, stderr: "HTTP 502" }), /502/);
});

test("a review is asked of one person, and it is an error when GitHub did not add them", async () => {
  const sent = [];
  const ask = (login) => askReview({ repository: "x/y", number: 3, login }, github({ team: ["Ann"] }, sent));
  assert.equal(await ask("ann"), "2026-12-28T10:00:00Z");
  assert.deepEqual(sent, [["repos/x/y/pulls/3/requested_reviewers", "POST", { reviewers: ["ann"] }]]);
  await assert.rejects(ask("bob"), /did not add bob/);
});

test("only an approval of the last commit counts, while nothing more is asked", () => {
  const asked = { login: "ann", at: "2026-12-28T10:00:00Z" };
  const review = (state, more) => ({ author: "Ann", state, commit: "c2", at: "2026-12-28T11:00:00Z", ...more });
  const answer = (reviews, requested) => answerOf(asked, { head: "c2", reviews, requested });
  assert.equal(answer([review("APPROVED")]), "approved");
  assert.equal(answer([review("APPROVED"), review("COMMENTED")]), "approved");
  assert.equal(answer([review("APPROVED")], ["ann"]), "waiting");
  assert.equal(answer([review("APPROVED", { commit: "c1" })]), "older");
  assert.equal(answer([review("APPROVED"), review("CHANGES_REQUESTED")]), "changes");
  assert.equal(answer([review("DISMISSED")]), "dismissed");
  assert.equal(answer([review("COMMENTED")]), "comments");
  assert.equal(answer([review("APPROVED", { author: "bob" })]), "removed");
  assert.equal(answer([review("COMMENTED", { at: "2026-12-28T09:00:00Z" })]), "removed");
});
