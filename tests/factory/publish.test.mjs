import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { headline } from "../../factory/lib/no-issue.mjs";
import {
  askPublish, checkBase, makeCommit, modelName, problemWithTexts, publishPrompt, quiet, readBranches,
  sendPullRequest,
} from "../../factory/lib/publish.mjs";
import { run } from "../../factory/lib/sbx.mjs";

let root;
let server;
let checkout;
let fix;
let calls;
let open;

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();

/** git is real, against a repository of this folder; gh is not. */
const runner = async (program, args, options) => {
  if (program !== "gh") return run(program, args, options);
  calls.push(args);
  const stdout = args[1] === "list" ? JSON.stringify(open.map((one) => one.url ? one : { url: one }))
    : "Creating…\nhttps://github.com/x/y/pull/1\n";
  return { code: 0, stdout: Buffer.from(stdout), stderr: "" };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-publish-"));
  server = join(root, "server.git");
  checkout = join(root, "checkout");
  calls = [];
  open = [];
  git(root, "init", "--quiet", "--bare", "--initial-branch=master", server);
  git(root, "clone", "--quiet", server, checkout);
  for (const [name, value] of [["user.name", "Op"], ["user.email", "op@example.org"], ["commit.gpgsign", "false"]]) {
    git(checkout, "config", name, value);
  }
  writeFileSync(join(checkout, "a.txt"), "one\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Start");
  git(checkout, "push", "--quiet", "origin", "HEAD:refs/heads/master");
  writeFileSync(join(checkout, "a.txt"), "two\n");
  fix = execFileSync("git", ["diff", "--binary"], { cwd: checkout });
  git(checkout, "checkout", "--quiet", "a.txt");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const send = (commit, more = {}) => sendPullRequest({ checkout, repository: "x/y", commit, branch: "BLOG-1",
  base: "master", title: "BLOG-1: Bug", bodyFile: "body.md", ...more }, runner);

test("the commit holds the fix alone, by the operator, and the checkout is untouched", async () => {
  const message = "BLOG-1: Bug\n\n* Use `@Inject`, see `#12`\n\nCo-Authored-By: Claude Opus 5.6 <a@b.c>\n";
  writeFileSync(join(checkout, "secret.txt"), "not mine to send");
  const commit = await makeCommit({ checkout, fix, message });
  assert.equal(git(checkout, "show", "--format=%an|%s", "--name-only", commit), "Op|BLOG-1: Bug\n\na.txt");
  assert.match(git(checkout, "show", "-s", "--format=%b", commit),
    /\* Use `@Inject`, see `#12`\n\nCo-Authored-By: Claude Opus/);
  assert.equal(git(checkout, "status", "--short"), "?? secret.txt");
});

test("a next commit goes on top of the last one, fetched when the clone does not have it", async () => {
  const first = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  await send(first);
  const fresh = join(root, "fresh");
  git(root, "clone", "--quiet", "--single-branch", `file://${server}`, fresh);
  for (const [name, value] of [["user.name", "Op"], ["user.email", "op@example.org"], ["commit.gpgsign", "false"]]) {
    git(fresh, "config", name, value);
  }
  const better = fix.toString().replace("two", "three");
  const second = await makeCommit({ checkout: fresh, fix: Buffer.from(better), message: "BLOG-1: Bug", parent: first });
  assert.equal(git(fresh, "rev-parse", `${second}^`), first);
  assert.match(git(fresh, "show", "--format=", second), /-two\n\+three/);
});

test("the branch is created and the pull request opened, once even when the run stopped in between", async () => {
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  assert.equal((await send(commit)).url, "https://github.com/x/y/pull/1");
  assert.equal(git(server, "rev-parse", "BLOG-1"), commit);
  assert.equal(git(server, "log", "--format=%s", "master"), "Start");
  open = ["https://github.com/x/y/pull/1"];
  assert.equal((await send(commit)).url, open[0]);
  assert.equal(calls.filter((args) => args[1] === "create").length, 1);
  assert.equal(calls.filter(([, path]) => path === "repos/x/y/issues/1/assignees").length, 2);
  // Someone else's fork can have a branch with the same name.
  open = [{ url: "https://github.com/x/y/pull/9", isCrossRepository: true }];
  assert.equal((await send(commit)).url, "https://github.com/x/y/pull/1");
  assert.equal(calls.filter((args) => args[1] === "create").length, 2);
});

test("a commit whose pull request failed can be replaced by the next one", async () => {
  const first = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  git(checkout, "push", "--quiet", "origin", `${first}:refs/heads/BLOG-1`);
  const second = await makeCommit({ checkout, fix, message: "BLOG-1: Bug, better" });
  await assert.rejects(send(second), /already exists/);
  await send(second, { earlier: [first] });
  assert.equal(git(server, "rev-parse", "BLOG-1"), second);
});

test("the pictures go with the pull request, which counts as open even when one was not uploaded", async () => {
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  const asked = { checkout, repository: "x/y", commit, branch: "BLOG-1", base: "master", title: "t", bodyFile: "b.md",
    pictures: ["/run/shots/a.png", "/run/shots/b.png"] };
  const failing = (stdout, stderr) => async (program, args, options) => program === "gh" && args[1] === "create"
    ? { code: 1, stdout: Buffer.from(stdout), stderr } : runner(program, args, options);
  await sendPullRequest(asked, runner);
  assert.deepEqual(calls.find(([, what]) => what === "create").slice(-6),
    ["--attach", "/run/shots/a.png", "--attach", "/run/shots/b.png", "--repo", "x/y"]);
  assert.deepEqual(await sendPullRequest(asked, failing("https://github.com/x/y/pull/2\n", "upload failed")),
    { url: "https://github.com/x/y/pull/2", problem: "upload failed", unassigned: undefined });
  await assert.rejects(sendPullRequest(asked, failing("", "unknown flag: --attach\n\nUsage:")), /2\.99 or later/);
  await assert.rejects(sendPullRequest(asked, failing("", "no rights")), /gh pr create failed: no rights/);
});

test("the pull request is assigned to the operator, who is told when it could not be", async () => {
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  const assigning = (answer) => async (program, args, options) => {
    if (args[1] === "user") return { code: 0, stdout: Buffer.from("op\n"), stderr: "" };
    if (args[0] !== "api") return runner(program, args, options);
    calls.push([args[1], JSON.parse(options.input)]);
    return answer;
  };
  const asked = { checkout, repository: "x/y", commit, branch: "BLOG-1", base: "master", title: "t", bodyFile: "b.md" };
  assert.equal((await sendPullRequest(asked, assigning({ code: 0 }))).unassigned, undefined);
  assert.deepEqual(calls.at(-1), ["repos/x/y/issues/1/assignees", { assignees: ["op"] }]);
  // Someone who cannot commit there cannot assign it either: there is nothing to tell.
  assert.equal((await sendPullRequest(asked, assigning({ code: 1, stderr: "HTTP 403" }))).unassigned, undefined);
  const { problem, unassigned } = await sendPullRequest(asked, assigning({ code: 1, stderr: "HTTP 502" }));
  assert.equal(problem, undefined);
  assert.match(unassigned, /not assigned to you/);
});

test("a branch that someone else created is never overwritten", async () => {
  git(checkout, "push", "--quiet", "origin", "HEAD:refs/heads/BLOG-1");
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  await assert.rejects(send(commit), /already exists/);
  assert.notEqual(git(server, "rev-parse", "BLOG-1"), commit);
  assert.equal(calls.length, 0);
});

test("a main branch that moved is a problem only when the fix no longer merges", async () => {
  const commit = await makeCommit({ checkout, fix, message: "BLOG-1: Bug" });
  const other = join(root, "other");
  git(root, "clone", "--quiet", server, other);
  const push = (file, text) => {
    writeFileSync(join(other, file), text);
    git(other, "add", "--all");
    git(other, "-c", "user.name=b", "-c", "user.email=b@example.org", "-c", "commit.gpgsign=false",
      "commit", "--quiet", "-m", file);
    git(other, "push", "--quiet", "origin", "master");
  };
  push("b.txt", "new\n");
  assert.deepEqual(await checkBase({ checkout, commit }), { base: "master", problem: "" });
  push("a.txt", "three\n");
  assert.match((await checkBase({ checkout, commit })).problem, /no longer merges into master/);
});

test("names and numbers that GitHub would link are put in backticks, once", () => {
  assert.equal(quiet("@since and `@param` in #12, not a@b.c nor #deleteCategory"),
    "`@since` and `@param` in `#12`, not a@b.c nor #deleteCategory");
});

test("the model is named as in the log of its session", () => {
  assert.equal(modelName('{"model":"claude-opus-5-6"}'), "Claude Opus 5.6");
  assert.equal(modelName('{"model":"claude-haiku-5-5-20260901"}'), "Claude Haiku 5.5");
  assert.equal(modelName('{"model":"claude-sonnet-6-20270101"}'), "Claude Sonnet 6");
  assert.equal(modelName(""), "Claude");
});

test("the session gets what was run and measured", async () => {
  const facts = { key: "BLOG-1", title: "Bug", type: "Bug", modules: ["ui"],
    checks: ["Build passes."], commitDoes: ["Changes"], model: "Claude Opus 5.6",
    proof: [{ class: "a.B", method: "c" }],
    fix: { change: "Changes", effect: "Works", watchOut: [], changedTests: [],
      functionalTests: [{ module: "it", select: "AllIT$X" }] } };
  const dataOf = async (more) =>
    JSON.parse(/^DATA-\S+\n([^]*)\nDATA-\S+$/m.exec(await publishPrompt({ ...facts, ...more }))[1]);
  const { commands, provenBy, pullRequest, writtenBy } = await dataOf();
  assert.deepEqual([provenBy, pullRequest, writtenBy], [["a.B#c"], "", "Claude Opus 5.6"]);
  assert.match(commands[0], /-pl ui -am$/);
  assert.match(commands[1], /-pl it -am '-Dit\.test=AllIT\$X'$/);
  assert.match((await dataOf({ alone: true, testModules: ["objects", "it"] })).commands.join("\n"),
    /-pl ui\n.*-pl objects,it '-Dit\.test=/);
  assert.deepEqual((await dataOf({ alsoSolves: [{ key: "BLOG-2", title: "Other", told: true }] })).alsoSolves,
    [{ key: "BLOG-2", title: "Other" }]);
});

test("the session that writes the texts knows the latest maintenance branches", async () => {
  const names = ["stable-18.4.x", "stable-9.11.x", ...[1, 2, 3, 4, 5, 6, 7].map((minor) => `stable-17.${minor}.x`)];
  const heads = names.map((name) => `abc\trefs/heads/${name}\n`).join("");
  const runner = async () => ({ code: 0, stdout: Buffer.from(heads) });
  const branches = await readBranches({ checkout: root }, runner);
  assert.deepEqual([branches.length, branches[0], branches.at(-1)], [8, "stable-17.1.x", "stable-18.4.x"]);
  assert.equal(await readBranches({ checkout: root }, async () => ({ code: 1, stderr: "No network" })), undefined);
});

test("texts without the title, the AI attribution or a body, or that notify someone, do not go out", () => {
  const trailer = "\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>";
  const credit = "\n\nGenerated with [Claude Code](https://claude.com/claude-code)";
  const check = (commit, body = `Text${credit}`, url = undefined) => problemWithTexts({ commit, body },
    { first: headline({ key: "BLOG-1", title: "Use  @since " }), model: "Claude Opus 5.6", url });
  const good = `BLOG-1: Use @since${trailer}`;
  assert.equal(check(`BLOG-1: Use @since\n\n* Uses \`@since\`${trailer}\n`,
    `See \`#12\`\n\n\`\`\`\n@Test #13\n\`\`\`${credit}`), undefined);
  assert.equal(check(good, "", "https://x"), undefined);
  assert.match(check(`BLOG-1: Something else${trailer}`), /must be "BLOG-1: Use @since"/);
  assert.match(check("BLOG-1: Use @since\n\n* Fix"), /AI attribution "Co-Authored-By: Claude Opus 5\.6/);
  assert.match(check(good, " "), /missing/);
  assert.match(check(good, "Text"), /AI attribution/);
  const withPicture = (body) => problemWithTexts({ commit: good, body: `${body}${credit}` },
    { first: "BLOG-1: Use @since", model: "Claude Opus 5.6", pictures: ["a.png"] });
  assert.match(withPicture("See shots/a.png"), /must show the screenshot `shots\/a\.png`/);
  assert.equal(withPicture("![The button](shots/a.png)"), undefined);
  assert.match(check(`BLOG-1: Use @since\n\n* See @ann${trailer}`), /backticks/);
  assert.match(check(good, `Like #12${credit}`), /backticks/);
});

/** Asks in a page where the operator answers with the next of `replies`: what they left in the page, and a choice. */
async function publishFromPage(replies) {
  const path = (name) => join(root, name);
  writeFileSync(path("fix.patch"), fix);
  writeFileSync(path("commit-message.txt"), "BLOG-1: Bug\n");
  writeFileSync(path("pull-request.md"), "Body\n");
  const shown = [];
  const sent = [];
  const quietly = () => {};
  const term = { say: (text) => shown.push(text), step: quietly, title: quietly,
    ask: async (title, choices, { texts, apply }) => {
      shown.push(texts.commit);
      const { values = {}, before = quietly, choice = "p" } = replies.shift();
      before(path);
      await apply({ commit: texts.commit, body: texts.body, ...values });
      return choice;
    } };
  const record = { data: { key: "BLOG-1", publish: {}, stages: { fix: { result: {} } } }, path, save: async () => {} };
  const result = await askPublish({ term, record, repository: "x/y" }, {
    makeCommit: async ({ message }) => message, checkBase: async () => ({ base: "master", problem: "" }),
    sendPullRequest: async ({ commit, title, bodyFile }) => {
      sent.push([commit, title, readFileSync(bodyFile, "utf8")]);
      return { url: "url" };
    } });
  return { result, shown, sent, saved: readFileSync(path("commit-message.txt"), "utf8") };
}

test("what is sent is what the operator left in the page", async () => {
  const { result, sent } = await publishFromPage([
    { values: { commit: "BLOG-1: Bug\r\n\r\n* Mine\r\n", body: "New" } }]);
  assert.equal(result, "sent");
  assert.deepEqual(sent, [["BLOG-1: Bug\n\n* Mine\n", "BLOG-1: Bug", "New"]]);
});

test("a text changed on the disk meanwhile is shown before it is sent", async () => {
  const { sent, shown } = await publishFromPage([
    { before: (path) => writeFileSync(path("commit-message.txt"), "BLOG-1: Other\n") }, { choice: "q" }]);
  assert.deepEqual(sent, []);
  assert.equal(shown.at(-1), "BLOG-1: Other\n");
});

test("a commit message without the issue's key is refused, and an edited text is kept for later", async () => {
  const { sent, saved, result } = await publishFromPage([{ values: { commit: "Bug" } }, { choice: "q" }]);
  assert.deepEqual([sent, saved, result], [[], "Bug", "later"]);
});
