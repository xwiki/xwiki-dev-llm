// The way out of a private run, once its fix is approved: an advisory on GitHub, and the pull request in its fork.
import { readFile, writeFile } from "node:fs/promises";
import { conflictItem } from "../conflict.mjs";
import {
  ADVISORY_ANSWER, advisoryPrompt, problemWithAdvisory, problemWithNeutral, productLines, productsOf, tellingWord,
} from "../advisory.mjs";
import { headline, startOf } from "../no-issue.mjs";
import { askTexts, keepCommit, keepSent, modelName, notSent, wouldNotify } from "../publish.mjs";
import { hash, sendBack } from "../review.mjs";
import { secretKey } from "../secret.mjs";
import { READ_TOOLS } from "../session.mjs";
import { stageSession } from "../stage.mjs";
import { toldOf } from "../sum.mjs";
import { oneLine } from "../text.mjs";
import { CREDIT } from "../writing.mjs";
import { authorLog, finishStage, inSandbox } from "./common.mjs";
import { sendToMain } from "./pull.mjs";

const COMMIT = { id: "commit", label: "Commit message, public after the merge", file: "commit-message.txt", rows: 7 };
const MERGE = { ...COMMIT, label: "Commit message, which everyone can read", file: "merge-message.txt" };
const ADVISORY = [
  { id: "title", label: "Title of the advisory", file: "advisory-title.txt", rows: 2 },
  { id: "description", label: "Text of the advisory, public once it is published", file: "advisory.md", rows: 26 },
  { id: "score", label: "Its score and its weakness", file: "advisory-score.txt", rows: 2 },
  { id: "products", label: "What is affected: the module, the versions, the first one with the fix",
    file: "advisory-products.txt", rows: 5 },
];

const remoteOf = ({ fork }) => fork && `https://github.com/${fork}.git`;

/** How the commit of the run starts. The title of a confidential issue is for nobody else. */
const opens = (data) => data.secret.restricted ? { start: startOf(data), hidden: data.title }
  : { start: headline(data) };

const advisoryOf = ({ title, description, score, products }) => {
  const [cvss = "", cwe = ""] = score.trim().split(/\s+/);
  return { title, description, cvss, cwe, products: productsOf(products) };
};

const problemWithCommit = (commit, data) => problemWithNeutral(commit, opens(data))
  ?? wouldNotify(commit.split("\n").slice(1).join("\n"));

/** Why the message that a session wrote would tell of the vulnerability; undefined when it does not. */
export function whyTelling(commit, { title, secret: { restricted } }) {
  const word = tellingWord(commit, !restricted);
  if (word) return `The commit message says "${word}", and becomes public with the merge.`;
  return restricted && commit.toLowerCase().includes(oneLine(title).toLowerCase())
    ? "The commit message has the title of the confidential issue, and becomes public with the merge." : undefined;
}

/** The session that writes the message of the commit, and the advisory when there is none yet. */
async function write({ term, record, config }, outside) {
  const { data } = record;
  const { key, title, publish } = data;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const model = modelName(await authorLog(record));
  const { answer, checked } = data.stages.fix.result;
  const { effect, change, affects } = toldOf(data);
  const own = secretKey(data);
  const prompt = await advisoryPrompt({ issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")),
    isPublic: !data.secret.restricted, commitStartsWith: opens(data).start,
    confidentialIssue: own && own !== key ? await outside.readIssue(own) : own, advisory: publish?.advisory?.url,
    pullRequest: publish?.url, commitDoes: [change], branches: await outside.readBranches({ checkout: folder }),
    fix: { ...answer, effect, change, oldestAffectedRelease: affects }, checks: checked.checks, writtenBy: model,
    policy: publish?.advisory ? undefined : await outside.readPolicy() });
  term.step(`${key}  ${oneLine(title)}\nPublish: preparing the sandbox…`);
  const name = `factory-${key.toLowerCase()}-publish`;
  return inSandbox(name, { record, config, folder, url, small: true }, async () => {
    await outside.sendPatch(name, patch);
    const { stages } = config;
    const result = await stageSession({ term, record, id: "publish", label: "Publish", name, prompt,
      config: { ...config, stages: { ...stages, publish: stages.advisory } }, schema: ADVISORY_ANSWER,
      tools: READ_TOOLS, check: (texts) => {
        const trailer = `Co-Authored-By: ${model} <noreply@anthropic.com>`;
        const problem = problemWithCommit(texts.commit, data) ?? whyTelling(texts.commit, data)
          ?? (texts.commit.includes(trailer) ? undefined : `The commit message must end with "${trailer}".`)
          ?? (publish?.advisory ? undefined : problemWithAdvisory(texts));
        return problem && { problem };
      } }, outside);
    return result.stopped ? result : { ...result, of: hash(patch) };
  }, outside);
}

/** Has the texts in their files, for the approved fix. Those that the operator edited are kept. */
async function writeTexts({ term, record, config }, fixId, outside) {
  const { data } = record;
  if (data.publish?.fix === fixId) return true;
  if (data.stages.publish?.result?.of !== fixId) delete data.stages.publish?.result;
  if (!await finishStage({ term, record, config, id: "publish", label: "Publish", run: write }, outside)) return false;
  const { commit, title, description, cvss, cwe, products } = data.stages.publish.result.answer;
  const texts = { commit, ...data.publish?.advisory ? {}
    : { title, description, score: `${cvss}\n${cwe}`, products: productLines(products) } };
  await Promise.all([COMMIT, ...ADVISORY].filter(({ id }) => id in texts)
    .map(({ id, file }) => writeFile(record.path(file), `${texts[id].trimEnd()}\n`)));
  data.publish = { ...data.publish, fix: fixId };
  await record.save();
  return true;
}

/** The text of the pull request: only those who can read the advisory see it. */
function bodyOf({ stages, publish }, own, message) {
  const [, ...lines] = message.replace(/^Co-Authored-By:.*$/gm, "").trim().split("\n");
  return [`Advisory: ${publish.advisory.url}`, own && `Issue: ${own}`, lines.join("\n").trim(),
    "GitHub runs no check in a private fork. The factory ran these before you reviewed the fix:",
    stages.fix.result.checked.checks.map((check) => `* ${check}`).join("\n"),
    "It must not be merged from GitHub, whose message would tell of the vulnerability: the factory does it.",
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)", CREDIT].filter(Boolean).join("\n\n");
}

/** Puts the address of the advisory on its confidential issue. The fix is out already: a failure is only told. */
async function linkIt({ term, record }, outside) {
  const { data } = record;
  const { advisory } = data.publish;
  const own = secretKey(data);
  if (!own || advisory.linked) return;
  try {
    await outside.linkAdvisory(own, advisory.url);
    advisory.linked = own;
    await record.save();
  } catch (error) {
    term.say(`\nThe address of the advisory is not on ${own} (${oneLine(error.message)}). Add it there as a web link `
      + 'named "Security Advisory".');
  }
}

/**
 * Sends the approved fix to the private fork of a security advisory, both created if there are none, once the operator
 * agrees to the texts. Resolves to "sent", "later", "back" to the review, or "conflict" with the main branch.
 */
export async function publishPrivately({ term, record, config }, outside) {
  const { data } = record;
  const { key, repository } = data;
  const fix = await readFile(record.path("fix.patch"));
  if (hash(fix) !== data.review.approved.fix) throw new Error("fix.patch is not what you approved: review it again");
  const own = secretKey(data);
  if (!data.publish?.advisory) {
    term.step("Publish: looking for a security advisory about it…");
    const advisory = await outside.findAdvisory({ repository, keys: [key, own].filter(Boolean) });
    if (advisory) data.publish = { ...data.publish, advisory };
    // Known before a session writes the advisory.
    else if (data.publish?.fix !== hash(fix) && !await outside.isAdmin(repository)) {
      const choice = await term.ask(`${key}: can you create a security advisory in ${repository}?`,
        { y: "yes, go on", b: "back to the review", q: "decide later" },
        { view: "publish", why: `GitHub lets only its administrators and security managers do it, and you do not `
          + `administer it. Otherwise, ask one of them to create a draft advisory that names ${own ?? key}: the `
          + "factory then uses it.",
        what: { y: "You are one of its security managers. Claude writes the advisory, which you read before it is "
          + "created." } });
      if (choice !== "y") return choice === "b" ? "back" : "later";
    }
  }
  if (!await writeTexts({ term, record, config }, hash(fix), outside)) return "later";
  const { publish } = data;
  const checkout = record.path("checkout");
  for (;;) {
    const { advisory } = publish;
    const toCheck = data.stages.publish.result.answer.problem;
    const what = [publish.url ? `It adds a commit to ${publish.url}, under your name.`
      : advisory ? `It opens the pull request in the private fork of ${advisory.url}, under your name.`
        : `It creates a draft security advisory in ${repository}, with a private fork, and opens the pull request `
          + "there, under your name.",
    "Only the administrators of the repository and the security team can read it.",
    !publish.url && own && `${own} gets the address of the advisory.`,
    toCheck && `To check: ${toCheck}`].filter(Boolean).join(" ");
    const { choice, texts } = await askTexts({ term, record, title: publish.url ? "send the correction privately?"
      : "send the fix to a private fork?", what, go: publish.url ? "send it" : "send it to a private fork",
    back: "back to the review", fields: [COMMIT, ...advisory ? [] : ADVISORY],
    check: (given) => problemWithCommit(given.commit, data)
      ?? (advisory ? undefined : problemWithAdvisory(advisoryOf(given))) });
    if (choice !== "go") return choice;
    term.step("Publish: making the commit…");
    const previous = publish.commits?.at(-1);
    await keepCommit({ record, checkout, fix, message: texts.commit, from: remoteOf(advisory ?? {}) }, outside);
    const { base, problem } = await outside.checkBase({ checkout, commit: publish.commit });
    if (problem && !previous) return "conflict";
    if (!advisory) {
      term.step("Publish: creating the security advisory…");
      try {
        publish.advisory = await outside.createAdvisory({ repository, ...advisoryOf(texts) });
      } catch (error) {
        // Its texts can be why.
        term.say(`\nThe advisory was not created. ${oneLine(error.message)}`);
        continue;
      }
      await record.save();
      const { untold, url } = publish.advisory;
      if (untold) term.say(`\nThe security team cannot read the advisory yet (${untold}). Add it there: ${url}`);
    }
    term.step("Publish: waiting for its private fork, which can take a few minutes…");
    publish.advisory.fork = await outside.openFork({ repository, id: publish.advisory.id, base });
    await record.save();
    const { fork } = publish.advisory;
    const remote = remoteOf(publish.advisory);
    term.step("Publish: sending the commit to the private fork…");
    if (previous) {
      await outside.pushCommit({ checkout, branch: key, commit: publish.commit, previous, earlier: notSent(publish),
        remote });
    } else {
      const bodyFile = record.path("pull-request.md");
      await writeFile(bodyFile, `${bodyOf(data, own, texts.commit)}\n`);
      const { url } = await outside.sendPullRequest({ checkout, repository: fork, remote, commit: publish.commit,
        branch: key, base, earlier: publish.earlier, title: texts.commit.split("\n")[0], bodyFile });
      // What the fix is merged with: the message of a correction only says what it corrects.
      Object.assign(publish, { url, message: texts.commit, first: texts.commit });
    }
    await keepSent(record);
    await record.save();
    await linkIt({ term, record }, outside);
    return "sent";
  }
}

/** What is left to a person once a private fix is merged: GitHub and XWiki have no address for the factory to do it. */
export const leftOf = ({ key, secret, publish: { advisory: { url }, ...publish } }, own) => [
  `Delete the private fork, with "Delete temporary private fork" on ${url}. Its pull request ${publish.url} goes too.`,
  `Complete the advisory once the fix is released, then import it in the Security Advisory Application: ${url}`,
  "Publish the advisory, and open the issue to everyone, only at the date that the security policy gives.",
  own && !secret.restricted && own !== key
    && `Set the fix version of ${own} and close it. It stays confidential until then.`,
].filter(Boolean);

/**
 * Merges the private fix on the public main branch, once the operator read what its commit says. Resolves to "merged",
 * "later", "back", or "conflict".
 */
async function merge({ term, record }, outside) {
  const { data } = record;
  const { publish } = data;
  const checkout = record.path("checkout");
  const commit = publish.commits.at(-1);
  const remote = remoteOf(publish.advisory);
  const { base } = await outside.checkBase({ checkout, commit, from: remote });
  // A message that they edited before is kept.
  await writeFile(record.path(MERGE.file), publish.first, { flag: "wx" }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  for (;;) {
    const { choice, texts } = await askTexts({ term, record, title: `merge the fix into ${base}?`, view: "respond",
      what: `The factory puts it on ${base} of ${data.repository} as one commit, under your name. Everyone can then `
        + `read its code and this message${publish.commits.length > 1 ? ", which is that of the first commit" : ""}. `
        + `No CI has built it: the factory follows the next build of ${base}.`,
      go: `merge it into ${base}`, back: "back", fields: [MERGE], check: ({ commit: given }) =>
        problemWithCommit(given, data) });
    if (choice !== "go") return choice;
    term.step(`Merging the fix into ${base}…`);
    try {
      const landed = await outside.land({ checkout, branch: base, commit, message: texts.commit,
        from: { remote, branch: data.key } });
      if (landed.conflict) return "conflict";
      publish.message = texts.commit;
      publish.ended = "merged";
      data.after = { merge: landed, branches: [], failures: [] };
      await record.save();
      return "merged";
    } catch (error) {
      term.say(`\nIt was not merged. ${oneLine(error.message)}`);
    }
  }
}

/**
 * Waits for the operator once the fix is in the private fork. Resolves to the exit code, or to undefined when it is
 * merged, or goes back to be corrected.
 */
export async function waitPrivately({ term, record }, outside) {
  const { data } = record;
  await linkIt({ term, record }, outside);
  for (;;) {
    let more;
    const choice = await term.ask(`${data.key}: its pull request is in the private fork`,
      { m: "merge it", c: "ask Claude for a correction", q: "decide later" },
      { view: "respond", why: "The security team can read it there too. Do not merge it from GitHub, whose message "
        + "would tell of the vulnerability.",
      main: "m", proposal: "Merge the private fix?",
      what: { m: "You read the message of its public commit first. The factory then follows the build, closes the "
        + "issue and prepares the backports.",
      c: "Claude corrects the fix, then you review it again before it is sent there." },
      write: { choice: "c", take: (text) => {
        more = text;
      } } });
    if (choice === "m") {
      const done = await merge({ term, record }, outside);
      if (done === "back") continue;
      if (done === "conflict") {
        await term.tell(`${data.key}: the main branch changed, and the fix conflicts with it. The factory solves it, `
          + "then shows it to you again");
        await sendToMain({ term, record, items: [{ number: 1, ...conflictItem({ base: "the main branch" }) }] },
          outside);
      }
      return done === "later" ? 3 : undefined;
    }
    if (choice !== "c") return 3;
    more ??= await term.line("\nWhat should be corrected? You review it before it goes out. ", { cancel: true });
    if (!more) return 3;
    data.review.asked = [...data.review.asked ?? [], { comments: "", edits: "", more }];
    await sendBack(record, await readFile(record.path("fix.patch")), { more }, { asNew: true });
    data.review.operatorPatch = data.review.sentPatch;
    await record.save();
    return undefined;
  }
}
