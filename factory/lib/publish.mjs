// The Publish stage: the commit and the pull request, sent only as the operator approved them. A session writes their
// texts by the rules of the plugin, from what the earlier stages said and the checks measured.
import { hasNoIssue } from "./no-issue.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { git } from "./sandbox.mjs";
import { isRefused, numberOf } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { oneLine } from "./text.mjs";
import { named } from "./maven.mjs";
import { only } from "./modules.mjs";
import { withIndex } from "./patches.mjs";
import { NEEDS_ACCESS, object, text } from "./schema.mjs";
import { picturesOf, shown } from "./show.mjs";
import { describeCheck } from "./try.mjs";
import { CREDIT, asData, brief, stageRules } from "./writing.mjs";
import { trackerOf } from "./trackers.mjs";

export const PUBLISH_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  commit: text,
  body: text,
  needsAccess: NEEDS_ACCESS,
});

/** GitHub notifies the owner of any `@name`, and links any `#123` to an unrelated pull request, unless in backticks. */
export const quiet = (text) => text.split(/(`[^`\n]*`)/).map((part, i) => i % 2 === 1 ? part
  : part.replace(/(?<![\w/`])(@[A-Za-z][\w-]*|#\d+\b)/g, "`$1`")).join("");

/** The name of the model that wrote the fix, such as "Claude Opus 5.6", from the log of its session. */
export function modelName(log) {
  const id = /"model":"claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=[-"[])/.exec(log);
  if (!id) return "Claude";
  const [, name, major, minor] = id;
  return `Claude ${name[0].toUpperCase()}${name.slice(1)} ${[major, minor].filter(Boolean).join(".")}`;
}

/** How the text of the pull request names a picture: from the folder of the run, where that text is. */
const inBody = (picture) => `shots/${picture}`;

/** How many maintenance branches are told: those before are no longer maintained. */
const MAX_BRANCHES = 8;
/** The names of the latest maintenance branches among `names`, the oldest first. */
export const latestBranches = (names) => names.filter((name) => name.startsWith("stable-"))
  .sort(new Intl.Collator("en", { numeric: true }).compare).slice(-MAX_BRANCHES);

/** The latest maintenance branches of the repository; undefined when they cannot be read. */
export async function readBranches({ checkout }, runner = run) {
  try {
    const heads = (await git(checkout, ["ls-remote", "origin", "refs/heads/stable-*"], {}, runner)).toString();
    return latestBranches([...heads.matchAll(/\trefs\/heads\/(\S+)$/gm)].map(([, name]) => name));
  } catch {
    return undefined;
  }
}

/** What the session is asked, from what the stages said of the fix and what the factory measured. */
export async function publishPrompt(
  { key, title, first, noIssue, type, affects, branches, url, fix, commitDoes, checks, proof, modules, model,
    views = [], tried = [], deliberateMistake, alone = false, testModules = [], alsoSolves = [] }) {
  const { change, effect, watchOut, changedTests, functionalTests } = fix;
  const facts = { ...noIssue ? { noIssue } : { issue: { key, title, type, affects } }, maintenanceBranches: branches,
    pullRequest: url ?? "", commitStartsWith: first, commitDoes,
    alsoSolves: alsoSolves.map(({ key: other, title: of }) => ({ key: other, title: of })),
    fix: { change, effect, watchOut, changedTests }, provenBy: proof.map((test) => named(test)), checks,
    deliberateMistake,
    commands: [["-Plegacy,quality", ...only(modules, alone)], ...functionalTests.map(({ module, select }) =>
      ["-Plegacy,docker,integration-tests",
        ...only(alone ? [...new Set([...testModules, module])] : [module], alone), `'-Dit.test=${select}'`])]
      .map((args) => `mvn clean install ${args.join(" ")}`),
    screenshots: views.map(({ title, look, before, after }) =>
      ({ title, look, before: inBody(before), after: inBody(after) })),
    // The text is public: a defect that was there before, a security problem perhaps, is for the operator alone.
    triedByHand: tried.filter(({ result }) => result === "right").map(describeCheck),
    writtenBy: model, how: "in a run of the XWiki software factory, reviewed by its operator" };
  return `${await stageRules("publish")}\n${asData(facts)}`;
}

/** Why the texts cannot go out as they are; undefined when they can. The rest is for the operator to judge. */
export function problemWithTexts({ commit, body }, { first, model, url, pictures = [] }) {
  if (commit.split("\n")[0].trim() !== first) return `The first line of the commit message must be "${first}".`;
  const trailer = `Co-Authored-By: ${model} <noreply@anthropic.com>`;
  if (!commit.trimEnd().split("\n").slice(1).includes(trailer)) {
    return `The commit message must end with the AI attribution "${trailer}".`;
  }
  if (!url && !body.trim()) return "The text of the pull request is missing.";
  if (!url && !/Generated with \[?Claude Code/.test(body)) {
    return "The text of the pull request must have the AI attribution that the `xwiki-pull-request` skill asks for.";
  }
  const unseen = !url && pictures.find((picture) => !body.includes(`](${inBody(picture)})`));
  if (unseen) return `The text of the pull request must show the screenshot \`${inBody(unseen)}\`.`;
  // Its first line is never read as a mention, and a block of code neither.
  return wouldNotify([commit.split("\n").slice(1).join("\n"), body].join("\n").replace(/^```[^]*?^```/gm, ""));
}

/** Why `text` cannot go to GitHub as it is; undefined when it can. */
export const wouldNotify = (text) => quiet(text) === text ? undefined
  : "GitHub would notify someone or link an unrelated pull request: put each `@name` and `#123` in backticks.";

/**
 * Has `commit` in the clone of `checkout`: the clone may have been made again since the commit was pushed, and git
 * drops one that no branch there names. `from` is where it was pushed.
 */
async function bring({ checkout, commit, from = "origin" }, runner) {
  const known = await runner("git", ["cat-file", "-e", `${commit}^{commit}`], { cwd: checkout });
  if (known.code !== 0) await git(checkout, ["fetch", "--quiet", from, commit], { timeout: 600_000 }, runner);
}

/**
 * Makes the commit of the fix without touching the files of `checkout`. The fix applies to the commit checked out
 * there, which is also the parent, unless `parent` is an earlier commit of the same fix, which is in `from`. The author
 * is the operator, as git knows them. Resolves to its id.
 */
export async function makeCommit({ checkout, fix, message, parent = "HEAD", from }, runner = run) {
  const text = async (args, options = {}) => (await git(checkout, args, options, runner)).toString().trim();
  await bring({ checkout, commit: parent, from }, runner);
  const tree = await withIndex(checkout, async (index) => {
    await index.put("HEAD", fix);
    return index.tree();
  }, runner);
  const signed = await text(["config", "--type=bool", "--default=false", "commit.gpgsign"]);
  // The fix moved to a newer main branch since the parent: the commit is then also their merge.
  const { code } = await runner("git", ["merge-base", "--is-ancestor", "HEAD", parent], { cwd: checkout });
  if (code > 1) throw new Error("git could not compare the commit with the main branch");
  const main = code === 1 ? ["-p", await text(["rev-parse", "HEAD"])] : [];
  return text(["commit-tree", ...signed === "true" ? ["-S"] : [], "-p", parent, ...main, "-F", "-", tree],
    { input: message });
}

/**
 * Whether the fix still merges into the main branch as it is now. Its `commit` is in `from` once it was sent. Resolves
 * to the problem, if any, and to the main branch's name.
 */
export async function checkBase({ checkout, commit, from }, runner = run) {
  await bring({ checkout, commit, from }, runner);
  await git(checkout, ["fetch", "--quiet", "origin"], { timeout: 600_000 }, runner);
  const head = (await git(checkout, ["ls-remote", "--symref", "origin", "HEAD"], {}, runner)).toString();
  const base = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head)?.[1];
  if (!base) throw new Error("The main branch of the repository could not be read");
  const { code } = await runner("git", ["merge-tree", "--write-tree", `origin/${base}`, commit],
    { cwd: checkout });
  if (code > 1) throw new Error("git could not try the merge");
  const problem = `The fix no longer merges into ${base}, which changed since the run started.`;
  return { base, problem: code === 1 ? problem : "" };
}

/**
 * Pushes the commit to the new branch `branch`, and opens the pull request. Each half is skipped when it was already
 * done, so that a run stopped in between can go on. `earlier` holds the commits it made before this one, which the
 * branch can have when only its pull request failed. `pictures` are the files that its text shows. Resolves to the pull
 * request's `url`, with the `problem` when some of them could not be uploaded, and why it is `unassigned` if so.
 */
export async function sendPullRequest({ checkout, repository, commit, branch, base, title, bodyFile, earlier = [],
  pictures = [], remote = "origin" },
  runner = run) {
  const heads = (await git(checkout, ["ls-remote", remote, `refs/heads/${branch}`], {}, runner)).toString();
  const there = heads.split(/\s/)[0];
  if (there && there !== commit && !earlier.includes(there)) {
    throw new Error(`The branch ${branch} already exists in ${repository}: delete it if it is from an earlier run`);
  }
  if (there !== commit) {
    // The lease refuses the push if someone created or changed the branch meanwhile.
    await git(checkout, ["push", "--quiet", `--force-with-lease=refs/heads/${branch}:${there}`, remote,
      `${commit}:refs/heads/${branch}`], { timeout: 300_000 }, runner);
  }
  const gh = async (...args) => {
    const { code, stdout, stderr } = await runner("gh", ["pr", ...args, "--repo", repository], {});
    if (stderr.includes("unknown flag: --attach")) {
      throw new Error("Publishing the screenshots needs version 2.99 or later of gh: update it, then try again");
    }
    const text = stdout.toString().trim();
    // It exists even when a picture could not be uploaded.
    const made = args[0] === "create" && PULL_REQUEST.test(text);
    if (code !== 0 && !made) throw new Error(`gh pr ${args[0]} failed: ${stderr.trim()}`);
    return { text, problem: code === 0 ? undefined : oneLine(stderr, 300) };
  };
  // GitHub also lists the branches with this name in the forks.
  const open = JSON.parse((await gh("list", "--head", branch, "--state", "open", "--json", "url,isCrossRepository"))
    .text).find(({ isCrossRepository }) => !isCrossRepository);
  // A run stopped once it had opened it may not have assigned it.
  if (open) return { url: open.url, unassigned: await assign({ repository, url: open.url }, runner) };
  const { text, problem } = await gh("create", "--head", branch, "--base", base, "--title", title,
    "--body-file", bodyFile, ...pictures.flatMap((picture) => ["--attach", picture]));
  const url = PULL_REQUEST.exec(text)?.[0].trim() ?? text.split("\n").at(-1);
  return { url, problem, unassigned: await assign({ repository, url }, runner) };
}

/** Assigns a pull request to the operator. Resolves to why it is not, unless they have no right to do it. */
async function assign({ repository, url }, runner) {
  const api = (args, options = {}) => runner("gh", ["api", ...args], options);
  const me = await api(["user", "--jq", ".login"]);
  const path = `repos/${repository}/issues/${url.split("/").at(-1)}/assignees`;
  const { code, stderr } = me.code !== 0 ? me : await api([path, "--method", "POST", "--input", "-"],
    { input: JSON.stringify({ assignees: [me.stdout.toString().trim()] }) });
  return code === 0 || /HTTP 40[34]/.test(stderr) ? undefined : `It is not assigned to you: ${oneLine(stderr, 200)}`;
}

const PULL_REQUEST = /^https:\/\/github\.com\/\S+\/pull\/\d+\s*$/m;

/**
 * Shows the texts that would go out, each in its file, until the operator decides. What is sent is what was shown: a
 * text edited since is shown again first. `check(texts)` says what is wrong with them. Resolves to `{ choice, texts }`,
 * where the choice is "go", "back" or "later". `go` names the first one, and `view` the step it is shown in. With
 * `drop`, the name of one more, the choice can also be "drop".
 * `files(texts)` names the files of the discussion that go out with them.
 */
export async function askTexts(
  { term, record, title, what, fields, back, drop, go = "publish", view = "publish", check = () => undefined,
    files = () => undefined }) {
  const read = async () => Object.fromEntries(await Promise.all(fields.map(async ({ id, file }) =>
    [id, await readFile(record.path(file), "utf8")])));
  const same = (one, other) => fields.every(({ id }) => one[id] === other[id]);
  for (;;) {
    const texts = await read();
    let shown = texts;
    // The texts can be edited where they are shown: what the page sends back is what the operator saw.
    const apply = async (values) => {
      const edited = {};
      for (const { id, file } of fields) {
        const text = typeof values[id] === "string" ? values[id].replace(/\r\n?/g, "\n") : shown[id];
        if (text !== shown[id]) await writeFile(record.path(file), text);
        edited[id] = text;
      }
      shown = edited;
    };
    const choice = await term.ask(`${record.data.key}: ${title}`, { p: go, b: back, ...drop ? { x: drop } : {},
      q: "decide later" },
      { view, texts: { ...texts, what }, fields: fields.map(({ id, label, rows }) => ({ id, label, rows })),
        files: files(texts),
        apply });
    if (choice === "b") return { choice: "back" };
    if (choice === "x") return { choice: "drop" };
    if (choice === undefined || choice === "q") return { choice: "later" };
    if (!same(await read(), shown)) {
      term.say("The texts were changed outside this page. They are now as below.");
      continue;
    }
    if (`${files(shown)}` !== `${files(texts)}`) {
      term.say("\nThe pictures of the text changed. Look at them before you go on.");
      continue;
    }
    const problem = check(shown);
    if (!problem) return { choice: "go", texts: shown };
    term.say(`\n${problem}`);
  }
}

const COMMIT = { id: "commit", label: "Commit message", file: "commit-message.txt", rows: 7 };
const BODY = { id: "body", label: "Pull request", file: "pull-request.md", rows: 26 };

/** The texts of the commit and of the pull request, as they are now. */
export const readTexts = async (record) => ({ commit: await readFile(record.path(COMMIT.file), "utf8"),
  body: await readFile(record.path(BODY.file), "utf8") });

/** The replies that wait to be sent, as texts to show. An emptied one is not sent. */
const replyFields = (data) => (data.respond?.replies ?? []).map(({ number, comment }) => ({
  id: `reply-${number}`, file: `reply-${number}.md`, rows: 5,
  label: `Reply to ${comment.author}: ${oneLine(comment.body, 100)}` }));

/**
 * Publishes the fix, or its next commit when the pull request is open, and the replies that go with it, once the
 * operator says so, or at once when they `agreed` to the texts already: replies that are more than easy answers are
 * shown to them all the same. Resolves to "sent", "later", "back" to the
 * review, or "conflict" when the fix must first be merged with the main branch. `refuse()` resolves to why the pull
 * request, or its next commit, may not go out any more, if so: days can pass before the operator answers.
 */
export async function askPublish({ term, record, repository, agreed = false, refuse = async () => {} }, outside) {
  const { data } = record;
  const { key, publish } = data;
  const tracker = trackerOf(key);
  const checkout = record.path("checkout");
  const fix = await readFile(record.path("fix.patch"));
  const previous = publish.commits?.at(-1);
  const replies = replyFields(data);
  // A pull request that the factory took over has commits before the first one of the run.
  const isFirst = !publish.sent;
  const pictures = isFirst && !hasNoIssue(data) ? picturesOf(shown(data)?.views ?? []) : [];
  const what = previous
    ? `It adds a commit to ${publish.url}${replies.length > 0 ? ", and sends the replies" : ""}, under your name.${
      pictures.length > 0 ? " The screenshots go to the issue." : ""}`
    : `It creates the branch ${key} in ${repository}, and opens the pull request, under your name.${
      pictures.length > 0 ? " The screenshots go there and to the issue." : ""}${tracker.linksPullRequests ? ""
      : ` Its address is added to the issue, as a comment, since ${tracker.name} does not show it by itself.`}`;
  const start = hasNoIssue(data) ? "[Misc] " : `${key}: `;
  const { asked } = data;
  const review = asked ? ` ${asked.login} is ${previous ? "then asked again" : "asked"} for a review, and gets a `
    + `notification.${asked.merge ? ` Once they approved it and its checks pass, the factory merges it${
      hasNoIssue(data) ? "" : " and closes the issue"}.` : ""}` : "";
  const agreedTexts = async () => ({ ...await readTexts(record), ...Object.fromEntries(await Promise.all(
    replies.map(async ({ id, file }) => [id, await readFile(record.path(file), "utf8")]))) });
  // They were read when the commit was made with them, and could not be sent.
  const unread = replies.length > 0 && !data.respond.easy && publish.of !== publish.fix;
  const { choice, texts } = agreed && !unread ? { choice: "go", texts: await agreedTexts() } : await askTexts({
    term, record, title: replies.length > 0 ? "publish the correction, with these replies?"
      : "publish the fix?", what: `${what}${review}`, back: "back to the review",
    fields: [COMMIT, ...previous ? replies : [BODY]],
    check: ({ commit }) => commit.startsWith(start) ? undefined
      : `The commit message must start with "${start}".` });
  if (choice !== "go") return choice;
  if (asked?.merge) data.review.approved.merge = true;
  const refusal = await refuse();
  if (refusal) {
    term.say(`\nIt cannot be published now. ${refusal}`);
    return "later";
  }
  term.step("Publish: sending the commit…");
  await keepCommit({ record, checkout, fix, message: texts.commit }, outside);
  const { base, problem } = await outside.checkBase({ checkout, commit: publish.commit });
  if (problem && !previous) return "conflict";
  // A pull request that is open gets it all the same, with its replies: the conflict is solved next.
  if (problem) term.say(`\n${problem} The commit goes out, and the factory solves the conflict next.`);
  if (previous) await outside.pushCommit({ checkout, branch: publish.branch ?? key, commit: publish.commit, previous,
    // Those that the pull request never had, as far as the run knows.
    earlier: notSent(publish) });
  else {
    const { url, problem: failed, unassigned } = await outside.sendPullRequest({
      checkout, repository, commit: publish.commit, branch: key, base, earlier: publish.earlier,
      title: texts.commit.split("\n")[0], bodyFile: record.path(BODY.file),
      // The operator may have taken one out of the text.
      pictures: pictures.filter((picture) => texts.body.includes(`](${inBody(picture)})`))
        .map((picture) => record.path(inBody(picture))) });
    publish.url = url;
    if (unassigned) term.say(`\n${unassigned}`);
    if (failed) {
      publish.notUploaded = `The pull request does not show every screenshot (${failed}). Add them yourself, from ${
        record.path("shots")}`;
      term.say(`\n${publish.notUploaded}`);
    }
  }
  await keepSent(record);
  // Kept with the address of the pull request: a run stopped here does the rest when it starts again.
  if (isFirst) publish.left = { pictures: [...pictures], link: !previous && !tracker.linksPullRequests };
  await record.save();
  await finishPublishing({ term, record }, outside);
  await sendReplies({ term, record, repository, texts }, outside);
  return "sent";
}

/** Makes the commit of the fix, kept before it is sent, so that a run stopped in between finds the same one. */
export async function keepCommit({ record, checkout, fix, message, from }, outside) {
  const { publish } = record.data;
  if (publish.message === message && publish.of === publish.fix) return;
  if (publish.commit) publish.earlier = [...publish.earlier ?? [], publish.commit];
  publish.commit = await outside.makeCommit({ checkout, fix, message, parent: publish.commits?.at(-1), from });
  publish.message = message;
  publish.of = publish.fix;
  await record.save();
}

/** The commits that the pull request never had, as far as the run knows. */
export const notSent = ({ earlier = [], commits }) => earlier.filter((one) => !commits.includes(one));

/** Keeps what the pull request has now. The caller saves the record. */
export async function keepSent(record) {
  const { data: { publish, stages: { fix: { result }, sum, reproduce } } } = record;
  publish.commits = [...publish.commits ?? [], publish.commit];
  publish.sent = publish.fix;
  // A correction that is given up leaves another one in fix.patch.
  await writeFile(record.path("sent.patch"), await readFile(record.path("fix.patch")));
  // What follows the merge is about this one, whatever becomes of its corrections.
  publish.about = structuredClone({ fix: result, sum, reproduce: reproduce?.result });
}

/** Does what is left to do on the issue once the pull request is open. */
export async function finishPublishing({ term, record }, outside) {
  const { publish } = record.data;
  if (!publish.left) return;
  if (publish.left.pictures.length > 0) await attachPictures({ term, record }, outside);
  if (publish.left.link) await linkPullRequest({ term, record }, outside);
  delete publish.left;
  await record.save();
}

/** Adds the address of the pull request to the issue. The fix is out already: a failure is only told. */
async function linkPullRequest({ term, record }, outside) {
  const { key, publish } = record.data;
  const text = `Pull request: ${publish.url}`;
  try {
    if (!outside.canCorrect(key)) throw new Error(`${trackerOf(key).token} is not set`);
    await outside.correctIssue(key, [{ field: "comment", to: [`${text}\n\n${CREDIT}`], text }]);
  } catch (error) {
    term.say(`\nThe address of the pull request is not on ${key} (${oneLine(error.message)}). Add it yourself.`);
  }
}

/** Puts the pictures on the issue. The fix is out already: a failure is only told. */
async function attachPictures({ term, record }, outside) {
  const { key, publish } = record.data;
  const { pictures } = publish.left;
  term.step("Publish: adding the screenshots to the issue…");
  try {
    if (!outside.canCorrect(key)) throw new Error(`${trackerOf(key).token} is not set`);
    while (pictures.length > 0) {
      const [picture] = pictures;
      await outside.attachToIssue(key, `${key}-${picture}`, await readFile(record.path(inBody(picture))));
      pictures.shift();
      publish.pictures = { attached: (publish.pictures?.attached ?? 0) + 1 };
      await record.save();
    }
  } catch (error) {
    publish.pictures = { problem: `The screenshots are not all on the issue (${oneLine(error.message)}). `
      + `Add them yourself, from ${record.path("shots")}` };
    term.say(`\n${publish.pictures.problem}`);
  }
  await record.save();
}

/** The replies as they are written now, by the number of what they answer. */
export const readReplies = async (record) => Object.fromEntries(await Promise.all(
  (record.data.respond?.replies ?? []).map(async ({ number }) =>
    [number, (await readFile(record.path(`reply-${number}.md`), "utf8")).trim()])));

/**
 * Sends the replies when no commit goes with them, at once when the operator does not have to agree to them. Resolves
 * to "sent", or to "later".
 */
export async function askReplies({ term, record, repository, agreed = false }, outside) {
  if (agreed) {
    const texts = Object.fromEntries(Object.entries(await readReplies(record))
      .map(([number, text]) => [`reply-${number}`, text]));
    await sendReplies({ term, record, repository, texts }, outside);
    return "sent";
  }
  const { choice, texts } = await askTexts({ term, record, title: "send the replies?",
    what: `It answers on ${record.data.publish.url}, under your name.`, back: "send none",
    fields: replyFields(record.data) });
  if (choice === "later") return "later";
  await sendReplies({ term, record, repository, texts: texts ?? {} }, outside);
  return "sent";
}

/**
 * Answers `comment` with `text`. Resolves to the id of the reply, or to undefined when GitHub refused it for good:
 * trying again would stop the run each time.
 */
export async function answerComment({ term, key, repository, number, comment, text, known }, outside) {
  try {
    return await outside.sendReply({ repository, number, comment, text, known });
  } catch (error) {
    if (!isRefused(error)) throw error;
    term.say(`GitHub refused the answer to ${comment.author}, as the comment may be deleted: ${
      oneLine(error.message)}\nIt was: ${text}`);
    await term.tell(`${key}: the answer to ${comment.author} could not be sent`);
    return undefined;
  }
}

/** Sends what is left of the replies, and forgets each one as soon as it is out. */
async function sendReplies({ term, record, repository, texts }, outside) {
  const { respond, publish } = record.data;
  if (!respond?.replies?.length) return;
  const number = numberOf(publish.url);
  if (Object.values(texts).length > 0) term.step("Publish: sending the replies…");
  while (respond.replies.length > 0) {
    const [reply] = respond.replies;
    const text = texts[`reply-${reply.number}`]?.trim();
    // Its own words must not come back as a new comment.
    if (text) {
      const id = await answerComment({ term, key: record.data.key, repository, number, comment: reply.comment, text,
        known: respond.handled }, outside);
      if (id) respond.handled.push(id);
    }
    respond.replies.shift();
    await record.save();
  }
}

/** Writes the replies, once: the operator may have edited them. */
export async function writeReplies(record) {
  for (const reply of record.data.respond?.replies ?? []) {
    if (reply.written) continue;
    await writeFile(record.path(`reply-${reply.number}.md`), `${reply.draft}\n`);
    reply.written = true;
  }
  await record.save();
}

/** Whether the operator changed the texts since a session wrote them, as `{ commit, body }`. */
export async function isEdited(record, written) {
  const texts = await readTexts(record).catch(() => undefined);
  return Boolean(texts && written) && ["commit", "body"].some((id) => texts[id].trim() !== written[id].trim());
}

/** Puts `first` in the place of the first line `old` of the commit message, unless the operator wrote another one. */
export async function changeHeadline(record, old, first) {
  const change = (text) => text.split("\n")[0].trim() === old ? text.replace(/^.*/, () => first) : text;
  const written = record.data.stages.publish?.result?.answer;
  if (written) written.commit = change(written.commit);
  const texts = await readTexts(record).catch(() => undefined);
  if (texts) await writeFile(record.path(COMMIT.file), change(texts.commit));
}

/**
 * Writes the texts of the run for the fix `fixId`, `told` being what the operator reads of it. An empty `body` is that
 * of a pull request already open.
 */
export async function writeTexts(record, { commit, body }, fixId, told) {
  const { data } = record;
  await writeFile(record.path(COMMIT.file), `${commit.trimEnd()}\n`);
  if (body) await writeFile(record.path(BODY.file), `${body.trimEnd()}\n`);
  data.publish = { ...data.publish, fix: fixId, told };
  await record.save();
}
