// `factory run <KEY>`: today, Triage, the operator's decision on it, Reproduce, the fix with its checks, its review by
// another session, then by the operator, the pull request, and what comes up there.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { addAccess, allowAccess, takeRefusals } from "./access.mjs";
import { ANSWERS, answerOf, askReview, chooseReviewer, day, whoKnows, whyNotAsk } from "./ask-reviewer.mjs";
import { commitOf } from "./care.mjs";
import { addFact } from "./knowledge.mjs";
import {
  MISTAKE, asFix, caughtBy, makeMistake, onlyTests, onlyTestsPrompt, problemWithMistake, problemWithWork, splitMistake,
} from "./only-tests.mjs";
import {
  BUILD_WAIT_MS, checkBranch, closePrompt, describeBranch, expectedTests, lessonsOf, lessonsPage, readLanding,
} from "./after-merge.mjs";
import { conflictItem, conflictText, mergeIntoMain, moveOnto, moveToMain, stillMarked } from "./conflict.mjs";
import {
  FOLLOW_ANSWER, askFollow, followPrompt, headOf, isOpen as isUnderWay, nameOf, openBranch, pickCommits,
  problemWithFollow, revertTexts, titleOf,
} from "./follow-up.mjs";
import { browsersIn, knownImages } from "./images.mjs";
import { easiestIssues } from "./intake.mjs";
import { causeOf } from "./ci-cause.mjs";
import { alreadyReported } from "./known-issues.mjs";
import {
  READ_REMARKS, judgeRemarks, keepRemarks, lookForRemarks, readRemarks, releasedIn,
} from "./afterwards.mjs";
import { partsOf, postReview, postText, readEntry } from "./entry.mjs";
import { openBase, ownChange } from "./finish.mjs";
import {
  READ_ANSWERS, askAboutChange, followHold, forumChoices, forumSays, goOnAsPlanned, isHeld, isWaiting, judgeAnswers,
  lookAtForum, lookAtHold, objections, readByClaude, readChange, waitForAnswers, waitLonger, watchForum,
} from "./forum-wait.mjs";
import { canPost, offerProposal, postProposal, readTopic } from "./forum.mjs";
import { FIX_SESSION, createProposed, discussPrompt, problemWithProposed } from "./discuss.mjs";
import { expectedOf, problemWithExpected } from "./expected.mjs";
import { NEEDS_NEW_CODE, NOTHING_TO_REPRODUCE, isFeature } from "./feature.mjs";
import { correctPrompt, fixDetails, fixPrompt } from "./fix.mjs";
import { checkIsolation } from "./isolation.mjs";
import {
  PLAN_ANSWER, hasPlan, isHigh, isRisky, mustPlan, notTaken, planDetails, planPrompt, planScreen, reopenPlan, riskOf,
} from "./plan.mjs";
import { isMerged, isOpen, proveCorrection } from "./correct.mjs";
import { replay, writeRules } from "./replay.mjs";
import { sendRuns } from "./learn.mjs";
import { findRepository, findTarget, foundRepositories, listRepositories } from "./projects.mjs";
import { agreedTo, isEasy, whyAsk } from "./easy-answers.mjs";
import {
  TAKEN_ANSWER, adopt, asAuthor, caughtIn, joinPull, problemWithTaken, provenBy, readTaken, startFromPull, takeOver,
  waitsForOthers,
} from "./taken.mjs";
import { codeSize, mayMerge, maySend, startsAlone, whyLook } from "./one-decision.mjs";
import {
  closeFirst, closeOthers, editPost, keepPrepared, problemWithCloseToo, problemWithPrepared, readPlace, sendPost,
  sendPrepared, takeOthers,
} from "./prepared.mjs";
import { isFunctional, isPom, isTest } from "./paths.mjs";
import { hidePullRequest, pullRequestsOf } from "./policy.mjs";
import { takeTurn, turnOf, withClones } from "./queue.mjs";
import { archiveRecord, checkKey, factoryRoot, finished, openRecord, tooMany, withLock } from "./record.mjs";
import {
  REPRODUCE_ANSWER, browserRules, checkRed, problemWithFiles, reproduceDetails, reproducePrompt,
} from "./reproduce.mjs";
import {
  PUBLISH_ANSWER, askPublish, askReplies, checkBase, finishPublishing, isEdited, readReplies, makeCommit, modelName,
  problemWithTexts, publishPrompt, readBranches, readTexts, sendPullRequest, writeReplies, writeTexts,
} from "./publish.mjs";
import {
  explainCheck, jenkinsBuild, mergePullRequest, numberOf, pushCommit, readPullRequest, sendReply,
} from "./pull-request.mjs";
import {
  RESPOND_ANSWER, askItems, askStrangers, askToRead, findNews, keepAnswers, keepHandled, needsNothing, overall,
  problemWithAnswer, respondPrompt, silenceable, solvedItem, toItems,
} from "./respond.mjs";
import {
  CREATE_ISSUE, askedBefore, hash, openCopy, openEditor, proofChanged, readEdits, reviewFix, sendBack, showDiff,
} from "./review.mjs";
import { giveDownloads } from "./offline.mjs";
import { changesOnlyWords, comparePatches, limitPatch } from "./patches.mjs";
import {
  REVIEW_ANSWER, addFindings, coverage, describeFinding, openFindings, problemWithReview, reviewerDetails,
  reviewerPrompt,
} from "./reviewer.mjs";
import { CHECKOUT,
  createSandbox, readChanges, removeSandbox, removeSandboxes, sendCommits, sendImages, sendPatch, takePatch,
} from "./sandbox.mjs";
import {
  checkOnlyTests, loadBrowser, poms, proveCaught, proveNewTests, proveRed, runUses, verifyChange,
} from "./proof.mjs";
import { brokenUses, checksOfUses, idOf, passedUses, problemWithUses, settleOwn, testsOfUses } from "./uses.mjs";
import { showResult, spent, writePage } from "./screens.mjs";
import { refreshSnapshots, unpublished, unpublishedText } from "./snapshots.mjs";
import {
  NOTHING_TO_SHOW, SHOW_ANSWER, describeSites, allPicturesOf, keepBuilt, keepPictures, mayShow, mayTry, picturesOf,
  openSites, problemWithViews, sendPictures, showPrompt, shown, startSites, takePictures,
} from "./show.mjs";
import {
  TRY_ANSWER, describeCheck, describeWrong, hideCode, picturesTried, problemWithTry, tryPrompt,
} from "./try.mjs";
import { run, sbx } from "./sbx.mjs";
import { READ_TOOLS, WRITE_TOOLS, restoreSession, runSession, saveSession, sendPlugin } from "./session.mjs";
import { DISK_GB, freeGigabytes } from "./setup.mjs";
import { SUM_ANSWER, adviceOf, checkThem, problemWithSum, sumFacts, sumPrompt, toldOf } from "./sum.mjs";
import { reviewAccess, stageSession } from "./stage.mjs";
import { loadTrackers, trackerOf, trackers } from "./trackers.mjs";
import {
  chooseJava, ensureTemplate, giveXWiki, hasTemplate, sayHowToBuild, templateName,
} from "./template.mjs";
import { ownLogin } from "./own-login.mjs";
import { oneLine } from "./terminal.mjs";
import { goOnDoing, toldToDo } from "./told.mjs";
import {
  RESOLUTIONS, CLOSE_ANSWER, ON_TRIAGE, askFields, changesToResolve,
  fieldsToClose, fieldsToCorrect, problemWithClosing, problemWithResolving,
} from "./issue-fields.mjs";
import { earlierFiles, folderOf, keepFiles, sendFiles, takeFiles } from "./made.mjs";
import {
  PREPARE_PROPOSAL, TRIAGE_ANSWER, openPullRequests, proposalAdvice, refusalFromAnswer, refusalFromFacts,
  triageDetails, triagePrompt, triageTalkPrompt,
} from "./triage.mjs";
import {
  addedTests, browserTestsBeside, checkNewTests, checkUses, forbidden, functionalContent, newBrowserTests, olderClasses,
  problemWithFix,
  problemWithNames, problemWithNewBrowserTests, problemWithUnnamed, buildDependents, redWithout, raisedRisk,
  releasedContent, runsByItself,
  checkWithout, isFileOf, renderingTests, scriptsWithout, testFiles, toLookAt, verify, weakened,
} from "./verify.mjs";
import {
  dependentsOf, hasBrowserTests, inBrowser, isLarge, modulesOf, packagesFor, readModules, runningWith,
  scriptModules, testModulesOf, withBrowserTests,
} from "./modules.mjs";
import { giveNode } from "./node.mjs";
import { dailyClose } from "./waiting.mjs";
import { CREDIT } from "./writing.mjs";

const CONFIG = new URL("../config.json", import.meta.url);
/** How often the pull request is read while its checks run. */
const WATCH_MS = 60_000;
/** How often it is read once they ended: each read takes some of the requests GitHub allows the operator in an hour. */
const QUIET_MS = 300_000;
/** How long to leave GitHub alone when it refuses more requests. */
const LIMITED_MS = 600_000;
// How long GitHub can take to show a commit. After that, someone took it back.
const LATE_MS = 1_800_000;
/** How often a red build is read before Claude looks at it without its log: half an hour, for a server that is off. */
const MAX_UNREAD = 30;

export const readConfig = async () => JSON.parse(await readFile(CONFIG, "utf8"));

/** Keeps an "always allow" answer. The file is read again first, in case it was edited during the run. */
async function allowAlways(entry) {
  const config = await readConfig();
  config.allowedAccess = addAccess(config.allowedAccess, entry);
  await writeFile(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
}

async function git(...args) {
  const { code, stdout, stderr } = await run("git", args, { timeout: 600_000 });
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr.trim()}`);
  return stdout.toString().trim();
}

/** How git reads a private repository: with the account of `gh`, as the rest of the factory. */
const AS_GH = ["-c", "credential.https://github.com.helper=",
  "-c", "credential.https://github.com.helper=!gh auth git-credential"];

/** Puts the tip of `repository`'s main branch in `target`, unless the run already has it, and resolves to its URL. */
export async function checkout(repository, target) {
  const [owner, name] = repository.split("/");
  // Two owners can have a repository of the same name.
  const clone = join(factoryRoot(), "repositories", /^xwiki(-contrib)?$/.test(owner) && name !== ".github" ? name
    : `${owner}--${name}`);
  const url = `https://github.com/${repository}.git`;
  if (!existsSync(target)) {
    if (!existsSync(clone)) {
      await mkdir(join(factoryRoot(), "repositories"), { recursive: true });
      await git(...AS_GH, "clone", "--quiet", "--no-checkout", url, clone);
    }
    await git(...AS_GH, "-C", clone, "fetch", "--quiet", "--prune", "origin");
    // The folder of a run set aside is no longer where git put it.
    await git("-C", clone, "worktree", "prune");
    await git("-C", clone, "worktree", "add", "--quiet", "--detach", target, "origin/HEAD");
  }
  return url;
}

/** The public repository behind the private fork of a security advisory; any other repository is its own. */
export const publicOf = (repository) => repository.replace(/-ghsa(-[a-z\d]{4}){3}$/, "");

/**
 * Puts the code of a private pull request in `target`, as a session without the web cannot get it. The private fork of
 * a security advisory is read into the clone of its public repository, where no branch nor tag then names it. Resolves
 * to the public URL, and to the commit that the change starts from.
 */
export async function checkoutPrivate({ repository, number, base }, target) {
  const url = await checkout(publicOf(repository), target);
  const read = async (ref) => {
    await git(...AS_GH, "-C", target, "fetch", "--quiet", "--no-tags", `https://github.com/${repository}.git`, ref);
    return git("-C", target, "rev-parse", "FETCH_HEAD");
  };
  const onto = await read(`refs/heads/${base}`);
  const head = await read(`refs/pull/${number}/head`);
  await git("-C", target, "checkout", "--quiet", "--detach", head);
  return { url, from: await git("-C", target, "merge-base", onto, head) };
}

/**
 * Creates the sandbox of a stage, proves that it is isolated, and only then puts anything in it. Resolves to the
 * commit it has. `plugin` is false for one that runs checks and no session. Without `web`, it reaches no site but those
 * that the builds download from, and Claude.
 * `hide` has the addresses of the pull requests that a session must not read, as anyone can comment there: who opens
 * the web to one says which, or that there is none. A `small` one leaves room for another that works.
 */
export async function prepare(name, { folder, url, plugin = true, web = plugin, hide, small = false }) {
  if (web && !hide) throw new Error("Which pull requests to hide from the session was not said");
  const [, repository] = /^https:\/\/github\.com\/(.+?)(?:\.git)?$/.exec(url);
  const own = await templateName(repository);
  // The common one is enough to read the code of a repository that was never built here.
  const template = await hasTemplate(own) ? own : await templateName();
  if (template !== own && !await hasTemplate(template)) {
    throw new Error("The sandboxes' template is missing or out of date: run `node factory/factory.mjs template`");
  }
  const existing = JSON.parse(await sbx(["ls", "--json"]));
  // Left by a run of this issue that was stopped: the name is this stage's own, and the lock is held.
  if (existing.some((sandbox) => sandbox.name === name)) await removeSandbox(name);
  await createSandbox(name, { template, web, ...small ? { cpus: 2, memory: "4g" } : {} });
  try {
    const { ok, findings, control } = await checkIsolation(name);
    const open = findings.filter(({ state, accepted }) => state !== "closed" && !accepted).map(({ route }) => route);
    if (!control) throw new Error("The isolation check could not see its own server");
    if (!ok) throw new Error(`The sandbox is not isolated: ${open.join(", ")}`);
    for (const rule of (hide ?? []).flatMap((one) => hidePullRequest(name, one))) await sbx(rule);
    if (plugin) {
      await sendPlugin(name);
      await sayHowToBuild(name, isLarge(await readConfig(), repository));
      await giveXWiki(name);
    }
    const head = await sendCommits(name, folder, url);
    await refreshSnapshots(name);
    // A session that reads needs no Java, which is not known for all projects.
    await chooseJava(name).catch((error) => {
      if (!small) throw error;
    });
    await giveNode(name, CHECKOUT, join(factoryRoot(), "downloads"));
    return head;
  } catch (error) {
    await removeSandbox(name).catch(() => {});
    throw error;
  }
}

/** What the template of a repository is made from: `large` when only some of its modules are built. */
async function templateOptions(repository) {
  const { images, large } = await readConfig();
  return { images, large: large?.[repository] };
}

/** Has the template of a repository ready, as ensureTemplate() does. */
export const readyTemplate = async (repository, options) => ensureTemplate(repository, { root: factoryRoot(),
  checkout: inClone(checkout), ...await templateOptions(repository), ...options });

/** Who answers for the run: the name their commits have. */
const operator = async () =>
  (await run("git", ["config", "user.name"])).stdout.toString().trim() || userInfo().username;

/** `action`, while no other run uses the clone behind its checkout. */
const inClone = (action) => (...args) => withClones(() => action(...args), factoryRoot());

const userFile = (key) => join(factoryRoot(), trackerOf(key).userFile);
/** The operator's name in the tracker of `key`, once they told it. */
const trackerUser = async (key) => existsSync(userFile(key)) ? (await readFile(userFile(key), "utf8")).trim()
  : undefined;
const keepTrackerUser = (key, name) => writeFile(userFile(key), `${name}\n`);

/** What a run does outside its own logic. The tests replace it. */
export const world = {
  now: Date.now, root: factoryRoot(), login: ownLogin, freeGigabytes, readConfig, allowAlways, ...trackers,
  openPullRequests, prepare,
  checkout: inClone(checkout), checkoutPrivate: inClone(checkoutPrivate), openBase: inClone(openBase),
  ownChange: inClone(ownChange), joinPull: inClone(joinPull), makeMistake: inClone(makeMistake), readTaken,
  readyTemplate, findRepository, findTarget, listRepositories, foundRepositories, alreadyReported, easiestIssues,
  judgeAnswers, readRemarks, judgeRemarks,
  loadTrackers: () => loadTrackers(factoryRoot()),
  takeRefusals, allowAccess, runSession, saveSession, restoreSession, removeSandbox, removeSandboxes, takePatch,
  readChanges, sendPatch,
  sendImages, giveDownloads: (name) => giveDownloads(name), knownImages: () => knownImages(), browsersIn, checkRed,
  verify, checkUses, dependentsOf, buildDependents,
  redWithout, hasBrowserTests, scriptModules, scriptsWithout, checkWithout, problemWithNames, checkNewTests,
  comparePatches, limitPatch, canPost, postProposal, readTopic, partsOf, readEntry, postReview, postText,
  readPlace, sendPost,
  openCopy: inClone(openCopy), readEdits, showDiff, openEditor,
  editor: () => process.env.XWIKI_FACTORY_EDITOR, makeCommit: inClone(makeCommit), checkBase: inClone(checkBase),
  readBranches, pickCommits: inClone(pickCommits), openBranch: inClone(openBranch),
  unpublished, mergeIntoMain: inClone(mergeIntoMain), moveOnto: inClone(moveOnto), moveToMain: inClone(moveToMain),
  whoKnows, whyNotAsk, askReview,
  sendPullRequest, readPullRequest, mergePullRequest, explainCheck, pushCommit: inClone(pushCommit), sendReply,
  operator,
  startSites, keepBuilt, openSites, takePictures, sendPictures, hideCode, sendFiles, takeFiles,
  trackerUser, keepTrackerUser,
  commitOf, readLanding, checkBranch, causeOf, sendRuns,
  isOpen, isMerged, proveCorrection, replay, writeRules, addFact, dailyClose,
};

/** Runs `action` with a stage's sandbox, open to what the operator allowed, and removes it at the end. */
export async function inSandbox(name, { record, config, folder, url, small }, action, outside) {
  const base = await outside.prepare(name, { folder, url, small, hide: pullRequestsOf(record.data) });
  try {
    for (const entry of [...config.allowedAccess, ...record.data.allowed]) await outside.allowAccess(name, entry);
    // Those of the isolation check, which are not the stage's.
    await outside.takeRefusals(name);
    return await action(base);
  } finally {
    await outside.removeSandbox(name);
  }
}

/**
 * Runs `answer`, which has a session reply in the discussion `of`, with the files it `said` something with before.
 * What it shows with its reply is kept beside it: `files`, and why others are `left` out. A file that cannot be read
 * never costs the reply.
 */
async function withFiles({ record, name, of, said }, answer, outside) {
  const earlier = await earlierFiles(record, of, said);
  await outside.sendFiles(name, earlier);
  const result = await answer();
  if (result.stopped) return { result };
  try {
    const { files, left } = await outside.takeFiles(name, earlier);
    // After the message of the operator.
    return { result, shown: { files: await keepFiles(record, of, said.length + 1, files), left } };
  } catch (error) {
    return { result, shown: { files: [], left: [oneLine(error.message)] } };
  }
}

/** Shows a reply where there is no page. */
function printReply({ term, record }, of, { text, files }, at) {
  if (term.page) return;
  term.say();
  term.block(text);
  for (const file of files) term.item(record.path(folderOf(of, at), file));
}

/**
 * Who the operator is in the tracker, as `me`: known, or asked when `issue` is assigned to someone and nothing else
 * refuses it. `waits` is true without an answer.
 */
async function whoIsOperator({ term, record: { data } }, { issue, pullRequests, me }, outside) {
  if (me || !issue?.assignee || refusalFromFacts(issue, pullRequests, issue.assignee)) return { me };
  const choice = await term.ask(`${data.key}: it is assigned to ${oneLine(issue.assignee)}. Is that you?`,
    { y: "yes, remember it", n: "no" },
    { why: "The factory does not take an issue that someone else works on.",
      what: { y: "It goes on, and no longer asks for the issues that are assigned to this name.",
        n: "It leaves this issue to them." } });
  if (choice === "y") await outside.keepTrackerUser(data.key, issue.assignee);
  return { me: choice === "y" ? issue.assignee : undefined, waits: choice === undefined };
}

/**
 * The issue as it is now, and why the factory may not work on it any more, if so. With `term`, the operator is asked
 * whether someone it is assigned to is them, and `waits` is true without an answer.
 */
async function readFacts({ term, record }, outside) {
  const { data } = record;
  const issue = await outside.readIssue(data.key);
  const before = JSON.parse(await readFile(record.path("issue.json"), "utf8"));
  const pullRequests = (await outside.openPullRequests(data.key, data.repository))
    // A run stopped while it opened its own finds it there.
    .filter(({ branch }) => !data.publish?.commit || branch !== data.key)
    .filter(isOther(data));
  const known = await outside.trackerUser(data.key) ?? before.assignee;
  const { me, waits } = term ? await whoIsOperator({ term, record }, { issue, pullRequests, me: known }, outside)
    : { me: known };
  return { issue, waits, refusal: refusalFromFacts(issue, pullRequests, me) };
}

/** The issue as a stage gets it, with the pull request that the operator has for it, if they gave it to the factory. */
const withTaken = ({ taken }, issue) => taken ? { ...issue, takenOver: taken.url } : issue;
const keptIssue = async ({ data, path }) =>
  withTaken(data, JSON.parse(await readFile(path("issue.json"), "utf8")));
/** Whether a pull request is not the one that the factory works on. */
const isOther = ({ taken }) => ({ url }) => url !== taken?.url;

async function triage({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const issue = await outside.readIssue(data.key);
  const pullRequests = issue ? (await outside.openPullRequests(data.key, repository)).filter(isOther(data)) : [];
  const { me, waits } = await whoIsOperator({ term, record },
    { issue, pullRequests, me: await outside.trackerUser(data.key) }, outside);
  if (waits) return { stopped: "It waits for your answer about who has the issue.", asked: true };
  const refusal = refusalFromFacts(issue, pullRequests, me);
  if (refusal) return { refusal };
  data.title = issue.title;
  await writeFile(record.path("issue.json"), `${JSON.stringify(issue, null, 2)}\n`);
  term.step(`${data.key}  ${oneLine(issue.title)}\nTriage: preparing the sandbox…`);
  const folder = record.path("checkout");
  const url = await outside.checkout(repository, folder);
  const name = `factory-${data.key.toLowerCase()}-triage`;
  const project = await outside.readProject(data.key.split("-")[0]);
  const prompt = await triagePrompt(withTaken(data, issue), project, pullRequests.map(({ url }) => url), me);
  return inSandbox(name, { record, config, folder, url, small: true }, () =>
    askTriageSession({ term, record, config, name, issue, project, me, prompt }, outside), outside);
}

const TRIAGE_SESSION = "triage-session.tar";

/**
 * Has a session in the sandbox `name` judge the issue, or judge it again after a message of the operator: `from` is
 * then the session that did, when it can go on. Resolves as stageSession() does, with the `fields` to change in
 * its tracker.
 */
async function askTriageSession({ term, record, config, name, issue, project, me, prompt, talking, from }, outside) {
  const { data } = record;
  const result = await stageSession({
    term, record, config, id: "triage", label: talking ? "Discussion" : "Triage", name, prompt,
    schema: data.taken ? TAKEN_ANSWER : TRIAGE_ANSWER,
    tools: READ_TOOLS, from, quiet: talking,
    check: async (answer) => {
      const { closing, reply, work, tier, closeToo = [] } = answer;
      const problem = problemWithResolving(closing, project, me) ?? problemWithWork(work, tier)
        ?? problemWithExpected(answer)
        ?? (talking && !reply.trim() ? "You did not answer the operator in `reply`." : undefined)
        ?? (!talking && closeToo.length > 0 ? "`closeToo` stays empty until the operator discusses it." : undefined)
        ?? await problemWithCloseToo(closeToo, { key: data.key, me }, outside);
      return problem && { problem };
    },
    // Without it, a discussion only costs more.
    keep: async ({ id, costUsd }) => {
      try {
        await writeFile(record.path(TRIAGE_SESSION), await outside.saveSession(name, id));
        data.triageSession = { id, costUsd };
      } catch {
        delete data.triageSession;
      }
    },
  }, outside);
  if (result.stopped) return result;
  const { issueFields, closing } = result.answer;
  const { changes, notes } = fieldsToCorrect(issue, project, issueFields);
  const noBrowser = result.answer.failingCheck.needsUiTest
    && !await outside.hasBrowserTests(record.path("checkout"));
  return { ...result, ...noBrowser && { noBrowser },
    fields: { changes: [...changes, ...changesToResolve(issue, closing)], notes } };
}

/** Takes back the last message of the operator, which got no answer: the page gives it to them, to send it again. */
const giveBack = (talk, why) => {
  const { text } = talk.said.pop();
  talk.unanswered = { text, why };
  return text;
};

/**
 * Has the Triage answer a message of the operator, who has not decided yet, and correct its answer. As it builds
 * nothing, it does not wait for its turn.
 */
async function discussTriage({ term, record, config }, message, outside) {
  const { data } = record;
  const talk = data.triageTalk ??= { said: [] };
  const said = [...talk.said];
  talk.said.push({ by: "operator", text: message });
  delete talk.unanswered;
  const isRead = data.forum && readByClaude(data.forum);
  // They may have accepted the issue, and discuss its fields.
  delete data.outcome;
  data.stages.triage.attempts += 1;
  await record.save();
  term.step("Discussion: Claude is answering…");
  const from = existsSync(record.path(TRIAGE_SESSION)) ? data.triageSession : undefined;
  const name = `factory-${data.key.toLowerCase()}-triage`;
  let result;
  let shown;
  try {
    const before = await readFile(record.path("issue.json"), "utf8");
    const issue = await outside.readIssue(data.key) ?? JSON.parse(before);
    const now = `${JSON.stringify(issue, null, 2)}\n`;
    const [project, me] = [await outside.readProject(data.key.split("-")[0]), await outside.trackerUser(data.key)];
    const prompt = triageTalkPrompt({ message, posted: data.proposalUrl,
      edited: data.proposalEdited && data.stages.triage.result.answer.proposal,
      ...from ? { issue: now === before ? undefined : issue }
      : { rules: await triagePrompt(withTaken(data, issue), project, [], me), said,
        known: data.stages.triage.result.answer } });
    const folder = record.path("checkout");
    const url = await outside.checkout(data.repository, folder);
    ({ result, shown } = await inSandbox(name, { record, config, folder, url, small: true }, async () => {
      if (from) await outside.restoreSession(name, await readFile(record.path(TRIAGE_SESSION)));
      return withFiles({ record, name, of: "triage", said }, () => askTriageSession(
        { term, record, config, name, issue, project, me, prompt, talking: true, from }, outside), outside);
    }, outside));
    if (!result.stopped) await writeFile(record.path("issue.json"), now);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (result.stopped) {
    giveBack(talk, oneLine(result.stopped));
    // The next message goes on with that session once more, then without it.
    if (from?.failed) delete data.triageSession;
    else if (from) from.failed = true;
    await record.save();
    term.say(`Claude could not answer. ${oneLine(result.stopped)}`);
    term.say(`Your message was: ${message}`);
    return;
  }
  if (data.proposalUrl) result.answer.agreement.link ||= data.proposalUrl;
  isRead?.();
  data.stages.triage.result = result;
  delete data.proposalEdited;
  talk.said.push({ by: "claude", text: result.answer.reply, ...shown });
  await record.save();
  printReply({ term, record }, "triage", talk.said.at(-1), talk.said.length - 1);
}

/** Runs builds that no session waits for: their time counts in that of the run. */
async function counted({ data }, outside, work) {
  const start = outside.now();
  try {
    return await work();
  } finally {
    data.activeMs += outside.now() - start;
  }
}

/**
 * Proves that the tests of the pull request that was taken over catch the mistake that the Triage found. Resolves to
 * the `result` of the stage, or to why a session has to go on from them: what `failed`, if anything, and the `start`
 * and the `conflicts` that joinPull() gives.
 */
async function catchFromPull({ term, record, config, folder, url }, outside) {
  const triaged = record.data.stages.triage.result.answer;
  const { proof: tests, missing, mistake: made } = triaged.pull;
  const { onto, pull, files: conflicts } = await startFromPull(record, Buffer.alloc(0), outside);
  const goesOn = (failed) => ({ start: pull, conflicts, failed });
  if (missing || conflicts.length > 0) return goesOn(missing);
  const changes = await outside.readChanges(folder, onto, pull);
  const wrong = problemWithFiles({ tests }, changes);
  if (wrong) return goesOn(wrong);
  const mistake = await outside.makeMistake(folder, made);
  if (!mistake) return goesOn(`The mistake of the Triage cannot be made: its text is not once in ${made.path}.`);
  // One in a page object would only show that the tests use it.
  const unfit = problemWithMistake(splitMistake(await outside.readChanges(folder, onto, mistake)).mistake);
  if (unfit) return goesOn(`The mistake of the Triage does not fit. ${unfit}`);
  const { problem, stop, ...checked } = await counted(record, outside, () => proveCaught({ term, record, config, folder,
    url, proof: pull, mistake, changes, tests, round: "pull" }, outside));
  if (stop) return { result: { stopped: stop } };
  return problem ? goesOn(problem) : { result: caughtIn(triaged, checked) };
}

/** Proves the bug with the tests of the pull request that was taken over. Resolves to undefined when they do not. */
async function proveFromPull({ term, record, config, folder, url }, outside) {
  const { data } = record;
  const triaged = data.stages.triage.result.answer;
  if (!data.taken || triaged.pull.proof.length === 0) return undefined;
  term.step("Reproduce: checking that the tests of the pull request fail without its change…");
  const { onto, pull, files } = await startFromPull(record, Buffer.alloc(0), outside);
  const tests = (await outside.readChanges(folder, onto, pull))
    .filter(({ path }) => isTest(path) || isPom(path) || isFunctional(path));
  if (files.length > 0 || problemWithFiles({ tests: triaged.pull.proof }, tests)) return undefined;
  const patch = await outside.limitPatch(folder, onto, pull, tests.map(({ path }) => path));
  const red = await counted(record, outside, () => proveRed({ term, record, config, folder, url, patch, changes: tests,
    tests: triaged.pull.proof, logName: "reproduce-check-pull.log" }, outside));
  if (red.problem || red.stop) return undefined;
  await writeFile(record.path("reproduce.patch"), patch);
  return provenBy(triaged, red);
}

async function reproduce({ term, record, config }, outside) {
  const { data } = record;
  const issue = await keptIssue(record);
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  // The Triage can be days old.
  await outside.moveToMain(folder);
  term.step(`${data.key}  ${oneLine(data.title)}\nReproduce: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-reproduce`;
  const forTests = onlyTests(data);
  const triaged = data.stages.triage.result.answer;
  const from = forTests && data.taken && await catchFromPull({ term, record, config, folder, url }, outside);
  const known = from ? from.result : await proveFromPull({ term, record, config, folder, url }, outside);
  if (known) return known;
  const browser = triaged.failingCheck.needsUiTest
    ? await browserRules(isLarge(config, data.repository)) : undefined;
  const prompt = forTests
    ? await onlyTestsPrompt({ issue, triage: triaged, browser, conflicts: from?.conflicts, failed: from?.failed })
    : await reproducePrompt(issue, triaged, browser);
  return inSandbox(name, { record, config, folder, url }, async (base) => {
    if (browser) await loadBrowser(name, config, outside);
    if (from) await outside.sendPatch(name, from.start);
    return stageSession({
      term, record, config, id: "reproduce", label: "Reproduce", name, prompt, schema: REPRODUCE_ANSWER,
      tools: WRITE_TOOLS,
      check: async (answer, round) => {
        if (answer.outcome !== "done") return undefined;
        const { patch, changes } = await outside.takePatch(name, base, folder);
        if (forTests) return checkOnlyTests({ term, record, config, folder, url, base, patch,
          changes, answer, round }, outside);
        await writeFile(record.path("reproduce.patch"), patch);
        const problem = problemWithFiles(answer, changes);
        if (problem) return { problem };
        term.step("Reproduce: checking in a clean sandbox that the new test fails…");
        return proveRed({ term, record, config, folder, url, patch, changes, tests: answer.tests,
          logName: `reproduce-check-${round}.log` }, outside);
      },
    }, outside);
  }, outside);
}

/** The approved plan, as the stages that follow it get it; undefined when the change needs none. */
const approvedPlan = ({ plan, stages }) => {
  if (!plan?.approved) return undefined;
  const { outcome, needsAccess, tier, ...answer } = stages.plan.result.answer;
  return { ...answer, kinds: plan.approved.kinds, operatorAsked: plan.asked };
};

/** The Plan stage of a high-risk change. Nothing it writes is kept. */
async function plan({ term, record, config }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const { triage: { result: { answer: triaged } }, reproduce: { result: { answer: reproduced } } } = data.stages;
  const prompt = await planPrompt({
    issue: await keptIssue(record), triage: triaged, reproduce: reproduced,
    risk: riskOf(data), previous: data.plan?.previous,
  }, data.plan?.asked);
  const patch = await readFile(record.path(data.review?.sentPatch ?? "reproduce.patch"));
  term.step(`${data.key}  ${oneLine(data.title)}\nPlan: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-plan`;
  return inSandbox(name, { record, config, folder, url }, async () => {
    if (patch.length > 0) await outside.sendPatch(name, patch);
    const { result, shown: drawn } = await withFiles({ record, name, of: "plan", said: [] }, () => stageSession({
      term, record, config, id: "plan", label: "Plan", name, prompt, schema: PLAN_ANSWER, tools: READ_TOOLS,
    }, outside), outside);
    return { ...result, drawn };
  }, outside);
}

const SESSION = "fix-session.tar";

/**
 * The session that wrote the fix, when it can go on: after a new plan, one that knows only that plan is better. A long
 * one that waited is not worth its price either: Claude reads all of it again, while a new one reads what was kept.
 */
function fixSession({ data: { fixSession: kept, plan }, path }, { longSession: limits }, now) {
  if (!kept || !existsSync(path(SESSION)) || kept.plan !== plan?.approved?.at) return undefined;
  const isDear = limits && kept.tokens > limits.tokens && now - kept.at > limits.minutes * 60_000;
  return isDear ? undefined : kept;
}

/**
 * Keeps the session of the sandbox `name` for what comes next. Without it, that only costs more. `wrote` is false for
 * one that only discussed the fix: it was never told the rules of the Fix stage.
 */
const keepSession = ({ record, name, wrote }, outside) => async ({ id, costUsd, tokens }) => {
  const { data } = record;
  try {
    await writeFile(record.path(SESSION), await outside.saveSession(name, id));
    data.fixSession = { id, costUsd, tokens, at: outside.now(), wrote, plan: data.plan?.approved?.at };
  } catch {
    delete data.fixSession;
  }
};

/** The mistake that the new tests catch, for the prompts, when the issue only asks for tests. */
const mistakeOf = async ({ data, path }) => onlyTests(data)
  ? { deliberateMistake: await readFile(path(MISTAKE), "utf8") } : {};

/** The log of the session that wrote the change. */
const authorLog = ({ data: { stages: { fix: { attempts }, reproduce } }, path }) =>
  readFile(path(attempts > 0 ? `fix-${attempts}-1.jsonl` : `reproduce-${reproduce.attempts}-1.jsonl`), "utf8")
    .catch(() => "");

/**
 * Has a fix that goes back start from the main branch as it is now. The rest of a large repository comes from the
 * snapshots of that branch: with the commit that the fix started from, days ago, the module may not build any more. It
 * stays there when git finds a conflict, which is solved before the pull request, or when nobody answers.
 */
async function followMain({ data: { review, reviewer }, path, save }, outside) {
  const files = [review.sentPatch, "reproduce.patch", ...reviewer?.last ? [reviewer.last] : []];
  const checkout = path("checkout");
  const moved = await outside.mergeIntoMain({ checkout, patches: await Promise.all(files.map((file) =>
    readFile(path(file)))) }).catch(() => undefined);
  if (!moved || moved.files.length > 0 || moved.onto === await outside.commitOf(checkout)) return;
  const [sent, proof, reviewed] = files.map((file) => `main-${review.round}-${file}`);
  await Promise.all([sent, proof, reviewed].slice(0, files.length).map((file, i) =>
    writeFile(path(file), moved.patches[i])));
  // The operator's copy still holds the fix as it was.
  review.operatorPatch ??= review.sentPatch;
  review.sentPatch = sent;
  if (reviewed) reviewer.last = reviewed;
  review.sent.onto = { commit: moved.onto, proof };
  await save();
}

/**
 * Puts the checkout, and what was kept for it, back on the commit that the fix was written on, when the stage was cut
 * while it checked the fix on the main branch, or before it ended.
 */
async function leaveMain({ data, path, save }, outside) {
  const { base, knownRed, reviewed } = data.onMain;
  await outside.moveOnto({ checkout: path("checkout"), onto: base, from: path("reproduce-before.patch"),
    proof: path("reproduce.patch") });
  if (reviewed) await writeFile(path(reviewed), await readFile(path("reviewed-before.patch")));
  data.knownRed = knownRed;
  delete data.onMain;
  await save();
}

async function fix({ term, record, config }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const alone = isLarge(config, data.repository);
  if (data.onMain) await leaveMain(record, outside);
  if (alone && data.review?.sent && !data.review.sent.onto && !onlyTests(data)) await followMain(record, outside);
  // After a review, the session starts from the reviewed fix, with what the operator changed in it.
  const { sent, sentPatch, previous } = data.review ?? {};
  if (sent?.onto) {
    // The tests that fail there without the fix may be others.
    delete data.knownRed;
    await outside.moveOnto({ checkout: folder, onto: sent.onto.commit, from: record.path(sent.onto.proof),
      proof: record.path("reproduce.patch") });
  }
  const proof = await readFile(record.path("reproduce.patch"));
  const taken = data.taken && !sent ? await startFromPull(record, proof, outside) : undefined;
  const start = taken?.start ?? (sent ? await readFile(record.path(sentPatch)) : proof);
  const { triage: { result: { answer: triaged } }, reproduce: { result: { answer: reproduced } } } = data.stages;
  const from = sent && fixSession(record, config, outside.now());
  // One that stops midway is not used again.
  delete data.fixSession;
  const byFactory = sent?.findings || sent?.items || sent?.seen || sent?.last || sent?.advised || sent?.broken;
  const asked = sent
    && { ...sent, before: askedBefore(data.review).slice(0, byFactory ? undefined : -1) };
  const inPages = reproduced.tests.some(inBrowser) || (isFeature(data) && triaged.failingCheck.needsUiTest);
  const browser = inPages
    ? await browserRules(isLarge(config, data.repository)) : undefined;
  const promptWith = async (failed) => from?.wrote ? correctPrompt(asked) : fixPrompt({
    issue: await keptIssue(record), triage: triaged, reproduce: reproduced, conflicts: taken?.files, failed,
    plan: approvedPlan(data), previous, ...await mistakeOf(record),
    discussed: from || !sent ? undefined : data.talk?.said.map(({ by, text }) => ({ by, text })),
    // The operator's last review is in `sent`, unless the factory sent the fix back since.
  }, asked, browser);
  const name = `factory-${data.key.toLowerCase()}-fix`;
  let proven;
  // The main branch may not have the bug any more.
  let moved = Boolean(sent?.onto);
  /** The files that prove the bug: a test with a browser can also use page objects that the fix changes. */
  const proofIn = (changes) => changes.filter(({ path }) => proven.some((file) => file.path === path)
    || (reproduced.tests.some(inBrowser) && isFunctional(path)));
  /**
   * Proves the bug again, on the unfixed code, when that code or the file of its test changed. Resolves to what is
   * wrong, if anything: a problem for the session, or what stops the stage.
   */
  const proveAgain = async ({ base, patch, changes, guards, round, chosen }) => {
    // Nothing was wrong: its new tests are checked with the others.
    if (isFeature(data)) {
      moved = false;
      return undefined;
    }
    const proofTests = chosen ?? reproduced.tests;
    const forChosen = changes.filter(({ path }) => proofTests.some((test) => isFileOf(path, test))
      || (proofTests.some(inBrowser) && isFunctional(path)));
    // What fails can be in a file that an older test reads.
    if (chosen && forChosen.length === 0) {
      forChosen.push(...changes.filter(({ path }) => testFiles(changes).includes(path)));
    }
    let files = chosen ? forChosen : proofIn(changes);
    let tests = await outside.limitPatch(folder, base, patch, files.map(({ path }) => path));
    term.step(onlyTests(data) ? "Fix: checking that the new test still catches the mistake…"
      : "Fix: checking that the test of the bug still fails without the fix…");
    const beside = browserTestsBeside(files, proofTests);
    const others = [...addedTests(changes, proofTests), ...olderClasses(chosen ? changes : proven)];
    const prove = (sentPatch, sentFiles, logName) => proveRed({ term, record, config, folder, url, patch: sentPatch,
      changes: sentFiles, logName, unfixed: true, tests: proofTests, guards, beside, others }, outside);
    let red = await prove(tests, files, `fix-red-${round}.log`);
    // Its class can now need another file of the tests, which cannot always be there without the fix.
    const all = changes.filter((one) => files.includes(one) || testFiles(changes).includes(one.path));
    if (red.problem && (chosen || !red.passed) && all.length > files.length) {
      const allTests = await outside.limitPatch(folder, base, patch, all.map(({ path }) => path));
      const again = await prove(allTests, all, `fix-red-${round}-all.log`);
      // The proof must build by itself: it is used again.
      if (!again.problem && !again.stop) [red, files, tests] = [again, all, allTests];
    }
    const { problem, passed, stop } = red;
    if (stop) return { stop };
    if (problem && chosen) return { problem: `The test in \`proof\` does not prove the bug. ${problem}` };
    if (problem && passed && moved && !proofChanged(changes, proven)) {
      return { stop: `The main branch does not seem to have the bug any more: ${problem} Someone may have fixed it.` };
    }
    if (problem) {
      return { problem: `${moved ? "On the main branch as it is now, the Reproduce test"
        : "You changed the file of the Reproduce test, and it"} no longer proves the bug. ${problem}` };
    }
    moved = false;
    // Kept with its patch, whatever the next checks say.
    if (chosen) {
      Object.assign(reproduced, { tests: chosen, replaced: true });
      data.stages.reproduce.result.checked.failures = red.failures;
      // This stage starts from there when it is started again.
      if (sent.onto) await writeFile(record.path(sent.onto.proof), tests);
    }
    await writeFile(record.path("reproduce.patch"), tests);
    proven = files;
    return undefined;
  };
  /**
   * Checks the fix on the main branch as it is now, when it changed since: the rest of a large repository comes from
   * the snapshots of that branch, which an older commit may not build with. The fix moves there when it passes.
   * Resolves to `{ onto, result }`, or to undefined when there is nothing newer, or a conflict.
   */
  const checkOnMain = async ({ base, patch, changes, guards = [], round, verify }) => {
    const proofFile = record.path("reproduce.patch");
    const after = record.path("reproduce-main.patch");
    const reviewed = data.reviewer?.last && record.path(data.reviewer.last);
    const patches = [patch, await readFile(proofFile), ...reviewed ? [await readFile(reviewed)] : []];
    const { onto, files, patches: [onMain, proofOnMain, reviewedOnMain] } =
      await outside.mergeIntoMain({ checkout: folder, patches });
    if (onto === base || files.length > 0) return undefined;
    term.step("Fix: the main branch changed since, checking the fix there before anything is corrected…");
    // What fails without the fix stays known: only a proof, which comes after the check, could tell it again.
    const { knownRed } = data;
    await writeFile(record.path("reproduce-before.patch"), patches[1]);
    await writeFile(after, proofOnMain);
    if (reviewed) await writeFile(record.path("reviewed-before.patch"), patches[2]);
    // Until the stage has its result, a new start goes back to what the session has.
    data.onMain = { base, knownRed, reviewed: data.reviewer?.last };
    await record.save();
    await outside.moveOnto({ checkout: folder, onto, from: after, proof: proofFile });
    moved = true;
    const result = await verify(onMain);
    const wrong = result.problem || result.stop ? result
      : await proveAgain({ base: onto, patch: onMain, changes, guards, round: `${round}-main` });
    if (wrong) {
      // The session goes on from the commit that it has.
      await leaveMain(record, outside);
      moved = false;
      return { onto: base, result: wrong };
    }
    await writeFile(record.path("fix.patch"), onMain);
    if (reviewed) await writeFile(reviewed, reviewedOnMain);
    return { onto, result };
  };
  const check = async (answer, { base, round, take = () => outside.takePatch(name, base, folder) }) => {
    const allowed = data.plan?.approved?.kinds;
    const replan = (risk) => {
      reopenPlan(data, risk);
      return { stop: `It needs a plan that you approve. ${risk.why}` };
    };
    if (answer.outcome === "cannot" && !allowed && (onlyTests(data) || !isHigh(answer.tier))) {
      return { stop: `It could not be fixed: ${answer.problem}` };
    }
    const { patch, changes } = await take();
    await writeFile(record.path("fix.patch"), patch);
    // There is no code to plan: problemWithFix() refuses any other change.
    const raised = onlyTests(data) ? undefined : raisedRisk({ changes, answer, allowed });
    if (raised) {
      const cannot = notTaken(raised.kinds);
      if (!cannot) return replan(raised);
      return { stop: `${cannot} ${raised.why}`, vulnerability: raised.kinds.includes("security") && raised.why };
    }
    if (answer.outcome === "cannot") {
      return replan({ kinds: [], why: `The approved plan did not work: ${answer.problem}` });
    }
    // Whatever comes next takes it from the answer.
    // Only the operator can prefer another test, and it must prove the bug too.
    const isKept = ({ class: name, method }) =>
      reproduced.tests.some((test) => test.class === name && test.method === method);
    const { proof: named = [] } = answer;
    const isSame = named.length === reproduced.tests.length && named.every(isKept);
    const chosen = named.length === 0 || isSame ? undefined : named;
    const proofTests = chosen ?? reproduced.tests;
    answer.functionalTests = withBrowserTests(answer.functionalTests, proofTests);
    const isAsked = sent && (!byFactory || sent.more);
    const notChosen = chosen && (!isAsked || isFeature(data) || onlyTests(data)
      ? `Leave \`proof\` empty: ${isAsked ? "it is for the test of a bug, and there is none here. Say so in `replies`."
        : "only a review of the operator can ask for another test in place of the Reproduce test."}`
      : problemWithFiles({ tests: chosen }, changes.filter(({ path }) => isTest(path) || isFunctional(path))));
    if (notChosen) return { problem: notChosen };
    const problem = problemWithFix({ changes, proof: chosen ? [] : proven, answer, reviewed: Boolean(sent),
      high: hasPlan(data), testsOnly: onlyTests(data), feature: isFeature(data), silenced: silenceable(data) })
      ?? problemWithNewBrowserTests(changes, proofTests)
      ?? await outside.problemWithNames({ checkout: folder, base, functionalTests: answer.functionalTests, changes });
    if (problem) return { problem };
    if (chosen || moved || proofChanged(changes, proven) || proofIn(changes).length > proven.length) {
      const wrong = await proveAgain({ base, patch, changes, guards: answer.guards ?? [], round, chosen });
      if (wrong) return wrong;
    }
    const without = await proveNewTests({ term, record, config, folder, url, base, patch, changes, round,
      proven: reproduced.tests, guards: answer.guards }, outside);
    if (without.problem) return without;
    // Those that passed on the same code, but for the unit tests, have nothing new to say.
    const contentOn = (commit) => hash(JSON.stringify([commit, answer.functionalTests, functionalContent(changes)]));
    let of = contentOn(base);
    const known = data.functional?.of === of;
    const verify = (what, logName, functionalTests) => verifyChange({ term, record, config, folder, url, patch: what,
      changes, logName, modules: modulesOf(changes, poms(folder, changes), alone), proofTests: reproduced.tests,
      functionalTests }, outside);
    let result = await verify(patch, `fix-check-${round}.log`, known ? [] : answer.functionalTests);
    const newer = result.problem && alone && await checkOnMain({ base, patch, changes, round, guards: answer.guards,
      verify: (what) => verify(what, `fix-check-${round}-main.log`, answer.functionalTests) });
    if (newer) {
      ({ result } = newer);
      of = contentOn(newer.onto);
    }
    if (result.problem && alone) {
      result = { ...result, problem: result.problem + unpublishedText(await outside.unpublished(folder)) };
    }
    if (!result.problem && !result.stop && !result.notRun?.length && !result.red) data.functional = { of };
    const texts = onlyTests(data) ? [] : [...renderingTests(changes, proven),
      ...isFeature(data) ? newBrowserTests(changes) : []];
    const unproven = texts.length > 0 && `Not run without the ${isFeature(data) ? "change" : "fix"}, `
      + `so they may not test it: ${texts.join(", ")}.`;
    const earlier = ({ select }) =>
      `Functional test ${select} passed on an earlier version of this fix: only unit tests changed since.`;
    const shows = isFeature(data) && without.unbuilt ? NEEDS_NEW_CODE : without.check;
    const caught = onlyTests(data)
      && caughtBy(reproduced.tests, data.stages.reproduce.result.checked.caughtToo);
    return { ...result, checks: [caught || shows, reproduced.replaced
      && `In place of the first test, as you asked, the bug is proven by ${
        reproduced.tests.map(({ class: name, method }) => `${name}#${method}`).join(", ")}, red without the fix.`,
      unproven, ...result.checks, ...known ? answer.functionalTests.map(earlier) : []].filter(Boolean) };
  };
  let failed;
  // What the operator wrote may need no correction, which builds alone can tell.
  if (taken && !data.plan?.approved) {
    const { pull: { missing } } = triaged;
    if (missing || taken.files.length > 0) failed = missing;
    else {
      term.step("Fix: checking the change of the pull request…");
      proven = await outside.readChanges(folder, taken.onto, proof);
      const answer = asAuthor(triaged);
      const checked = await counted(record, outside, () => check(answer, { base: taken.onto, round: "pull",
        take: async () => ({ patch: start, changes: await outside.readChanges(folder, taken.onto, start) }) }));
      if (checked.stop) return { stopped: checked.stop, ...checked };
      if (!checked.problem) {
        delete data.onMain;
        return { answer, checked };
      }
      failed = checked.problem;
    }
  }
  const prompt = await promptWith(failed);
  term.step(`${data.key}  ${oneLine(data.title)}\nFix: preparing the sandbox…`);
  let before;
  const result = await inSandbox(name, { record, config, folder, url }, async (base) => {
    if (start.length > 0) await outside.sendPatch(name, start);
    if (browser) await loadBrowser(name, config, outside);
    if (sent?.seen) {
      const { views = [], tried } = shown(data) ?? {};
      await outside.sendPictures(name, record.path("shots"), allPicturesOf(views));
      if (tried?.wrong) await outside.sendPictures(name, record.path("tried"), picturesTried(tried));
    }
    proven = await outside.readChanges(folder, base, proof);
    if (from) await outside.restoreSession(name, await readFile(record.path(SESSION)));
    return stageSession({
      term, record, config, id: "fix", label: "Fix", name, prompt, schema: FIX_SESSION, field: "fix",
      tools: WRITE_TOOLS, from, keep: keepSession({ record, name, wrote: true }, outside),
      check: async (answer, round) => {
        const checked = await check(answer, { base, round });
        const now = checked.problem && hash(JSON.stringify([await readFile(record.path("fix.patch"), "utf8"),
          answer.guards, answer.functionalTests, checked.problem]));
        // A second time tells that it was not by chance. A third would be the same.
        if (now && now === before) {
          return { stop: `It fails in the same way after Claude changed nothing. ${answer.problem
            ? `Claude says: ${answer.problem} ` : ""}${checked.problem}` };
        }
        before = now;
        return checked;
      },
    }, outside);
  }, outside);
  // Saved with the result.
  if (!result.stopped) delete data.onMain;
  return result;
}

/**
 * Has the session that wrote the fix answer a message of the operator, who has not decided yet. It does not wait for
 * its turn, as it builds nothing. The message is of the factory when `by` says so, and a `check` when it asks to try
 * what nobody checked: that one has the sandbox and the time of a tester, and so waits for its turn. Once the fix is
 * `merged`, that says what the session must know of it: `{ branch, releasedIn, comments }`. Resolves to
 * "answered", to "cut" when Claude had no time for all of it, to "later" when they put it off, or to undefined without
 * an answer.
 */
async function discuss({ term, record, config: given },
  { message, comments, edits, by = "operator", check, merged }, outside) {
  const { data } = record;
  const { check: ofCheck, ...ofAnswer } = given.stages.discuss;
  const config = { ...given, stages: { ...given.stages, discuss: { ...ofAnswer, ...check ? ofCheck : {} } } };
  const talk = data.talk ??= { said: [], toApply: [], issues: [] };
  const { round } = data.review;
  const said = [...talk.said];
  const from = fixSession(record, config, outside.now());
  const isMerged = Boolean(merged);
  talk.said.push({ by, check, text: message, round, merged: isMerged || undefined });
  // What the operator wrote and that got no answer still waits for them.
  if (by === "operator") delete talk.unanswered;
  data.stages.discuss ??= { attempts: 0, refusals: [] };
  data.stages.discuss.attempts += 1;
  await record.save();
  term.step("Discussion: Claude is answering…");
  const { result: { answer: author, checked } } = data.stages.fix;
  const known = from ? undefined : { issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")), author };
  // Without it, JIRA itself refuses what is wrong in an issue to create.
  const project = await outside.readProject(data.key.split("-")[0]).catch(() => undefined);
  const last = said.at(-1);
  const prompt = await discussPrompt({ message, comments, edits, known, said, merged,
    created: talk.created?.filter(({ told }) => !told), edited: talk.edited ? talk.issues[0] : undefined,
    out: { sent: talk.sent?.filter(({ told }) => !told), taken: data.also?.filter(({ told }) => !told),
      changed: talk.posts?.filter((post) => post.edited) },
    since: from && last?.round === round && Boolean(last.merged) === isMerged ? undefined
      : { reviewer: data.reviewer, checks: [...checked.checks, ...checksOfUses(data)], project, seen: shown(data),
        agreed: talk.toApply } });
  const name = `factory-${data.key.toLowerCase()}-discuss`;
  const startedAt = outside.now();
  let result;
  let made;
  const work = async () => {
    const folder = record.path("checkout");
    const url = await outside.checkout(data.repository, folder);
    return inSandbox(name, { record, config, folder, url, small: !check }, async () => {
      await outside.sendPatch(name, await readFile(record.path("fix.patch")));
      if (from) await outside.restoreSession(name, await readFile(record.path(SESSION)));
      return withFiles({ record, name, of: "decision", said }, () => stageSession({
        term, record, config, id: "discuss", label: "Discussion", name, prompt, schema: FIX_SESSION, field: "talk",
        tools: WRITE_TOOLS, from, keep: keepSession({ record, name, wrote: Boolean(from?.wrote) }, outside),
        quiet: true,
        check: async ({ issues, ...prepared }) => {
          const late = merged?.releasedIn && prepared.toApply.length + prepared.proposed.length > 0
            && `The fix is released in ${merged.releasedIn}: \`toApply\` and \`proposed\` must be empty.`;
          const problem = late
            || (await problemWithProposed(issues, { key: data.key, own: project, read: outside.readProject })
            ?? await problemWithPrepared(prepared, record.data, outside));
          return problem && { problem: `${problem} Give your whole answer again, in \`talk\`.` };
        },
      }, outside), outside);
    }, outside);
  };
  try {
    const done = check ? await atWork(work, { term, record, label: "Discussion", turn: "show", builds: true }, outside)
      : await work();
    ({ result = done, shown: made } = done);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (result.stopped) {
    if (by === "operator") giveBack(talk, oneLine(result.stopped));
    else talk.said.pop();
    // The next message goes on with it once more, then without it. Nothing is wrong with one that they put off.
    if (!result.asked) {
      if (from?.failed) delete data.fixSession;
      else if (from) from.failed = true;
    }
    await record.save();
    term.say(`${result.asked ? "" : "Claude could not answer. "}${oneLine(result.stopped)}`);
    if (by === "operator") term.say(`Your message was: ${message}`);
    return result.asked ? "later" : undefined;
  }
  talk.said.push({ by: "claude", text: result.answer.reply, round, merged: isMerged || undefined, ...made });
  talk.toApply = result.answer.toApply;
  talk.proposed = result.answer.proposed;
  talk.issues = result.answer.issues;
  talk.reopen = isMerged && Boolean(result.answer.reopen);
  talk.doNow = by === "operator" && result.answer.doNow;
  delete talk.edited;
  await keepPrepared(talk, result.answer, data, outside, startedAt);
  for (const one of [...talk.created ?? [], ...talk.sent ?? [], ...data.also ?? []]) one.told = true;
  await record.save();
  printReply({ term, record }, "decision", talk.said.at(-1), talk.said.length - 1);
  // The page shows them too, with the question.
  if (!term.page) for (const { title, text } of talk.posts) term.block(`To post on "${oneLine(title)}":\n${text}`);
  return result.cut ? "cut" : "answered";
}

/** The Review stage: a session that did not write the fix, and is not told why it is as it is. */
async function critique({ term, record, config }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const { reproduce: { result: proof }, fix: { result: { answer: fixed, checked } } } = data.stages;
  const reviewer = data.reviewer ??= { findings: [], rounds: 0 };
  const before = reviewer.last && await readFile(record.path(reviewer.last));
  const prompt = await reviewerPrompt({
    issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")),
    evidence: {
      testsOfTheBug: proof.answer.tests, failuresBeforeTheFix: proof.checked.failures, checks: checked.checks,
      ...await mistakeOf(record),
    },
    expected: expectedOf(data), somethingNew: isFeature(data) || undefined,
    operatorAsked: askedBefore(data.review), approvedPlan: approvedPlan(data),
    alsoSolves: data.also?.map(({ key, title }) => ({ key, title })),
    ...before ? {
      earlier: { findings: reviewer.findings, covered: reviewer.covered, uses: reviewer.uses,
        mistakes: reviewer.mistakes, authorSays: fixed.replies ?? [] },
      changedSince: await outside.comparePatches(folder, "HEAD", before, patch),
    } : {},
  });
  term.step(`${data.key}  ${oneLine(data.title)}\nReview: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-review`;
  return inSandbox(name, { record, config, folder, url }, async () => {
    await outside.sendPatch(name, patch);
    const result = await stageSession({
      term, record, config, id: "review", label: "Review", name, prompt, schema: REVIEW_ANSWER, tools: READ_TOOLS,
      check: async (answer) => {
        const problem = answer.outcome !== "done" ? undefined : problemWithReview(answer, expectedOf(data))
          ?? await problemWithUses(answer.uses, async (functionalTests) => outside.problemWithNames({ checkout: folder,
            base: "HEAD", functionalTests, changes: await outside.readChanges(folder, "HEAD", patch) }));
        return problem && { problem };
      },
    }, outside);
    if (result.stopped) return result;
    reviewer.rounds += 1;
    reviewer.proof = result.answer.proof;
    reviewer.covered = result.answer.covered;
    reviewer.expected = result.answer.expected;
    reviewer.places = result.answer.places;
    reviewer.uses = result.answer.uses;
    reviewer.mistakes = result.answer.mistakes;
    reviewer.last = `reviewed-${data.stages.review.attempts}.patch`;
    await writeFile(record.path(reviewer.last), patch);
    return { ...result, added: addFindings(reviewer.findings, result.answer).map(({ number }) => number) };
  }, outside);
}

/**
 * Assigns the issue to the operator once work starts on it, so that the team sees that it is taken. With
 * `back`, nobody has it any more, if the factory assigned it. A failure never stops the run: the operator is told
 * once why, and each start of the run tries again, as does the publication.
 */
async function assign({ term, record, back = false }, outside) {
  const { data } = record;
  if (Boolean(data.assigned) !== back) return;
  try {
    // Someone can have taken it since the Triage.
    const { assignee } = back ? {} : await outside.readIssue(data.key);
    if (assignee) {
      const known = await outside.trackerUser(data.key);
      if (!known || assignee === known) return;
      throw new Error(`${assignee} has it`);
    }
    if (!outside.canCorrect(data.key)) throw new Error(`${trackerOf(data.key).token} is not set where you started it`);
    const me = data.assigned ?? await outside.trackerUser(data.key) ?? await outside.whoAmI(data.key);
    // The next Triage must not take it for the issue of someone else.
    await outside.keepTrackerUser(data.key, me);
    await outside.correctIssue(data.key, [{ field: "assignee", from: back ? [me] : [], to: back ? [] : [me],
      text: `Assignee: ${back ? "nobody" : me}` }]);
    data.assigned = back ? undefined : me;
    delete data.notAssigned;
    await record.save();
    term.say(back ? `${data.key} is no longer assigned to you.` : `${data.key} is assigned to you.`);
  } catch ({ message }) {
    if (data.notAssigned === message) return;
    data.notAssigned = message;
    await record.save();
    term.say(`The assignee of ${data.key} could not be changed: ${oneLine(message)}`);
  }
}

const triageScreen = (answer) => ({
  picture: answer.picture, watchOut: answer.watchOut,
  fields: [["To settle first", answer.waitFor], ["Background", answer.background], ["Problem", answer.problem],
    ["Cause", answer.cause],
    ["Affected", answer.affected], ["Fix", answer.fix], ["Proof", answer.proof],
    ["Forum", proposalAdvice(answer.agreement)]],
});

const ON_TALK = { t: "You ask or correct something, and Claude answers.",
  b: "Claude reads the issue and the code again, without what it found." };

/** Asks whether the factory may take the issue, showing the evidence as often as asked. */
async function askTriage(term, record, { answer, fields }, talk, limits, outside) {
  showResult(term, record, {
    ...triageScreen(answer),
    headline: `The factory can take it. Risk: ${answer.tier.level}${
      isHigh(answer.tier) ? ", so you approve a plan before any code" : ""}. Spent: ${spent(record.data)}.`,
  });
  const { key, proposalHeld } = record.data;
  const { agreement, proposal } = answer;
  const forum = agreement.link || proposalHeld ? {} : (proposal?.title && { o: "post the proposal" })
    || (agreement.recommended ? { p: "prepare the proposal" } : {});
  const { closeToo = [] } = answer;
  if (answer.doNow) {
    delete answer.doNow;
    await record.save();
    if (closeToo.length > 0) await closeFirst({ term, record }, closeToo, outside);
    else if (forum.o) return "o";
  }
  for (;;) {
    const [other] = closeToo;
    if (await lookAtForum(record.data, limits, outside)) await record.save();
    const topic = record.data.forum;
    const says = forumSays(topic, outside.now());
    const waits = isWaiting(topic, outside.now());
    const { choices, what } = forumChoices(topic, outside.now(), limits.days);
    if (says && !term.page) term.say(`\n  ${says.title}. ${says.text}\n  ${says.url}\n`);
    // Only the page can ask again by itself.
    const watch = waits && term.page ? watchForum(record, limits, outside) : undefined;
    const main = (choices.n && "n") || (answer.waitFor ? "q" : "a");
    const choice = await term.ask(`${key}: ${says?.asks ? `${says.title.toLowerCase()}, ` : ""
      }may the factory take this issue?`,
      { ...choices, a: waits ? "accept without waiting" : "accept", r: "refuse", ...term.page ? {} : { d: "details" },
        ...other && { c: `close ${other.key} as ${other.resolution}` }, ...forum, ...ON_TRIAGE,
        ...!watch && { q: "decide later" } }, { view: "triage", main: waits ? "" : main, write: talk,
        proposal: waits ? undefined : { a: `Have the factory ${answer.work === "bug" ? "fix it" : "do it"}?`,
          n: "Have Claude read the answers on the forum?", q: "Wait before it starts?" }[main],
        waits: waits ? says.title : undefined, ready: watch?.ready,
        what: { ...what, a: `Claude works on it by itself${term.page && fields?.changes.length > 0
            ? ", and the factory corrects the issue as shown below" : ""}. You review the fix before it goes out.`,
          r: "The run ends, and you say why. The issue does not change.",
          c: "You see first what changes in it, then decide on this issue.",
          o: "You read the text first. It then goes on the forum under your name.",
          p: "Claude writes the text of the proposal, for you to read.", ...ON_TALK } })
      .finally(() => watch?.stop());
    if (watch?.came()) continue;
    if (choice === "c") {
      await closeFirst({ term, record }, closeToo, outside);
      continue;
    }
    if (choice === "k") {
      waitForAnswers(topic, limits.days, outside.now());
      await record.save();
      continue;
    }
    if (choice !== "d") return choice;
    for (const [title, text] of triageDetails(answer, fields)) {
      term.say();
      term.title(`  ${title}`);
      term.block(text);
    }
    term.say(`\n  Also in ${record.path("triage.md")}\n`);
  }
}

/** Shows the proven failure. Nothing is asked: the fix can start. */
async function showReproduce(term, record, { answer, checked }) {
  const screen = { fields: [["Test", answer.scenario], ["Result", answer.result]], watchOut: answer.watchOut };
  await writePage(record, "reproduce.md", { ...screen, details: reproduceDetails(answer, checked.failures) });
  showResult(term, record, {
    ...screen,
    headline: `${onlyTests(record.data) ? "The new test catches a mistake that no other test catches."
      : "The bug is reproduced: a new test fails because of it."} Spent so far: ${spent(record.data)}.`,
    files: [["Details", "reproduce.md"], ["The test", "reproduce.patch"]],
  });
}

/** The result of the Manual test stage, which also finds what is wrong without the fix. */
const triedText = ({ checks, wrong }) => {
  const caused = wrong.filter(({ cause }) => cause === "fix").length;
  return `${checks.length} situations: ${[caused > 0 && `${caused} wrong because of the fix`,
    wrong.length > caused && `${wrong.length - caused} wrong without the fix too`].filter(Boolean).join(", ")
    || "nothing wrong"}.`;
};

async function showFix(term, record, { answer, checked }) {
  const { reviewer } = record.data;
  const { views = [], looks = { wrong: [], old: [] }, nothing, failed, tried } = shown(record.data) ?? {};
  // The steps are in the details.
  const titles = (origin) => (tried?.wrong ?? []).filter(({ cause }) => cause === origin).map(({ title }) => title);
  const screen = {
    picture: answer.picture,
    fields: [["Background", answer.background], ["Change", answer.change], ["Elsewhere", answer.alike],
      ["Effect", answer.effect], ["If it turns out wrong", answer.ifWrong],
      ["Checked", checked.checks.join(" ")],
      ["Screenshots", failed ? `None could be taken: ${failed}` : nothing && `None: ${nothing}`],
      ["Tried by hand", tried?.failed ? `It could not be done: ${tried.failed}`
        : tried && triedText(tried)]],
    watchOut: [
      ...[...looks.wrong, ...titles("fix")].map((text) => `In XWiki: ${text}`),
      ...reviewer?.proof.matches === false ? [`The reviewer doubts the proof of the bug: ${reviewer.proof.why}`] : [],
      ...answer.watchOut, ...(answer.notChecked ?? []).map((text) => `Not checked: ${text}`),
      ...[...looks.old, ...titles("before")].map((text) => `In XWiki, without the fix too: ${text}`),
    ],
  };
  await writePage(record, "fix.md",
    { ...screen, details: [...tried?.wrong?.length > 0
      ? [["What is wrong in XWiki, and how to see it", tried.wrong.map(describeWrong).join("\n\n")]] : [],
    ...reviewerDetails(reviewer, tried), ...fixDetails(answer, checked.checks)] });
  showResult(term, record, {
    ...screen,
    headline: `The bug is fixed, and every check passes. Spent so far: ${spent(record.data)}.`,
    files: [["Details", "fix.md"], ["The fix", "fix.patch"],
      ...views.flatMap(({ title, before, after }) =>
        [[`${title}, before`, `shots/${before}`], [`${title}, after`, `shots/${after}`]])],
  });
  if (term.page) return;
  const { look } = record.data;
  if (look?.length > 0) {
    term.say("\n  Why it needs your full review");
    for (const why of look) term.item(why);
  }
  if (answer.replies?.length > 0) {
    term.say("\n  What was asked");
    for (const { comment, reply } of answer.replies) term.item(`${comment}: ${reply}`);
  }
  if (tried?.checks) {
    term.say("\n  What was tried in XWiki");
    for (const one of tried.checks) term.item(`${one.result}: ${describeCheck(one)}`);
  }
  if (reviewer) {
    const open = openFindings(reviewer.findings);
    term.say(open.length > 0 ? "\n  The reviewer suggests (not done)" : "\n  The reviewer has nothing left to say.");
    for (const finding of open) term.item(`${describeFinding(finding)} ${finding.why ?? ""}`.trim());
    const covered = coverage(reviewer, tried);
    if (covered.length > 0) term.say("\n  What was checked");
    for (const { name, how, why } of covered) term.item(`${name}: ${how}. ${why}`);
  }
}

/** The stages that build nothing: their sandbox is small, and one works beside another that builds. */
const READERS = ["triage", "sum", "publish", "close"];

/** Has the stage run to its end? Resolves to false when it stopped or waits for the operator. */
async function finishStage({ term, record, config, id, label, run: stage }, outside) {
  const { data } = record;
  data.stages[id] ??= { attempts: 0, refusals: [] };
  const state = data.stages[id];
  if (state.result) return true;
  if (state.pending?.length > 0) {
    const { left } = await reviewAccess({ term, record, config, refusals: state.pending, stage: label }, outside);
    state.pending = left;
    await record.save();
    if (left.length > 0) return false;
  }
  outside.works();
  const result = await atWork(async () => {
    state.attempts += 1;
    delete state.stopped;
    await record.save();
    if (!READERS.includes(id)) await outside.readyTemplate(data.repository, { say: (text) => term.step(text) });
    return stage({ term, record, config }, outside);
  }, { term, record, label, turn: turnOf(id, data), builds: !READERS.includes(id) }, outside);
  // What a stage says once its sandbox is taken away is no result, even for those that go on without one.
  term.goesOn?.();
  if (result.stopped) state.stopped = result.stopped;
  else state.result = result;
  await record.save();
  if (result.stopped && id === "fix" && mustPlan(data)) term.step(`Fix: ${result.stopped}`);
  else if (result.stopped) {
    term.say();
    term.title(`${data.key}  ${label} stopped`);
    term.block(result.stopped);
    if (result.vulnerability) {
      term.block(await outside.alreadyReported(data.key.split("-")[0],
        { title: result.vulnerability, description: "" }, config.known, { except: data.key }));
    }
    term.say(`\n  Run the same command to start it again. Its files:\n  ${record.folder}`);
    if (!result.asked) await term.tell(`${data.key}: ${label} stopped`);
  }
  return !result.stopped;
}

/**
 * Corrects the issue as the operator decides. Resolves to the exit code when they decide later, or, with
 * `talk`, to one of ON_TRIAGE: a wrong field never stops a run by itself.
 */
async function correctFields({ term, record, agreed = false, talk }, outside) {
  const { data } = record;
  const { changes = [] } = data.stages.triage.result.fields ?? {};
  if (changes.length === 0 || data.corrected) return undefined;
  const reason = changes.some(({ field }) => field === "resolution") ? "resolve" : "correct";
  let problem;
  for (;;) {
    const chosen = agreed && !problem && outside.canCorrect(data.key) ? changes
      : await askFields({ term, key: data.key, changes, canWrite: outside.canCorrect(data.key), problem, reason,
        talk, tracker: trackerOf(data.key) });
    if (!chosen) return 3;
    if (Object.hasOwn(ON_TRIAGE, chosen)) return chosen;
    try {
      if (chosen.length > 0) {
        term.step(`Triage: ${reason === "resolve" ? "updating" : "correcting"} the issue…`);
        await outside.correctIssue(data.key, chosen);
      }
      data.corrected = chosen.map(({ text }) => text);
      await record.save();
      return undefined;
    } catch (error) {
      problem = oneLine(error.message);
    }
  }
}

/** The Triage, discussed as long as the operator wants, and their decision. Resolves as decideOnce(). */
async function decide(context, outside) {
  const { term } = context;
  for (;;) {
    let message;
    const talk = { choice: "t", take: (text) => {
      message = text;
    } };
    const code = await decideOnce({ ...context, talk }, outside);
    if (code !== "t") return code;
    message ??= await term.line("\nWhat do you want to ask or correct? ", { cancel: true });
    if (message) await discussTriage(context, message, outside);
  }
}

/** Resolves to the exit code when the run goes no further, or to what the operator does instead, one of ON_TRIAGE. */
async function decideOnce({ term, record, config, talk }, outside) {
  const { data } = record;
  if (!await finishStage({ term, record, config, id: "triage", label: "Triage", run: triage }, outside)) return 3;
  const { result } = data.stages.triage;
  if (result.answer) {
    await writePage(record, "triage.md", { ...triageScreen(result.answer),
      details: triageDetails(result.answer, result.fields) });
  }
  const refusal = result.refusal ?? refusalFromAnswer(result.answer, result.noBrowser)
    ?? (data.taken && problemWithTaken(result.answer.work, data.taken));
  if (refusal) {
    outside.waits?.();
    // The operator's page shows it from the record.
    if (!term.page) {
      term.say();
      term.title(`${data.key}  ${oneLine(data.title)}`.trim());
      term.say("The factory does not take it.\n");
      term.block(refusal);
      if (result.answer) term.say(`\n  Details: ${record.path("triage.md")}`);
    }
    // What is wrong in the issue can be corrected all the same, and an issue that needs no fix can be closed.
    let code = data.outcome ? undefined : await correctFields({ term, record, talk }, outside);
    // Without anything to change in the issue, the answer to their last message would not be read.
    if (code === undefined && !data.outcome && data.triageTalk && !data.corrected) {
      const choice = await term.ask(`${data.key}: end here?`, { e: "end here", ...ON_TRIAGE, q: "decide later" },
        { view: "triage", write: talk,
          what: { e: "The factory leaves the issue as it is, for the reason above.", ...ON_TALK } });
      if (choice !== "e") code = Object.hasOwn(ON_TRIAGE, choice) ? choice : 3;
    }
    if (code !== undefined) return code;
    const { closeToo = [] } = result.answer ?? {};
    while (!data.outcome && closeToo.length > 0) {
      if (await closeFirst({ term, record }, closeToo, outside) === "later") return 3;
    }
    const closing = result.fields?.changes.find(({ field }) => field === "resolution");
    const closed = closing && data.corrected?.includes(closing.text) ? closing.to[0] : undefined;
    data.outcome ??= { state: "refused", by: "factory", reason: refusal, closed };
    await record.save();
    return 0;
  }
  const mayStart = !data.proposed || data.proposed === "easy";
  if (!data.outcome && !data.triageTalk && mayStart && startsAlone(config, result.answer)) {
    data.outcome = { state: "accepted", by: "factory" };
    await record.save();
  }
  if (!data.outcome) {
    outside.waits?.();
    let choice = await askTriage(term, record, result, talk, config.forum, outside);
    while (choice === "o") {
      if (await offerProposal({ term, record }, outside) === "later") return 3;
      choice = await askTriage(term, record, result, talk, config.forum, outside);
    }
    if (choice === "p" || choice === "n") {
      talk.take(choice === "p" ? PREPARE_PROPOSAL : READ_ANSWERS);
      return talk.choice;
    }
    if (Object.hasOwn(ON_TRIAGE, choice)) return choice;
    if (choice === undefined || choice === "q") {
      if (!term.page) term.say("\nRun the same command when you want to answer.");
      return 3;
    }
    if (choice === "a" && data.proposed) {
      for (;;) {
        const problem = await tooMany(data.key, config.maxUnderWay, outside.root, { accepting: true });
        if (!problem) break;
        term.say(problem);
        const now = await term.ask(`${data.key}: accept it all the same?`, { a: "accept it now", q: "decide later" },
          { view: "triage" });
        if (now !== "a") return 3;
      }
    }
    if (choice === "a") {
      // Days can pass before the operator answers.
      const { refusal: now, waits } = await readFacts({ term, record }, outside);
      if (waits) return 3;
      if (now) {
        term.say(`\nThe factory cannot take it any more. ${now}`);
        data.outcome = { state: "refused", by: "factory", reason: now };
        await record.save();
        return 0;
      }
    }
    data.outcome = choice === "a" ? { state: "accepted", by: "operator" }
      : { state: "refused", by: "operator", reason: await term.line("Why? ") ?? "" };
    // They wait for nobody any more.
    if (choice === "a" && !data.forum?.holds) delete data.forum?.waits;
    await record.save();
  }
  // An earlier start could not, or was stopped before it.
  if (data.outcome.state === "accepted") await assign({ term, record }, outside);
  // What the operator has not seen yet is shown to them with the fix.
  if (data.outcome.state === "accepted" && data.outcome.by === "factory") return undefined;
  // The page showed what is wrong in the issue next to the button.
  if (data.outcome.state === "accepted") return correctFields({ term, record, talk, agreed: term.page }, outside);
  term.say(`\n${data.key} is refused.`);
  return 0;
}

/**
 * The Reproduce stage, whose failure to reproduce ends the run once the operator agrees. Resolves to the exit code
 * when the run goes no further.
 */
async function prove({ term, record, config }, outside) {
  const { data } = record;
  if (isFeature(data)) {
    if (data.stages.reproduce) return undefined;
    await writeFile(record.path("reproduce.patch"), "");
    data.stages.reproduce = structuredClone(NOTHING_TO_REPRODUCE);
    await record.save();
    return undefined;
  }
  if (!await finishStage({ term, record, config, id: "reproduce", label: "Reproduce", run: reproduce }, outside)) {
    return 3;
  }
  const { result } = data.stages.reproduce;
  if (result.answer.outcome === "done") {
    if (onlyTests(data) && !data.stages.fix && !data.review) {
      await writeFile(record.path("fix.patch"), await readFile(record.path("reproduce.patch")));
      data.stages.fix = asFix(result, data.stages.triage.result.answer);
      await record.save();
      await showReproduce(term, record, result);
    }
    if (!data.stages.fix?.result && !data.review) await showReproduce(term, record, result);
    return undefined;
  }
  term.say();
  term.title(`${data.key}  ${oneLine(data.title)}`);
  term.say(onlyTests(data) ? "The test could not be written.\n" : "The bug could not be reproduced.\n");
  term.field("Reason", result.answer.problem);
  term.block(result.answer.why);
  term.say();
  outside.waits?.();
  const choice = await term.ask(`${data.key}: give up this issue?`, { e: "give up", t: "try again", q: "decide later" },
    { what: { e: "The run ends, for the reason above. The issue does not change.",
      t: "Claude starts this step again from the beginning, which costs about as much again." } });
  if (choice === "e") {
    data.outcome = { state: "refused", by: "operator", late: true, reason: result.answer.problem };
  } else if (choice === "t") {
    delete data.stages.reproduce.result;
    if (!term.page) term.say("\nRun the same command to try again.");
  }
  await record.save();
  if (choice === "t" && term.page) return prove({ term, record, config }, outside);
  return choice === "e" ? 0 : 3;
}

/**
 * Has a high-risk change planned, as often as the operator sends the plan back. Resolves to the exit code when the run
 * goes no further, and to undefined once the fix can be written.
 */
async function agreeOnPlan({ term, record, config }, outside) {
  const { data } = record;
  while (mustPlan(data)) {
    if (!await finishStage({ term, record, config, id: "plan", label: "Plan", run: plan }, outside)) return 3;
    const { answer } = data.stages.plan.result;
    const risk = riskOf(data);
    const cannot = answer.outcome === "cannot" ? "No plan was found." : notTaken(risk.kinds);
    const screen = { ...planScreen(answer), details: planDetails(answer, risk) };
    await writePage(record, "plan.md", screen);
    showResult(term, record, { ...screen, files: [["Details", "plan.md"]],
      headline: cannot ?? `${isRisky(data) ? `High risk: ${risk.what.join(", and ") || risk.why.at(-1)}`
        : "Something new"}. Spent: ${spent(data)}.` });
    outside.waits?.();
    const choice = await term.ask(`${data.key}: ${cannot ? "what to do without a plan" : "approve this plan"}?`, {
      ...cannot ? {} : { a: "approve" }, s: "send back",
      // One that is published is ended on its pull request.
      ...data.publish?.url ? {} : { r: "stop here for good" }, q: "decide later" }, { view: "plan",
      what: { a: "Claude writes the fix as planned. You review it before anything goes out.",
        s: "You say what is wrong, and Claude makes another plan.",
        r: "The run ends, and you say why. The issue does not change." } });
    if (choice === "a") {
      data.plan = { ...data.plan, approved: { kinds: risk.kinds, by: data.operator, at: new Date().toISOString() } };
    } else if (choice === "s") {
      const wrong = await term.line("What is wrong with the plan? ", { cancel: true });
      if (!wrong) continue;
      data.plan = { ...data.plan, previous: answer, asked: [...data.plan?.asked ?? [], wrong] };
      delete data.stages.plan.result;
    } else if (choice === "r") {
      data.outcome = { state: "refused", by: "operator", late: true, reason: await term.line("Why? ") ?? "" };
    } else {
      if (!term.page) term.say("\nRun the same command when you want to answer.");
      return 3;
    }
    await record.save();
    if (choice === "r") return 0;
  }
  return undefined;
}

/**
 * Has another session review the fix, and sends it back with what it found, the nits too: the operator should not have
 * to ask for them. The last review the factory does by itself leaves what it finds to them. Code that was written
 * because of what the tester saw gets one more, when something important is wrong with it. Resolves to "sent",
 * "stopped", or "ready" for the operator.
 */
async function reviewAlone({ term, record, config }, outside) {
  const { data } = record;
  if (!await finishStage({ term, record, config, id: "review", label: "Review", run: critique }, outside)) {
    return "stopped";
  }
  const { added } = data.stages.review.result;
  const found = openFindings(data.reviewer.findings).filter(({ number }) => added.includes(number));
  if (found.length === 0) return "ready";
  const more = found.some(({ severity }) => severity === "important") ? data.pictured?.rounds ?? 0 : 0;
  if (data.reviewer.rounds >= config.stages.review.rounds + more) {
    for (const finding of found) finding.why = "Found in the last review before yours, so it was not sent back.";
    await record.save();
    return "ready";
  }
  term.step("Review: it found something to correct, so the fix goes back…");
  for (const finding of found) term.item(describeFinding(finding));
  data.review ??= { round: 1, comments: "" };
  await sendBack(record, await readFile(record.path("fix.patch")), { findings: found });
  return "sent";
}

/**
 * Has a green build that did not run the tests of the fix wait for one that does, as it proves nothing of the fix. When
 * there is none in time, the `branch` has that verdict, which the operator is told.
 */
async function waitForTests({ term, key, branch }, outside) {
  const { verdict } = branch;
  if (verdict.state === "green" && verdict.missing.length > 0) {
    branch.unrun = { verdict, since: branch.unrun?.since ?? outside.now() };
    Object.assign(branch, { skipped: verdict.build, verdict: { state: "pending" } });
  } else if (verdict.state === "green") delete branch.unrun;
  // The cause of a red one is not known yet.
  if (verdict.state === "red") return;
  if (!branch.unrun || outside.now() - branch.unrun.since <= BUILD_WAIT_MS) return;
  branch.verdict = branch.unrun.verdict;
  delete branch.unrun;
  await term.tell(`${key}: no build of ${branch.name} ran the tests of the fix in 48 hours`);
}

/** How long a functional test that could not run is left alone, unless another Docker image is known since. */
const AGAIN_MS = 24 * 3_600_000;

/**
 * Runs the functional tests of what else uses what the fix touches, and sends it back when it breaks one. Those that
 * ran with the same code are not run again, nor those that could not run a short time ago. That none can run never
 * stops the run: the operator is told. Resolves as reviewAlone() does.
 */
async function usesAlone({ term, record, config }, outside) {
  const { data } = record;
  const limits = config.stages.uses;
  const tests = limits ? testsOfUses(data, limits.most) : [];
  if (tests.length === 0) {
    delete data.stages.uses;
    await record.save();
    return "ready";
  }
  const folder = record.path("checkout");
  const patch = await readFile(record.path("fix.patch"));
  const changes = await outside.readChanges(folder, "HEAD", patch);
  const of = hash(await outside.commitOf(folder) + functionalContent(changes));
  const last = data.stages.uses?.result;
  const imagesNow = async () => hash(JSON.stringify([config.images, await outside.knownImages()]));
  const isRecent = last?.images === await imagesNow() && outside.now() - last.at < AGAIN_MS;
  const known = last?.of === of ? last.tests.filter(({ state }) => isRecent || state !== "notRun") : [];
  const isKnown = (test) => known.some((one) => idOf(one) === idOf(test));
  const left = tests.filter((test) => !isKnown(test));
  // A new try of those that could not run is not worth a question before the review, which tells that they did not.
  const isNew = last?.of !== of || left.some((test) => !last.tests.some((one) => idOf(one) === idOf(test)));
  if (left.length > 0 && (isNew || outside.isAgreed())) {
    delete data.stages.uses?.result;
    const run = async () => {
      term.step(`${data.key}  ${oneLine(data.title)}\nOther uses: preparing the sandbox…`);
      const ran = await outside.checkout(data.repository, folder)
        .then((url) => runUses({ term, record, config, folder, url, patch, changes, tests: left }, outside))
        .catch((error) => left.map((test) => ({ ...test, state: "notRun",
          text: `Functional test ${test.select} could not run here: ${error.message}` })));
      // The tests themselves can have added an image.
      return { of, images: await imagesNow(), at: outside.now(), tests: [...known, ...ran] };
    };
    if (!await finishStage({ term, record, config, id: "uses", label: "Other uses", run }, outside)) return "stopped";
  }
  settleOwn(data);
  await record.save();
  const broken = brokenUses(data);
  const { rounds = 0 } = data.stages.uses;
  if (broken.length === 0 || rounds >= limits.rounds) return "ready";
  term.step("Other uses: the fix breaks another feature, so it goes back…");
  data.stages.uses.rounds = rounds + 1;
  data.review ??= { round: 1, comments: "" };
  await sendBack(record, patch, { broken });
  return "sent";
}

/**
 * Starts the XWiki without the fix and the one with it in the sandbox `name`, and resolves to their version. What was
 * built is kept in the run until the released code of the fix changes, or what it is based on: building Platform takes
 * most of the time.
 */
export async function startBoth(name, { record, config, folder, patch }, outside) {
  const { repository } = record.data;
  const changes = await outside.readChanges(folder, "HEAD", patch);
  const file = `built-${hash(await outside.commitOf(folder) + releasedContent(changes)).slice(0, 12)}.tar`;
  const kept = (await readdir(record.folder)).filter((one) => /^built-.*\.tar$/.test(one));
  if (kept.includes(file)) return outside.startSites(name, patch, repository, { built: record.path(file) });
  const version = await outside.startSites(name, patch, repository, {
    large: isLarge(config, repository) ? await sitesModules(folder, changes) : undefined });
  await dropBuilt(record);
  // Without it, the next one builds again.
  await outside.keepBuilt(name, record.path("built.new"))
    .then(() => rename(record.path("built.new"), record.path(file))).catch(() => {});
  return version;
}

/** Removes what startBoth() kept in a run. */
async function dropBuilt({ folder }) {
  const kept = (await readdir(folder)).filter((file) => /^built[.-].*(tar|new)$/.test(file));
  await Promise.all(kept.map((file) => rm(join(folder, file), { force: true })));
}

/** What to build for the XWiki of a large repository, for startSites(). */
async function sitesModules(folder, changes) {
  const released = changes.filter(({ path }) => !isTest(path));
  const known = await readModules(folder);
  const modules = runningWith(modulesOf(released, poms(folder, changes), true), known);
  return { modules, packages: packagesFor(modules, known) };
}

/**
 * The Screenshots stage: the same page without the fix and with it. What goes wrong here never stops the run: the
 * operator is told, and decides without pictures.
 */
async function show({ term, record, config, of, visible }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const issue = JSON.parse(await readFile(record.path("issue.json"), "utf8"));
  const fixed = data.stages.fix.result.answer;
  const label = visible ? "Screenshots" : "Manual test";
  term.step(`${data.key}  ${oneLine(data.title)}\n${label}: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-show`;
  let result;
  try {
    result = await inSandbox(name, { record, config, folder, url }, async () => {
      term.step(`${label}: building and starting XWiki without the fix, and with it…`);
      const version = await startBoth(name, { record, config, folder, patch }, outside);
      // Those of the builds.
      await outside.takeRefusals(name);
      const looked = !visible ? { answer: NOTHING_TO_SHOW } : await stageSession({
        term, record, config, id: "show", label: "Screenshots", name, schema: SHOW_ANSWER, tools: READ_TOOLS,
        prompt: await showPrompt({ issue, fix: fixed, version, ...data.pictured }),
        check: async (answer) => {
          if (answer.outcome === "blocked") return undefined;
          const pictures = answer.outcome === "done" ? await outside.takePictures(name, allPicturesOf(answer.views))
            : {};
          const problem = problemWithViews(answer, pictures);
          if (problem) return { problem };
          await keepPictures(record.path("shots"), pictures);
          return undefined;
        },
      }, outside);
      // What goes back changes the fix: it is tried once it looks right.
      const back = looked.answer?.wrong?.some(({ cause }) => cause === "fix") && mayGoBack(data, config);
      if (!looked.stopped && config.stages.try) {
        if (back) putOff(data, { of, fix: hash(patch) });
        else {
          await tryFix({ term, record, config, name, of, fix: hash(patch), issue, sites: describeSites(version) },
            outside);
        }
      }
      return looked;
    }, outside);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (!result.stopped) {
    await writeFile(record.path(SHOWN), patch);
    return { ...result, of };
  }
  // A site that the operator did not answer about is not asked again.
  data.stages.show.pending = [];
  const failed = oneLine(result.stopped, 500);
  if (visible) return { failed, of: hash(patch) };
  data.stages.try = { attempts: 1, refusals: [], result: { failed, of, fix: hash(patch) } };
  return { answer: NOTHING_TO_SHOW, of };
}

const mayGoBack = ({ pictured }, { stages }) => (pictured?.rounds ?? 0) < stages.show.rounds;

/** Says that a fix was not tried, as what looks wrong in its pictures may change it. */
function putOff(data, { of, fix }) {
  const { attempts = 0, result: { answer, last = answer } = {} } = data.stages.try ?? {};
  data.stages.try = { attempts, refusals: [], result: { isPutOff: true, of, fix, last,
    failed: "It waits until nothing looks wrong in the screenshots." } };
}

/**
 * The Manual test stage, in the sandbox `name` where the two XWikis run. As for the pictures, what goes wrong here
 * never stops the run.
 */
async function tryFix({ term, record, config, name, of, fix, issue, sites }, outside) {
  const { data } = record;
  const { answer, last = answer } = data.stages.try?.result ?? {};
  const state = data.stages.try = { attempts: (data.stages.try?.attempts ?? 0) + 1, refusals: [] };
  const { told = [], replies = [] } = data.pictured ?? {};
  const earlier = last && { tried: last.checks, sawWrong: told, authorSays: replies };
  term.step(`${data.key}  ${oneLine(data.title)}\nManual test: preparing…`);
  let result;
  try {
    await outside.hideCode(name);
    result = await stageSession({
      term, record, config, id: "try", label: "Manual test", name, schema: TRY_ANSWER, tools: READ_TOOLS,
      prompt: await tryPrompt({ issue, fix: data.stages.fix.result.answer, expected: expectedOf(data), sites,
        earlier }),
      check: async (answer) => {
        const pictures = await outside.takePictures(name, picturesTried(answer));
        const problem = problemWithTry(answer, pictures, expectedOf(data));
        if (problem) return { problem };
        await keepPictures(record.path("tried"), pictures);
        return undefined;
      },
    }, outside);
  } catch (error) {
    result = { stopped: error.message };
  }
  term.goesOn?.();
  state.result = result.stopped ? { failed: oneLine(result.stopped, 500), of, fix } : { ...result, of };
  await record.save();
}

/**
 * Takes the pictures of the fix, when users may see it and there are none yet, and sends the fix back with what looks
 * wrong in them because of it. Resolves as reviewAlone() does.
 */
async function showAlone({ term, record, config }, outside) {
  const { data } = record;
  if (!await takeShots({ term, record, config }, outside)) return "stopped";
  const { wrong } = shown(data) ?? { wrong: [] };
  const { result } = data.stages.show ?? {};
  const pictured = data.pictured ??= { rounds: 0, told: [] };
  // One that is `sent` already is for a fix whose released files did not change since: its author says why.
  if (wrong.length === 0 || result.sent || !mayGoBack(data, config)) return "ready";
  term.step("Screenshots: something looks wrong with the fix, so it goes back…");
  for (const one of wrong) term.item(one);
  pictured.rounds += 1;
  pictured.told = wrong;
  delete pictured.replies;
  result.sent = true;
  data.review ??= { round: 1, comments: "" };
  await sendBack(record, await readFile(record.path("fix.patch")), { seen: wrong });
  return "sent";
}

const SHOWN = "shown.patch";

/** Has what was seen of the fix hold for `of`, its released files now, when only comments changed in them since. */
async function keepIfSame({ record: { data, path }, of, patch }, outside) {
  const { show: { result: seen } = {}, try: { result: tried } = {} } = data.stages;
  if (!seen || seen.failed || seen.of === of || tried?.failed || !existsSync(path(SHOWN))) return;
  const since = await outside.comparePatches(path("checkout"), "HEAD", await readFile(path(SHOWN)), patch,
    { whole: true }).catch(() => "");
  if (!since || !changesOnlyWords(since)) return;
  seen.of = of;
  if (tried) tried.of = of;
}

/** Takes the pictures of the fix, when users may see it and there are none yet. Resolves to false to go on later. */
async function takeShots({ term, record, config }, outside) {
  const { data } = record;
  const patch = await readFile(record.path("fix.patch"));
  const changes = await outside.readChanges(record.path("checkout"), "HEAD", patch);
  // Another test in the fix changes nothing in what users see.
  const of = hash(releasedContent(changes));
  await keepIfSame({ record, of, patch }, outside);
  const { of: last, failed, answer } = data.stages.show?.result ?? {};
  // What failed is tried again for any new fix. An answer without `wrong` comes from an older version of the factory.
  const { failed: untried, isPutOff, fix } = data.stages.try?.result ?? {};
  // The author of the fix can answer about its pictures without a change: it was still not tried.
  if (isPutOff ? failed : !untried || fix === hash(patch)) {
    if (failed ? last === hash(patch) : last === of && answer.wrong) return true;
  }
  if (data.stages.show) delete data.stages.show.result;
  const visible = mayShow(changes, data.stages.fix.result.answer);
  if (!visible && !(config.stages.try && mayTry(changes))) {
    delete data.stages.show;
    delete data.stages.try;
    await record.save();
    return true;
  }
  return finishStage({ term, record, config, id: "show", label: visible ? "Screenshots" : "Manual test",
    run: (given, world) => show({ ...given, of, visible }, world) }, outside);
}

/**
 * Has a session correct what the operator reads first, now that everything was checked. It is cheap, and what goes
 * wrong here stops nothing: they then read what it said before of the same fix, or what its author wrote. Resolves to
 * false when they stopped it.
 */
async function sumUp({ term, record, config }, outside) {
  const { data } = record;
  if (!config.stages.sum) return true;
  const { checks } = data.stages.fix.result.checked;
  const facts = sumFacts(data, { issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")),
    checks: [...checks, ...checksOfUses(data)] });
  const patch = await readFile(record.path("fix.patch"));
  const of = hash(JSON.stringify(facts) + patch);
  const ofPatch = hash(patch);
  if (data.stages.sum?.result?.of === of) return true;
  const { result: earlier, last = earlier?.answer } = data.stages.sum ?? {};
  // Its sentences are true of the same code: only what was found since can change them.
  if (earlier?.answer && !earlier.failed && earlier.ofPatch === ofPatch) facts.earlierSummary = earlier.answer;
  if (last) Object.assign(data.stages.sum, { result: undefined, last });
  else delete data.stages.sum?.result;
  const run = async () => {
    try {
      const folder = record.path("checkout");
      const url = await outside.checkout(data.repository, folder);
      const name = `factory-${data.key.toLowerCase()}-sum`;
      const { stopped, answer } = await inSandbox(name, { record, config, folder, url, small: true }, async () => {
        await outside.sendPatch(name, patch);
        return stageSession({ term, record, config, id: "sum", label: "Summary", name, prompt: await sumPrompt(facts),
          schema: SUM_ANSWER, tools: READ_TOOLS, check: (given) => {
            const problem = problemWithSum(given);
            return problem && { problem };
          } }, outside);
      }, outside);
      return stopped ? { of, failed: oneLine(stopped, 500), answer: last } : { of, ofPatch, answer };
    } catch (error) {
      return { of, failed: oneLine(error.message, 500), answer: last };
    }
  };
  const done = await finishStage({ term, record, config, id: "sum", label: "Summary", run },
    { ...outside, works() {} });
  // A site that it was refused is not worth a question.
  data.stages.sum.pending = [];
  const { result: now } = data.stages.sum;
  if (now) delete data.stages.sum.last;
  const seen = [data.talk?.looked, data.talk?.byItself]
    .find((one) => one?.at && !one.cut && one.round === data.review?.round);
  if (now?.failed && now.answer && seen) {
    // The text is older than the check: the page then says that Claude looked, and does not offer it again.
    now.answer = { ...now.answer, checkable: false };
    data.talk.looked = seen;
  }
  await record.save();
  return done;
}

/**
 * Has what the last reader found to correct corrected before the operator sees the fix, once until they ask for
 * something else. Resolves to whether it goes back.
 */
async function correctFirst({ term, record }, outside) {
  const { data } = record;
  const { decision, why } = adviceOf(data) ?? {};
  if (decision !== "correct" || data.review?.advised || !outside.isAgreed()) return false;
  data.review ??= { round: 1, comments: "" };
  data.review.advised = why;
  term.step("Summary: something must be corrected first, so the fix goes back…");
  await sendBack(record, await readFile(record.path("fix.patch")), { advised: [why] });
  return true;
}

/**
 * Has Claude check, once for each issue, what the summary says that nobody checked, when a session can. Resolves to
 * "sent" when the fix is wrong there, and goes back. The summary is written again otherwise, unless Claude could not
 * answer, which stops nothing. A factory started again leaves it to the operator, who has a button for it.
 */
async function checkLeft(all, outside) {
  const { term, record } = all;
  const { data } = record;
  const { notChecked = [], checkable } = data.stages.sum?.result?.answer ?? {};
  if (!checkable || notChecked.length === 0 || data.talk?.byItself || data.talk?.looked
    || !outside.isAgreed()) return "ready";
  data.review ??= { round: 1, comments: "" };
  const answered = await discuss(all, { message: checkThem(notChecked), comments: "", edits: "", by: "factory",
    check: true }, outside);
  term.goesOn?.();
  if (answered === "later") return "stopped";
  const { talk, review } = data;
  talk.byItself = answered ? { at: talk.said.length - 1, round: review.round, cut: answered === "cut" } : {};
  const last = answered ? talk.proposed : [];
  if (last.length > 0) {
    term.step("Discussion: something is wrong with the fix, so it goes back…");
    await sendBack(record, await readFile(record.path("fix.patch")), { last });
    return "sent";
  }
  await record.save();
  return !answered || await sumUp(all, outside) ? "ready" : "stopped";
}

/** The session that writes the texts of the commit and of the pull request, with the fix at hand. */
async function compose({ term, record, config }, outside) {
  const { data } = record;
  const { key, title } = data;
  const folder = record.path("checkout");
  const source = await outside.checkout(record.data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const { fix: { result: { checked } }, reproduce } = data.stages;
  const { effect, change } = toldOf(data);
  // This is public: what the operator is warned of since is for them alone.
  const answer = { ...data.stages.fix.result.answer, effect, change };
  const log = await authorLog(record);
  const changes = await outside.readChanges(folder, "HEAD", patch);
  const url = data.publish?.url ?? data.taken?.url;
  const views = shown(data)?.views ?? [];
  const { type, affects } = JSON.parse(await readFile(record.path("issue.json"), "utf8"));
  const model = modelName(log);
  const branches = await outside.readBranches({ checkout: folder });
  const prompt = await publishPrompt({ key, title, type, affects, branches, url, alsoSolves: data.also,
    fix: { ...answer, functionalTests: [...answer.functionalTests, ...passedUses(data)] },
    checks: [...checked.checks, ...checksOfUses(data)],
    commitDoes: (url && data.respond?.done) || [answer.change], proof: reproduce.result.answer.tests,
    modules: modulesOf(changes, poms(folder, changes), isLarge(config, data.repository)),
    testModules: testModulesOf(changes, poms(folder, changes)),
    alone: isLarge(config, data.repository), model, views,
    tried: shown(data)?.tried?.checks, ...await mistakeOf(record) });
  term.step(`${key}  ${oneLine(title)}\nPublish: preparing the sandbox…`);
  const name = `factory-${key.toLowerCase()}-publish`;
  return inSandbox(name, { record, config, folder, url: source, small: true }, async () => {
    await outside.sendPatch(name, patch);
    const result = await stageSession({
      term, record, config, id: "publish", label: "Publish", name, prompt, schema: PUBLISH_ANSWER, tools: READ_TOOLS,
      check: (texts) => {
        const problem = problemWithTexts(texts, { key, title, model, url, pictures: picturesOf(views) });
        return problem && { problem };
      },
    }, outside);
    return result.stopped ? result : { ...result, of: hash(patch), told: toldId(data) };
  }, outside);
}

/** Tells what is said of a fix, and shown of it, from what was before its Summary and its last pictures. */
const toldId = (data) => {
  const { effect, change } = toldOf(data);
  return hash(JSON.stringify([effect, change, ...picturesOf(shown(data)?.views ?? [])]));
};

/**
 * Writes the texts, unless they are there for this fix already, and for what the operator reads of it. Those that they
 * edited are kept. Resolves to false when the session did not finish.
 */
async function writeUp({ term, record, config }, outside) {
  const { data } = record;
  const fixId = hash(await readFile(record.path("fix.patch")));
  const told = toldId(data);
  const written = data.stages.publish?.result;
  // What the operator agreed to merge goes out with the texts that they read.
  if (data.publish?.fix === fixId && (data.publish.url || data.publish.told === told || mayMerge(data)
    || await isEdited(record, written?.answer))) return true;
  if (written?.of !== fixId || written.told !== told) delete data.stages.publish?.result;
  // As the summary, it only reads, and the operator waits for it.
  if (!await finishStage({ term, record, config, id: "publish", label: "Publish", run: compose },
    { ...outside, works() {} })) return false;
  await writeTexts(record, data.stages.publish.result.answer, fixId, told);
  return true;
}

/**
 * Publishes the approved fix, once the operator agrees to the texts. Resolves to "sent", "later", "back", "over" when
 * the pull request that it took over is not open any more, or "conflict" when it no longer merges into the main branch.
 */
async function publish({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const fix = await readFile(record.path("fix.patch"));
  if (hash(fix) !== data.review.approved.fix) throw new Error("fix.patch is not what you approved: review it again");
  if (data.publish?.url && !isUnsent(data)) {
    await writeReplies(record);
    const { easy } = data.respond ?? {};
    if (easy && !easy.sent) {
      easy.sent = await readReplies(record);
      await record.save();
    }
    if (!await writeUp({ term, record, config }, outside)) return "later";
    return askPublish({ term, record, repository, agreed: maySend(data) || Boolean(easy),
      // Hours can pass before the operator answers. One that cannot be read is tried all the same.
      refuse: async () => await outside.isOpen(data.publish.url).catch(() => true) ? undefined
        : "The pull request was merged or closed." }, outside);
  }
  term.step("Publish: checking that nothing changed since…");
  // Days can pass before the operator answers.
  const { issue, refusal } = await readFacts({ record }, outside);
  if (refusal) {
    term.say(`\nIt cannot be published now. ${refusal}`);
    return "later";
  }
  if (data.title !== issue.title) {
    data.title = issue.title;
    if (maySend(data)) {
      // The operator agreed to texts with another title.
      delete data.review.approved.merge;
      delete data.review.approved.send;
      delete data.publish.fix;
      delete data.stages.publish.result;
      await record.save();
    }
  }
  await assign({ term, record }, outside);
  const agreed = maySend(data);
  if (await correctFields({ term, record, agreed }, outside) === 3) return "later";
  const wrong = data.taken && await adopt(record, { fix, fixId: hash(fix) }, outside);
  if (wrong === "over") {
    data.outcome = { state: "refused", by: "factory", late: true,
      reason: "The pull request was merged or closed before the factory sent what it added." };
    // The issue stays theirs, as the pull request is.
    delete data.assigned;
    await record.save();
    term.say(`\n${data.outcome.reason}`);
    return "over";
  }
  if (wrong) {
    term.say(`\nIt cannot be published now. ${wrong}`);
    return "later";
  }
  if (isPublished(data)) return "sent";
  if (!await writeUp({ term, record, config }, outside)) return "later";
  return askPublish({ term, record, repository, agreed,
    refuse: async () => data.taken && !await outside.isOpen(data.publish.url).catch(() => true)
      ? "The pull request was merged or closed." : (await readFacts({ record }, outside)).refusal }, outside);
}

/** Whether an item needs the main branch as it is now. */
const isOfMain = ({ kind }) => kind === "conflict" || kind === "main";

/**
 * Moves the fix to the main branch as it is now, and sends it back to the Fix stage to solve the conflicts, along with
 * the other `items`. The checkout itself moves when that stage starts, so that a run stopped in between goes on.
 */
async function sendToMain({ term, record, items, more }, outside) {
  const { data } = record;
  const { review } = data;
  term.step("Merging the main branch into the fix…");
  const fix = await readFile(record.path("fix.patch"));
  const { onto, patches: [patch, proof], ...found } = await outside.mergeIntoMain({ checkout: record.path("checkout"),
    patches: [fix, await readFile(record.path("reproduce.patch"))] });
  const file = `review-${review.round}-proof.patch`;
  await writeFile(record.path(file), proof);
  // The operator's copy still holds the fix as it was.
  review.operatorPatch = `review-${review.round}-before.patch`;
  await writeFile(record.path(review.operatorPatch), fix);
  // What the reviewer reads next is compared with a fix for the same main branch.
  if (data.reviewer?.last) data.reviewer.last = `review-${review.round}.patch`;
  await sendBack(record, patch, { more, onto: { commit: onto, proof: file },
    items: items.map((item) => isOfMain(item) ? { ...item, ...conflictText(found) } : item) },
    { asNew: true });
}

/** The session that judges what came up on the pull request, with the fix at hand. */
async function judge({ term, record, config }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const { answer: { change, effect, approach } } = data.stages.fix.result;
  const items = data.respond.items.filter(({ decision }) => !decision);
  // Without it, the tracker itself refuses what is wrong in an issue to create.
  const project = await outside.readProject(data.key.split("-")[0]).catch(() => undefined);
  const prompt = await respondPrompt({
    issue: JSON.parse(await readFile(record.path("issue.json"), "utf8")), fix: { change, effect, approach },
    items: items.map(({ id, thread, allowed, ...item }) => item), project,
  });
  term.step(`${data.key}  ${oneLine(data.title)}\nRespond: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-respond`;
  return inSandbox(name, { record, config, folder, url }, async () => {
    await outside.sendPatch(name, patch);
    return stageSession({
      term, record, config, id: "respond", label: "Respond", name, prompt, schema: RESPOND_ANSWER, tools: READ_TOOLS,
      check: async (answer) => {
        const problem = answer.outcome !== "done" ? undefined : problemWithAnswer(answer, items)
          ?? await problemWithProposed(answer.items.flatMap(({ issues = [] }) => issues),
            { key: data.key, own: project, read: outside.readProject });
        return problem && { problem };
      },
    }, outside);
  }, outside);
}

/**
 * Decides what to do about the items that wait, and does it, up to the Fix stage. Resolves to "fix" when the fix goes
 * back, to "done", or to "later".
 */
async function respond({ term, record, config }, outside) {
  const { data } = record;
  const { respond: state, review } = data;
  const keepFromMerging = async () => {
    // With someone else's review, the merge waits for their approval of what comes out of it.
    if (!mayMerge(data) || data.asked) return;
    // They agreed to the merge without knowing this.
    setMerge(data, false);
    await record.save();
    await term.tell(`${data.key}: something new came up on the pull request, so it is not merged by itself`);
  };
  const asked = state.items.filter(({ kind, allowed, outsider }) => kind === "comment" && !allowed && outsider);
  if (asked.length > 0) await keepFromMerging();
  // What the person asked for a review writes is never ignored without the operator, even if they cannot commit.
  const strangers = await askStrangers({ term, key: data.key, repository: data.repository, comments: state.muted
    ? asked.filter(({ author }) => author.toLowerCase() === data.asked?.login.toLowerCase()) : asked });
  if (!strangers) return "later";
  if (strangers.mute) state.muted = true;
  const kept = state.items.filter((item) => !asked.includes(item) || strangers.kept.includes(item));
  const ignored = state.items.filter((item) => !kept.includes(item));
  keepHandled(state, ignored);
  state.items = kept.map((item) => ({ ...item, allowed: true }));
  if (kept.length === 0) delete state.items;
  await record.save();
  if (kept.length === 0) return "done";
  // Without anyone asked, what came up already took back the merge.
  const after = mayMerge(data) && data.asked && `once ${data.asked.login} approved it and its checks pass`;
  if (state.items.some(({ decision }) => !decision)) {
    // Each reading costs a session, even when it changes nothing.
    const read = state.rounds.read ?? 0;
    if (read >= config.stages.respond.rounds.read && state.askedAt !== read) {
      await keepFromMerging();
      const choice = await askToRead({ term, key: data.key, items: state.items, read, after });
      if (choice === "later") return "later";
      if (choice === "leave" || choice === "hold") {
        if (choice === "hold") setMerge(data, false);
        keepHandled(state, state.items);
        delete state.items;
        await record.save();
        return "done";
      }
      // A session that stops midway goes on without asking again.
      state.askedAt = read;
      await record.save();
    }
    if (!await finishStage({ term, record, config, id: "respond", label: "Respond", run: judge }, outside)) {
      return "later";
    }
    const { answer } = data.stages.respond.result;
    state.items = state.items.map((item) => ({ ...item,
      ...answer.items.find(({ number }) => number === item.number && !item.decision) }));
    delete data.stages.respond.result;
    state.rounds.read = (state.rounds.read ?? 0) + 1;
    await record.save();
  }
  let decided = { items: state.items };
  delete state.easy;
  const nothing = state.items.every(needsNothing);
  if (!nothing) {
    await keepFromMerging();
    const kinds = [...new Set(state.items.filter(({ decision }) => decision === "fix").map(({ kind }) => kind))];
    const caps = config.stages.respond.rounds;
    const tooMany = kinds.some((kind) => (state.rounds[kind] ?? 0) >= caps[kind])
      && "The fix was already corrected as often as the factory does by itself.";
    // A correction needs no answer now: the operator reviews it before it goes out.
    if (!tooMany && isEasy(config, state.items)) state.easy = agreedTo(data);
    else if (tooMany || state.items.some(({ decision }) => decision !== "fix")) {
      decided = await askItems({ term, key: data.key, items: state.items, tooMany, after });
    }
  }
  if (!decided) return "later";
  const { items, more, hold, first } = decided;
  if (first && !await solveFirst({ term, record, config, issue: first }, outside)) return "later";
  // What they are not asked about, they are told.
  if ((nothing || state.easy) && items.some(({ kind }) => kind === "check")) {
    await term.tell(`${data.key}: a check of the pull request is red, but not because of the fix`);
  }
  const [remark] = nothing && mayMerge(data) ? items.filter(({ kind }) => kind === "comment") : [];
  if (remark) {
    await term.tell(`${data.key}: the pull request is still merged by itself, as nothing is to do about what `
      + `${remark.author} wrote: ${oneLine(remark.body, 200)}`);
  }
  if (hold) setMerge(data, false);
  const toFix = items.filter(({ decision }) => decision === "fix");
  state.replies = items.filter(({ kind, reply, decision }) => kind === "comment" && (reply || decision === "fix"))
    .map(({ number, decision, reply, id, author, body, thread }) =>
      ({ number, fixed: decision === "fix", draft: reply ?? "", comment: { id, author, body, thread } }));
  // Kept for the lessons, without the words of anyone who cannot commit, nor of a session that read them.
  state.corrected = [...state.corrected ?? [], ...toFix.filter((item) => !isOfMain(item) && !item.outsider)
    .map(({ kind, title, body, url }) => ({ kind, title, body, url }))];
  keepHandled(state, items);
  state.last = items.map(({ number, kind, title, url, decision, why, evidence }) =>
    ({ number, kind, title, url, decision, why, evidence }));
  delete state.items;
  delete state.done;
  if (toFix.length === 0) {
    await record.save();
    return "done";
  }
  state.silences = [...state.silences ?? [], ...toFix.flatMap(({ silences = [] }) => silences)];
  for (const kind of new Set(toFix.map((item) => item.kind))) state.rounds[kind] = (state.rounds[kind] ?? 0) + 1;
  state.correcting = true;
  if (more) review.asked = [...review.asked ?? [], { comments: "", edits: "", more: `On the pull request: ${more}` }];
  if (toFix.some(isOfMain)) {
    await sendToMain({ term, record, items: toFix, more }, outside);
    return "fix";
  }
  await sendBack(record, await readFile(record.path("fix.patch")), { items: toFix, more }, { asNew: true });
  // The operator's copy holds this fix: nothing in it is unsent.
  review.operatorPatch = review.sentPatch;
  if (state.easy) Object.assign(state.easy, { from: review.sentPatch, round: review.round });
  await record.save();
  return "fix";
}

/**
 * Whether the correction goes out without the operator, which it is then approved for. Otherwise `respond.asks` keeps
 * why, for the page.
 */
async function sendsAlone({ term, record, config }, look, outside) {
  const { data } = record;
  const { easy } = data.respond ?? {};
  if (!easy?.from) return false;
  const fix = await readFile(record.path("fix.patch"));
  const before = await readFile(record.path(easy.from));
  const patch = await outside.comparePatches(record.path("checkout"), "HEAD", before, fix);
  const why = whyAsk(config, data, { patch, look, agreed: easy, advice: adviceOf(data) });
  if (why.length > 0) {
    delete data.respond.easy;
    data.respond.asks = { fix: hash(fix), why };
    await record.save();
    return false;
  }
  term.step("The correction is small and needs no decision, so it goes out without asking you…");
  data.review.approved = { at: new Date(outside.now()).toISOString(), fix: hash(fix), byItself: true };
  await record.save();
  return true;
}

/**
 * Creates the `issue` of what a check found in older code, once the operator agrees to its text, and has the factory
 * work on it. The pull request then waits for it. Resolves to false when they decide later.
 */
async function solveFirst({ term, record, config, issue }, outside) {
  const { data } = record;
  const talk = data.talk ??= { said: [], toApply: [], issues: [] };
  const known = talk.created?.length ?? 0;
  const { issues: others, edited } = talk;
  talk.issues = [issue, ...others];
  await createProposed({ term, record, config, back: "decide later" }, outside);
  const created = talk.created?.[known];
  // The operator's text is there again the next time.
  if (!created) Object.assign(issue, talk.issues[0]);
  Object.assign(talk, { issues: others, edited });
  if (created) data.first = created;
  await record.save();
  if (!created) return false;
  const { key } = created;
  const problem = await outside.begin?.(key);
  if (outside.begin && !problem) term.say(`The factory works on ${key}. This pull request waits for it.`);
  else term.say(`This pull request waits for ${key}, which you still have to start. ${problem ?? ""}`.trim());
  return true;
}

/** Tells the operator what went out in their name without asking them, which the page keeps. */
async function tellSent({ term, record }, sent) {
  const { data } = record;
  const { respond: state, publish: { url } } = data;
  delete state.easy;
  state.last = state.last.map((item) => ({ ...item, sent: sent[item.number] }));
  await record.save();
  await term.tell(`${data.key}: Claude answered a comment on ${url} by itself. The page shows what it sent`);
}

/** Whether the run took over the pull request, and sent nothing to it yet. */
const isUnsent = ({ taken, publish }) => Boolean(taken) && !publish.sent;

/** Whether the approved fix is on the pull request: `publish.fix` is an older one until the texts are written. */
const isPublished = ({ publish, review }) => Boolean(publish?.url) && publish.sent === publish.fix
  && review.approved.fix === publish.sent;

/** Whether the pull request was merged or closed before its correction was sent, which is then given up. */
async function endedMeanwhile({ term, record }, outside) {
  const { data } = record;
  if (!data.publish?.url || (data.review?.approved && isPublished(data))) return false;
  // One that cannot be read now is read again before anything is sent.
  if (await outside.isOpen(data.publish.url).catch(() => true)) return false;
  if (isUnsent(data)) {
    // What was merged is not what the factory has: it knows nothing of its tests.
    const { answer } = data.stages.fix.result;
    data.stages.fix.result = { answer: { ...answer, proof: [], guards: [], functionalTests: [],
      change: `What is in ${data.publish.url}: the factory did not send what it had added.` },
    checked: { checks: [] } };
    data.stages.reproduce.result.answer.tests = [];
  }
  // What follows the merge is about the fix that was sent.
  const { fix, sum, reproduce } = data.publish.about ?? {};
  // The correction can have another proof.
  if (reproduce) data.stages.reproduce.result = reproduce;
  if (fix) data.stages.fix.result = fix;
  // One that an older version of the factory sent.
  else data.stages.fix.result ??= { answer: data.review.previous, checked: { checks: [] } };
  if (sum) data.stages.sum = sum;
  else if (fix) delete data.stages.sum;
  if (existsSync(record.path("sent.patch"))) {
    await writeFile(record.path("fix.patch"), await readFile(record.path("sent.patch")));
  }
  // The comments that the correction was for, and those that no answer went to, are read again after the merge.
  const { respond } = data;
  const lost = (respond?.replies ?? []).map(({ comment }) => comment.id);
  if (lost.length > 0) {
    respond.handled = respond.handled.filter((id) => !lost.includes(id));
    respond.replies = [];
  }
  await record.save();
  term.say("\nThe pull request was merged or closed meanwhile: the correction is not sent.");
  await term.tell(`${data.key}: the pull request was merged or closed before its correction was sent`);
  return true;
}

/**
 * The Fix stage, its checks and its reviews, as often as it is sent back, then its publication and what comes up on
 * the pull request. Resolves to the exit code, or to undefined when there is nothing to do but watch it.
 */
async function repair({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const later = () => {
    if (!term.page) term.say("\nRun the same command when you want to answer.");
    return 3;
  };
  for (;;) {
    if (data.respond?.items && await respond({ term, record, config }, outside) === "later") return later();
    if (await endedMeanwhile({ term, record }, outside)) return undefined;
    const stopped = await agreeOnPlan({ term, record, config }, outside);
    if (stopped !== undefined) return stopped;
    if (!await finishStage({ term, record, config, id: "fix", label: "Fix", run: fix }, outside)) {
      if (mustPlan(data)) continue;
      return 3;
    }
    keepAnswers(data.respond, data.stages.fix.result.answer);
    // The reviewer can send the fix back before the next pictures, and the author then answers something else.
    if (data.pictured) data.pictured.replies ??= data.stages.fix.result.answer.replies;
    await record.save();
    if (!data.review?.approved) {
      let verdict = await reviewAlone({ term, record, config }, outside);
      if (verdict === "ready") verdict = await usesAlone({ term, record, config }, outside);
      if (verdict === "ready") verdict = await showAlone({ term, record, config }, outside);
      if (verdict === "stopped") return 3;
      if (verdict === "sent") continue;
      if (!await sumUp({ term, record, config }, outside)) return 3;
      if (await correctFirst({ term, record }, outside)) continue;
      verdict = await checkLeft({ term, record, config }, outside);
      if (verdict === "stopped") return 3;
      if (verdict === "sent") continue;
    }
    if (data.review?.approved && isPublished(data)) {
      // All that the operator asked for until now is out. What comes later can be lost to a merge.
      data.publish.answered = data.review.asked?.length ?? 0;
      await record.save();
      const easy = data.respond?.easy;
      if (data.respond?.replies?.length > 0) {
        await writeReplies(record);
        if (easy) easy.sent ??= await readReplies(record);
        if (await askReplies({ term, record, repository, agreed: Boolean(easy) }, outside) === "later") return later();
      }
      if (easy) await tellSent({ term, record }, easy.sent ?? {});
      return undefined;
    }
    let decision = "approved";
    if (!data.review?.approved) {
      const changes = await outside.readChanges(record.path("checkout"), "HEAD",
        await readFile(record.path("fix.patch")));
      data.lines = codeSize(changes);
      if (config.oneDecision) {
        if (await sendsAlone({ term, record, config }, whyLook(config, data, changes), outside)) continue;
        const { asks } = data.respond ?? {};
        const more = asks?.fix === hash(await readFile(record.path("fix.patch"))) ? asks.why : [];
        data.look = [...new Set([...whyLook(config, data, changes), ...more])];
      }
      await record.save();
      const texts = Boolean(config.oneDecision);
      if (texts && !await writeUp({ term, record, config }, outside)) return 3;
      await showFix(term, record, { ...data.stages.fix.result, answer: toldOf(data) });
      const stopLooking = followHold(record, config.forum, outside, (why) => term.tell(`${data.key}: ${why}`));
      decision = await reviewFix({ term, record, texts: texts && await readTexts(record),
        usual: data.look?.length === 0,
        discuss: (said) => discuss({ term, record, config }, said, outside),
        create: () => createProposed({ term, record, config }, outside),
        prepared: { edit: () => editPost({ term, record }, outside), take: () => takeOthers({ term, record }, outside),
          all: () => sendPrepared({ term, record }, outside) },
        choose: () => chooseReviewer({ term, key: data.key, repository, changes, open: Boolean(data.publish?.url) },
          outside) }, outside).finally(stopLooking);
    }
    // A fix that the comments did not change has nothing to send but its replies.
    if (decision === "approved" && hash(await readFile(record.path("fix.patch"))) === data.publish?.sent) {
      data.publish.fix = data.publish.sent;
      if (data.asked?.merge) data.review.approved.merge = true;
      continue;
    }
    if (decision === "approved") {
      if (await endedMeanwhile({ term, record }, outside)) return undefined;
      decision = await publish({ term, record, config }, outside);
      if (decision === "conflict") {
        await term.tell(`${data.key}: the main branch changed, and the fix conflicts with it. The factory solves it, `
          + "then shows it to you again");
        await sendToMain({ term, record, items: [{ number: 1, ...conflictItem({ base: "the main branch" }) }] },
          outside);
        continue;
      }
      if (decision === "back") {
        delete data.review.approved;
        // Nobody was asked yet: the operator chooses again.
        if (!data.publish?.url) delete data.asked;
        await record.save();
      }
    }
    if (decision === "over") return 0;
    if (decision === "later") return await endedMeanwhile({ term, record }, outside) ? undefined : later();
  }
}

const WATCHED = {
  none: "Watching the pull request: no automated check has started yet…",
  pending: "Watching the pull request: its automated checks are running…",
  green: "Watching the pull request: its checks pass. It waits for a review or the merge…",
  red: "Watching the pull request: a check is red, and you decided what to do about it…",
};
const CHECKED = { none: "No automated check has started yet.", pending: "Its automated checks are running.",
  green: "Its checks pass.", red: "A check is red." };
const TO_MERGE = {
  ...WATCHED,
  pending: "Watching the pull request: its automated checks are running. It is merged once they pass…",
  green: "Watching the pull request: it is merged once ci.xwiki.org has built it…",
};

/** Whether the factory does the merge, now and after a correction that its reviewer asks for. */
const setMerge = ({ review, asked }, merge) => {
  review.approved.merge = merge;
  if (asked) asked.merge = merge;
};

/**
 * Has the person that the operator chose review the last commit `head` of the `pull` request, and tells the operator
 * what they must know: once for each answer that is not an approval, and when none came for long. Resolves to what the
 * page says of it; undefined once that commit is approved, or when nobody is asked.
 */
async function followReview({ term, record, config, repository, number, head, pull }, outside) {
  const { data } = record;
  const { asked, key } = data;
  if (!asked) return undefined;
  const tell = async (what, text) => {
    if (asked.told === what) return;
    asked.told = what;
    await record.save();
    await term.tell(`${key}: ${text}`);
  };
  // The issue does not count as under way meanwhile.
  const waitsForThem = async (waits) => {
    if (Boolean(asked.waits) === waits) return;
    asked.waits = waits;
    await record.save();
  };
  let at = answerOf(asked, pull);
  if (at === "approved") {
    await waitsForThem(false);
    return undefined;
  }
  if (asked.commit !== head) {
    try {
      // They see a new commit without being asked again when they had not answered yet.
      if (at !== "waiting" || !asked.at) {
        asked.at = await outside.askReview({ repository, number, login: asked.login });
        delete asked.told;
      }
    } catch ({ message }) {
      await tell("failed", `${asked.login} could not be asked for a review: ${oneLine(message)}`);
      return `${asked.login} could not be asked for a review, trying again… (${oneLine(message)})`;
    }
    asked.commit = head;
    asked.since = outside.now();
    await record.save();
    at = "waiting";
  }
  // GitHub can show the request a moment later.
  if (at === "removed" && outside.now() - asked.since < LATE_MS) at = "waiting";
  const text = ANSWERS[at](asked);
  await waitsForThem(at === "waiting");
  if (at !== "waiting") await tell(at, `${text}. The pull request is not merged without their approval`);
  else if (outside.now() - Date.parse(asked.at) > config.askedReview.days * 86_400_000) await tell("late", text);
  return text;
}

/**
 * Has the operator say what the answers on the forum change, when Claude does not find that they change nothing.
 * Resolves to whether they did.
 */
async function askObjections({ term, record, config }, outside) {
  const { data } = record;
  const { forum } = data;
  const count = objections(forum).length;
  const planned = outside.now() < Date.parse(forum.waits.until) && day(forum.waits.until);
  term.say(`\n${forum.url}`);
  const choice = await term.ask(`${data.key}: ${count === 1 ? "an answer" : `${count} answers`} on the forum `
    + `need${count === 1 ? "s" : ""} you. Can the fix be merged?`, {
    ...planned ? { k: `yes, from ${planned}`, y: "yes, now" }
    : { y: "yes, it can be merged" }, w: "no, wait for more answers", q: "decide later" },
  { view: "respond", why: forum.judged?.said,
    what: { k: "These answers change nothing: the fix waits for that day, as you told the forum.",
      y: mayMerge(data) ? "The factory merges it once its checks pass." : "Nothing holds the merge any more.",
      w: `The factory does not merge it, until someone else answers or ${config.forum.days} days have passed, `
        + "and never before the day that you gave." } });
  if (choice === "y") delete forum.holds;
  if (choice === "k") goOnAsPlanned(forum);
  if (choice === "w") waitLonger(forum, config.forum.days, outside.now());
  await record.save();
  return ["k", "y", "w"].includes(choice);
}

/** Merges what the operator approved. Resolves to "merged", or to "again" or "later", as they want, when it fails. */
async function merge({ term, record, repository, number, commit }, outside) {
  const { data } = record;
  const { url } = data.publish;
  term.step("Merging the pull request: its checks pass…");
  let problem;
  try {
    await outside.mergePullRequest({ repository, number, commit });
    return "merged";
  } catch (error) {
    problem = error.message;
  }
  // The merge itself can have worked, or someone else did it.
  const now = await outside.readPullRequest({ repository, number }).catch(() => undefined);
  if (now && now.state !== "open") return "merged";
  term.say(`\nIt could not be merged: ${oneLine(problem)}\n${url}`);
  const choice = await term.ask(`${data.key}: the merge failed. What now?`,
    { t: "try again", y: "leave the merge to me", q: "decide later" }, { view: "respond",
      what: { t: "The factory asks GitHub to merge it once more.",
        y: "You merge it on GitHub. The factory sees it, and goes on with what follows the merge." } });
  if (choice === "y") {
    setMerge(data, false);
    await record.save();
  }
  return choice === "y" || choice === "t" ? "again" : "later";
}

/**
 * Watches the pull request until something new happens there. Resolves to undefined when the run has work, or to the
 * exit code when the pull request is closed or the operator stops watching.
 */
async function watch({ term, record, config }, outside) {
  const { data } = record;
  const repository = data.repository;
  const { publish: published } = data;
  const number = numberOf(published.url);
  const state = data.respond ??= { handled: [], rounds: {} };
  delete state.stopped;
  await finishPublishing({ term, record }, outside);
  let shown;
  let merged;
  let unread = 0;
  // A text that differs each time, such as an error with the number of its request, needs a `topic` to be shown once.
  const show = async (text, tell, topic = text) => {
    if (topic === shown) return;
    shown = topic;
    term.step(text);
    if (tell) await term.tell(`${data.key}: ${tell}`);
  };
  let lateSince;
  let lookedAt;
  for (;;) {
    if (data.forum?.holds && !(outside.now() - lookedAt < config.forum.everyMinutes * 60_000)) {
      lookedAt = outside.now();
      if (await lookAtHold(data, config.forum, outside)) await record.save();
    }
    let pull;
    let wait = WATCH_MS;
    try {
      pull = await outside.readPullRequest({ repository, number });
    } catch (error) {
      if (/rate limit/i.test(error.message)) {
        wait = LIMITED_MS;
        await show("Watching the pull request: your GitHub account made too many requests, trying again every "
          + `${LIMITED_MS / 60_000} minutes…`);
      } else {
        await show(`Watching the pull request: it could not be read, trying again… (${oneLine(error.message)})`,
          undefined, "unread");
      }
    }
    if (pull) {
      const { state: at, head, checks, comments, base } = pull;
      state.pull = { state: at, checks };
      await record.save();
      if (at !== "open") {
        published.ended = at;
        if (at === "merged") {
          const mine = published.commits.at(-1);
          data.after = { merge: pull.merge, branches: [], failures: [],
            others: head === mine ? undefined : `${published.url}/files/${mine}..${head}` };
        }
        await record.save();
        term.say(`\nThe pull request is ${at}: ${published.url}`);
        return at === "merged" ? closeOut({ term, record, config }, outside) : 0;
      }
      // GitHub can still give the commit before the one that was just sent.
      const behind = published.commits.slice(0, -1).includes(head);
      lateSince = behind ? lateSince ?? outside.now() : undefined;
      const late = behind && outside.now() - lateSince < LATE_MS;
      if (!late && head !== published.commits.at(-1)) {
        term.say(`\nSomeone else changed the branch of ${published.url}. The factory leaves it to you from here.`);
        await term.tell(`${data.key}: someone else changed the branch of the pull request`);
        return 3;
      }
      const news = late ? { red: [], comments: [] } : findNews({ checks, comments }, state);
      const id = `conflict-${head}`;
      // GitHub can be late: only git says whether there is one now.
      const conflicts = !late && pull.conflict && !state.handled.includes(id)
        && (await outside.checkBase({ checkout: record.path("checkout"), commit: head })
          .catch(({ message }) => show(`Watching the pull request: the main branch could not be read (${
            oneLine(message)})`, undefined, "unread")))?.problem;
      const conflict = conflicts ? [conflictItem({ id, base })] : [];
      if (news.red.length + news.comments.length + conflict.length > 0) {
        await show("Watching the pull request: reading what is new there…");
        const red = await Promise.all(news.red.map(async (check) =>
          ({ ...check, explained: await outside.explainCheck(check, base) }))).catch(async ({ message }) => {
          unread += 1;
          if (unread < MAX_UNREAD) {
            await show("Watching the pull request: a check is red, but its build could not be read, trying again…");
            return undefined;
          }
          const summary = `The build could not be read: ${oneLine(message)}`;
          return news.red.map((check) => ({ ...check, explained: { tests: [], everywhere: false, summary } }));
        });
        if (red) {
          state.items = toItems({ red, comments: news.comments, conflict });
          await record.save();
          return undefined;
        }
      } else if (late) {
        await show("Watching the pull request: GitHub does not show its last commit yet…");
      } else {
        const { first } = data;
        // One that cannot be read now is read again the next time.
        const ended = first && (await outside.readIssue(first.key).catch(() => undefined))?.resolution;
        if (ended) {
          delete data.first;
          const isFixed = !RESOLUTIONS.includes(ended);
          if (isFixed) state.items = [solvedItem(first)];
          await record.save();
          if (isFixed) return undefined;
          await term.tell(`${data.key}: ${first.key} is closed as "${ended}", so the pull request does not wait for it `
            + "any more. What the check found is still there");
          continue;
        }
        if (objections(data.forum).length > 0) {
          if (!await askObjections({ term, record, config }, outside)) return 3;
          continue;
        }
        const now = overall(checks);
        const held = isHeld(data.forum, outside.now());
        const mine = mayMerge(data) && !held;
        const review = await followReview({ term, record, config, repository, number, head, pull }, outside)
          ?? waitsForOthers(data, pull);
        // A quick check can pass before the build has even started.
        const due = mine && !review && now === "green" && checks.some(({ url }) => jenkinsBuild(url, base))
          && merged !== head;
        // Someone can have answered since it was last read, and silence proves nothing when it cannot be.
        const news = due && data.forum?.holds ? await lookAtHold(data, config.forum, outside) : false;
        if (news) {
          await record.save();
          continue;
        }
        if (due && news === false) {
          const done = await merge({ term, record, repository, number, commit: head }, outside);
          if (done === "later") return 3;
          // GitHub can take a moment to show it.
          if (done === "merged") merged = head;
          continue;
        }
        if (["green", "red"].includes(now) && (!mine || review)) wait = QUIET_MS;
        const wants = [first && `it waits until ${first.key} is solved: "${first.title}"`,
          due && "the forum does not answer, so it is not merged yet",
          held && `not to merge before ${day(data.forum.waits.until)}, as you told the forum`,
          review].filter(Boolean).join(". ");
        await show(wants ? `Watching the pull request: ${wants}. ${CHECKED[now]}` : (mine ? TO_MERGE : WATCHED)[now],
          now === "green" && !mine && !wants && "the checks of the pull request pass");
      }
    }
    const { asked } = data;
    // Without the approval of someone else, the factory merges only a usual fix.
    const usual = data.look?.length === 0;
    const choice = await term.pause(wait,
      { r: "check now", ...mayMerge(data) ? { y: "leave the merge to me" } : {},
        ...!mayMerge(data) && !asked && usual ? { m: "merge it once its checks pass" } : {},
        ...!mayMerge(data) && asked ? { m: `merge it once ${asked.login} approves it and its checks pass` } : {},
        ...asked ? { w: `do not wait for ${[asked.login, ...data.taken?.others ?? []].join(" and ")}: ${
          usual ? "merge it once its checks pass" : "I merge it"}` }
          : {},
        ...data.first ? { o: `do not wait for ${data.first.key}` } : {},
        p: `ask someone ${asked ? "else " : ""}for a review, then merge it`,
        c: "ask Claude for a correction", q: "stop watching" }, undefined, { write: "c" });
    if (choice === "c") {
      const more = await term.line("\nWhat should be corrected? You review it before it goes out. ", { cancel: true });
      if (!more) continue;
      data.review.asked = [...data.review.asked ?? [], { comments: "", edits: "", more }];
      Object.assign(state, { correcting: true, replies: [] });
      // It may say the contrary of what was decided before.
      delete state.last;
      await sendBack(record, await readFile(record.path("fix.patch")), { more }, { asNew: true });
      data.review.operatorPatch = data.review.sentPatch;
      await record.save();
      return undefined;
    }
    if (choice === "o") {
      delete data.first;
      await record.save();
    }
    if (choice === "p" || choice === "w") {
      const login = choice === "p" && await chooseReviewer({ term, key: data.key, repository, open: true,
        changes: await outside.readChanges(record.path("checkout"), "HEAD", await readFile(record.path("fix.patch"))) },
      outside);
      if (login) data.asked = { login };
      if (choice === "w") {
        delete data.asked;
        delete data.taken?.others;
      }
      if (login || choice === "w") setMerge(data, Boolean(login) || usual);
      await record.save();
    }
    if (choice === "y" || choice === "m") {
      setMerge(data, choice === "m");
      await record.save();
    }
    if (choice === "q") {
      // The board does not watch it again by itself when it is started again.
      state.stopped = true;
      await record.save();
      return 3;
    }
  }
}

/** The Close stage: a session that applies the rules of the knowledge base to facts read by a script. */
async function closing({ term, record, config }, outside) {
  const { data } = record;
  const { after } = data;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const others = after.branches.flatMap(({ unreleased }) => unreleased);
  const { others: types, ...issue } = await outside.readClosing(data.key, others);
  const me = await outside.trackerUser(data.key);
  const { change, effect, affects } = toldOf(data);
  const prompt = await closePrompt({ key: data.key, title: data.title, issue: issue.now, operator: me,
    project: { versions: issue.versions.slice(-30), released: issue.released.slice(-30), components: issue.components },
    branches: after.branches.map(({ name, version, unreleased }) => ({ name,
      pomVersion: version && `${version}-SNAPSHOT`,
      unreleased: unreleased.map((key) => ({ key, ...types[key] })) })),
    withoutTheFix: after.without ?? [],
    pullRequestSaid: await readFile(record.path("pull-request.md"), "utf8").catch(() => undefined),
    changedFiles: after.files, fix: { change, effect, oldestAffectedRelease: affects }, risk: riskOf(data).what });
  term.step(`${data.key}  ${oneLine(data.title)}\nClose: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-close`;
  return inSandbox(name, { record, config, folder, url, small: true }, () => stageSession({
    term, record, config, id: "close", label: "Close", name, prompt, schema: CLOSE_ANSWER, tools: READ_TOOLS,
    check: (answer) => {
      const problem = problemWithClosing(answer, { ...issue, me }, after);
      return problem && { problem };
    },
  }, outside), outside);
}

/**
 * Settles the release that the fix goes in on `branch`, from what the Close stage `proposed`: asks when there is a
 * choice, or when the tracker does not have it. Resolves to its name there, to null when the issue stays open without
 * it, or to undefined when the operator decides later.
 */
async function askVersion({ term, data, branch, proposed }, outside) {
  const [project] = data.key.split("-");
  const { name: tracker } = trackerOf(project);
  const { version, other, why } = proposed;
  let problem;
  for (;;) {
    const issue = await outside.readClosing(data.key);
    const known = (one) => issue.versions.includes(one);
    // The operator set it already.
    const chosen = [version, other].find((one) => one && issue.now.fix.includes(one));
    if (chosen) return chosen;
    if (known(version) && !other) return version;
    term.title(`The next release of ${branch.name}`);
    term.block(version ? `${version} is proposed. ${why}` : `It could not be found. ${why}`);
    if (problem) term.block(`It was not created: ${problem}`);
    problem = undefined;
    const canCreate = outside.canCorrect(data.key);
    const offered = [["b", version], ["o", other]].filter(([, one]) => one && (known(one) || canCreate));
    if (!version || !canCreate) {
      term.block(`Create the version, then check again: ${trackerOf(project).versions(project)}`);
    }
    const answer = await term.ask(`${data.key}: in which version will this fix be released?`, {
      ...Object.fromEntries(offered.map(([letter, one]) =>
        [letter, known(one) ? one : `${one}, and create it in ${tracker}`])),
      x: "another one", a: "check again", n: "go on without it, and leave the issue open", q: "decide later",
    }, { view: "after", why: "The issue is closed with the version that brings the fix to users. There is a choice, or "
      + `${tracker} does not have it yet.`,
    what: { x: "You type its name.", a: `Do this once you changed the versions in ${tracker}.`,
      n: "You then set the version and close the issue yourself." } });
    if (answer === "n") return null;
    if (answer === undefined || answer === "q") return undefined;
    if (answer === "a") continue;
    if (answer === "x") {
      const typed = await term.line(`\nIts name, as it is in ${tracker}: `, { cancel: true });
      if (typed && known(typed)) return typed;
      if (typed) problem = `${tracker} has no version ${typed}`;
      continue;
    }
    const picked = answer === "b" ? version : other;
    if (known(picked)) return picked;
    try {
      term.step(`After the merge: creating the version ${picked} in ${tracker}…`);
      await outside.createVersion(project, picked);
      return picked;
    } catch (error) {
      problem = oneLine(error.message);
    }
  }
}

/**
 * Fills in the issue what is known once the fix is merged, and closes it, as the operator decides. Resolves to false
 * when they decide later, or when the session could not say what to do.
 */
async function closeIssue({ term, record, config }, outside) {
  const { data } = record;
  const { after } = data;
  if (!await finishStage({ term, record, config, id: "close", label: "Close", run: closing }, outside)) return false;
  const { answer } = data.stages.close.result;
  const followUps = after.followUps ??= [];
  for (const { branch, why } of config.stages.follow ? answer.backports ?? [] : []) {
    if (followUps.some((of) => of.kind === "backport" && of.branch === branch)) continue;
    followUps.push({ number: followUps.length + 1, kind: "backport", state: "todo", branch, why });
  }
  for (const branch of after.branches.filter(({ release }) => release === undefined)) {
    branch.release = await askVersion({ term, data, branch,
      proposed: answer.branches.find(({ name }) => name === branch.name) }, outside);
    if (branch.release === undefined) return false;
    await record.save();
  }
  let problem;
  for (;;) {
    const found = await outside.readClosing(data.key);
    const { changes, notes } = fieldsToClose(found, { landing: after, ...answer });
    // A person can have closed it before the factory.
    const isClosed = found.now.resolution.length > 0;
    if (changes.length === 0) {
      after.notes = notes;
      after.closed ||= isClosed;
      return true;
    }
    // The operator agreed to it with the fix, as long as it replaces nothing that a person wrote.
    const agreed = maySend(data) && !after.others && !problem && outside.canCorrect(data.key)
      // Someone reopened it since.
      && !(after.closed && changes.some(({ field }) => field === "resolution"))
      && changes.every(({ field, from }) => field === "fix" || from.length === 0);
    const chosen = agreed ? changes : await askFields({ term, key: data.key, changes, notes,
      canWrite: outside.canCorrect(data.key), problem, reason: "merged",
      tracker: trackerOf(data.key) });
    if (!chosen) return false;
    try {
      if (chosen.length > 0) {
        term.step(`After the merge: updating the issue in ${trackerOf(data.key).name}…`);
        await outside.correctIssue(data.key, chosen);
      }
      after.updated = [...after.updated ?? [], ...chosen.map(({ text }) => text)];
      after.closed ||= isClosed || chosen.some(({ field }) => field === "resolution");
      after.notes = [...notes, ...changes.filter((change) => !chosen.includes(change))
        .map(({ text }) => `Not done by the factory: ${text}`)];
      return true;
    } catch (error) {
      problem = oneLine(error.message);
    }
  }
}

/** Shows a red build, and resolves to what to do about it; undefined when the operator decides later. */
async function askRed({ term, key, branch, canFollow }) {
  // The operator's page shows it from the record.
  if (!term.page) {
    term.say();
    term.title(describeBranch(branch));
    term.say(branch.verdict.url);
    for (const { test, message, before } of branch.verdict.tests) {
      term.item(`${test}${before ? " (it already failed before the merge)" : ""}: ${message}`);
    }
  }
  const ours = branch.verdict.cause.by === "fix";
  const choice = await term.ask(`${key}: ${branch.name} is red after the merge${
    ours ? ", because of the fix" : ", and it is not clear why"}. What now?`,
    { ...canFollow ? { c: "let the factory correct it", v: "prepare the revert" } : {}, w: "wait for a later build",
      e: "leave it to me", q: "decide later" }, { view: "after", main: ours && canFollow ? "c" : "w",
      what: { c: "Claude prepares a second fix. You read it before it goes out.",
        v: "The factory prepares a pull request that takes the fix back. You read it before it goes out.",
        w: "Nothing is done now, as a test can fail by chance. The factory looks at the next build.",
        e: "The factory does nothing more about this red build." } });
  return { w: "wait", e: "leave", c: "correction", v: "revert" }[choice];
}

/** The commits of the fix on a branch, the oldest first: that of its pull request or backport, then its corrections. */
const commitsOn = (after, { name, commit }) => [...new Set([...after.corrected?.[name] ?? [], commit])];

/** How a revert names what it takes out of `branch`: the pull request that brought the fix there. */
function undoneOn({ publish, after }, branch) {
  if (branch === after.merge.base) return publish.url;
  const own = after.followUps.findLast((one) => one.kind === "backport" && one.branch === branch && one.url);
  // Someone else can have made the backport.
  return own?.url ?? `the backport of ${publish.url}`;
}

/** Prepares one: its change, on the tip of its branch, checked in a clean sandbox. */
async function prepareFollowUp({ term, record, config, of }, outside) {
  const { data } = record;
  const { key, title } = data;
  const url = `https://github.com/${data.repository}.git`;
  const folder = record.path(`follow-${of.number}`);
  term.step(`${key}  ${oneLine(title)}\nFollow: preparing ${nameOf(of)}…`);
  await outside.openBranch({ clone: record.path("checkout"), folder, branch: of.branch,
    // What the operator asks to change applies to the commit it was made on.
    keep: of.asked?.length > 0 });
  const revert = of.kind === "revert";
  const picked = of.kind === "correction" ? { patch: Buffer.alloc(0), files: [], said: "" }
    : await outside.pickCommits({ checkout: folder, commits: of.commits, revert });
  if (of.kind !== "correction" && picked.patch.length === 0) {
    return { stopped: `There is nothing to do on ${of.branch}: its files are already like that.` };
  }
  const { fix: { result: { answer: fixed } }, reproduce: { result: { answer: reproduced } } } = data.stages;
  const file = record.path(`follow-${of.number}.patch`);
  const start = of.asked?.length > 0 ? await readFile(file) : picked.patch;
  const alone = isLarge(config, data.repository);
  const check = async ({ patch, changes, answer, round }) => {
    const proofTests = revert ? [] : reproduced.tests;
    const modules = [...new Set([...modulesOf(changes, poms(folder, changes), alone),
      ...proofTests.filter((test) => !inBrowser(test)).map(({ module }) => module)])];
    return verifyChange({ term, record, config, folder, url, patch, changes, logName: `follow-check-${round}.log`,
      modules: modules.length > 1 ? modules.filter((one) => one !== ".") : modules, proofTests, mayBeSilent: revert,
      functionalTests: withBrowserTests(answer.functionalTests, proofTests) }, outside);
  };
  if (revert && picked.files.length === 0 && !of.asked) {
    // git did it alone: no session has anything to add.
    const answer = revertTexts({ key, title, branch: of.branch, undone: undoneOn(data, of.branch), commits: of.commits,
      build: of.ci?.url });
    const changes = await outside.readChanges(folder, "HEAD", picked.patch);
    const checked = await check({ patch: picked.patch, changes, answer, round: `${data.stages.follow.attempts}-1` });
    if (checked.problem) return { stopped: `The branch does not build without the fix. ${checked.problem}` };
    await writeFile(file, picked.patch);
    return { answer, checked };
  }
  const model = modelName(await authorLog(record));
  const { change, effect, approach } = fixed;
  const prompt = await followPrompt({ kind: of.kind, branch: of.branch, key, title, writtenBy: model,
    commits: of.commits, conflicts: picked.files, gitSays: picked.said, asked: of.asked, why: of.why,
    fix: { change, effect, approach, functionalTests: fixed.functionalTests, tests: reproduced.tests },
    ci: of.ci, wanted: of.wanted, pullRequest: revert ? undoneOn(data, of.branch) : data.publish.url });
  const name = `factory-${key.toLowerCase()}-follow`;
  return inSandbox(name, { record, config, folder, url }, async (base) => {
    if (start.length > 0) await outside.sendPatch(name, start);
    return stageSession({
      term, record, config, id: "follow", label: "Follow", name, prompt, schema: FOLLOW_ANSWER, tools: WRITE_TOOLS,
      check: async (answer, round) => {
        if (answer.outcome === "cannot") return { stop: `It could not be done: ${answer.problem}` };
        const { patch, changes } = await outside.takePatch(name, base, folder);
        await writeFile(file, patch);
        const marked = stillMarked(changes);
        const { functionalTests } = answer;
        const problem = (changes.length === 0 && "You changed nothing.")
          || (marked && `A conflict is still marked in ${marked}. Solve it, then remove its markers.`)
          || runsByItself(changes) || (of.kind === "correction" && forbidden(changes))
          || (!revert && problemWithUnnamed(changes, withBrowserTests(functionalTests, reproduced.tests)))
          || problemWithFollow(answer, { ...of, key })
          || (!revert && problemWithTexts(answer, { key, title, model }))
          || await outside.problemWithNames({ checkout: folder, base, functionalTests, changes });
        if (problem) return { problem };
        // The new tests of a backport did this for the fix, and the deliberate mistake is not in what was merged.
        const without = of.kind !== "correction" || onlyTests(data) ? {}
          : await proveNewTests({ term, record, config, folder, url, base, patch, changes, round, proven: [],
            guards: answer.guards, what: "the correction" }, outside);
        if (without.problem) return without;
        const checked = await check({ patch, changes, answer, round });
        if (of.kind === "correction") {
          const kept = without.check ? answer.guards ?? [] : [];
          return { ...checked, checks: [...toLookAt(changes, data.plan?.approved?.kinds), without.check,
            ...kept.map(({ test, why }) => `${test} passes without it: ${why}`),
            ...checked.checks].filter(Boolean) };
        }
        // An older branch can need it, for example in what Revapi accepts: the operator judges.
        const agreed = silenceable(data);
        const weaker = of.kind === "backport" && changes.map((one) => weakened(one, agreed)).find(Boolean);
        return weaker ? { ...checked, checks: [`To look at, as it makes a check weaker: ${weaker}`, ...checked.checks] }
          : checked;
      },
    }, outside);
  }, outside);
}

/** Opens its pull request, under the operator's name. */
async function sendFollowUp({ term, record, repository, of }, outside) {
  const { key } = record.data;
  const checkout = record.path(`follow-${of.number}`);
  const patch = await readFile(record.path(`follow-${of.number}.patch`));
  term.step(`Follow: sending ${nameOf(of)}…`);
  if (!of.commit) {
    of.commit = await outside.makeCommit({ checkout, fix: patch, message: of.answer.commit });
    await record.save();
  }
  const bodyFile = record.path(`follow-${of.number}.md`);
  await writeFile(bodyFile, of.answer.body);
  const { url, unassigned } = await outside.sendPullRequest({ checkout, repository, commit: of.commit,
    branch: headOf(of, key), base: of.branch, title: titleOf(of, of.answer.commit), bodyFile });
  if (unassigned) term.say(`\n${url}: ${unassigned}`);
  Object.assign(of, { url, state: "sent" });
  await record.save();
}

/**
 * Takes `of` to its pull request: prepares it, then asks. Resolves to false when the operator decides later, or when it
 * could not be prepared.
 */
async function followUp({ term, record, config, repository, of }, outside) {
  const { data } = record;
  for (;;) {
    if (of.state === "todo") {
      const ready = await finishStage({ term, record, config, id: "follow", label: "Follow",
        run: (context) => prepareFollowUp({ ...context, of }, outside) }, outside);
      if (!ready) {
        const choice = await term.ask(`${data.key}: ${nameOf(of)} is not ready. What now?`,
          { t: "try again", x: "drop it", q: "decide later" }, { view: "after",
            what: { t: "The factory prepares it again from the beginning.",
              x: "It is not made. You can still make it yourself." } });
        if (choice === "t") continue;
        if (choice !== "x") return false;
        of.state = "dropped";
        await record.save();
        return true;
      }
      const { answer, checked } = data.stages.follow.result;
      Object.assign(of, { answer, checks: checked.checks, state: "ready" });
      delete data.stages.follow.result;
      await record.save();
    }
    if (of.state === "ready") {
      const choice = await askFollow({ term, key: data.key, of, patch: record.path(`follow-${of.number}.patch`) });
      if (choice === undefined || choice === "q") return false;
      if (choice === "s") {
        const more = await term.line("\nWhat should be different? ", { cancel: true });
        if (more) Object.assign(of, { asked: [...of.asked ?? [], more], state: "todo" });
      } else if (choice === "x") of.state = "dropped";
      else Object.assign(of, { merge: choice === "m", state: "sending" });
      await record.save();
      if (of.state !== "sending") {
        if (of.state === "dropped") return true;
        continue;
      }
    }
    if (of.state === "sending") await sendFollowUp({ term, record, repository, of }, outside);
    return true;
  }
}

/** Looks at its pull request: merges it when it may, and tells once when it needs the operator. */
async function watchFollowUp({ term, record, repository, of }, outside) {
  const { data } = record;
  const { after } = data;
  const number = numberOf(of.url);
  const { state, head, checks, comments, base, conflict, merge: merged } =
    await outside.readPullRequest({ repository, number });
  if (state === "merged") {
    of.state = "merged";
    if (of.kind === "correction") {
      // Another correction can have been merged since this one started.
      const last = of.branch === after.merge.base ? after.merge.commit
        : after.branches.find(({ name }) => name === of.branch)?.commit;
      after.corrected = { ...after.corrected, [of.branch]: [...new Set([...of.commits,
        ...commitsOn(after, { name: of.branch, commit: last })])].filter((one) => one && one !== merged.commit) };
      // What came before the correction still counts from the first merge.
      if (of.branch === after.merge.base) after.merge = { ...merged, at: after.merge.at, correctedAt: merged.at };
    } else if (of.kind === "backport" && of.again) {
      after.corrected = { ...after.corrected, [of.branch]: [...after.corrected?.[of.branch] ?? [], of.before]
        .filter(Boolean) };
    } else if (of.kind === "revert") {
      after.branches.find(({ name }) => name === of.branch).verdict = { state: "reverted" };
      after.notes = [...after.notes ?? [], `The fix was taken out of ${of.branch}: open ${data.key} again, and `
        + "correct its fix version."];
    }
  } else if (state !== "open") of.state = "closed";
  else {
    const now = overall(checks);
    const why = (head !== of.commit && "someone changed its branch")
      || (comments.length > 0 && "someone commented on it")
      || (conflict && "it conflicts with its branch") || (now === "red" && "a check is red");
    if (why && of.needs !== why) {
      Object.assign(of, { needs: why, merge: false });
      await term.tell(`${data.key}: ${nameOf(of)} is yours to finish, as ${why}: ${of.url}`);
    }
    if (of.merge && now === "green" && checks.some(({ url }) => jenkinsBuild(url, base))) {
      try {
        await outside.mergePullRequest({ repository, number, commit: head });
      } catch (error) {
        // The merge itself can have worked.
        const now = await outside.readPullRequest({ repository, number }).catch(() => undefined);
        if (now?.state !== "merged") {
          Object.assign(of, { needs: `it could not be merged: ${oneLine(error.message)}`, merge: false });
          await term.tell(`${data.key}: ${nameOf(of)} is yours to finish: ${of.url}`);
        }
      }
    }
  }
  await record.save();
}

/** What Claude reads there only once the operator agrees: anyone can write on a pull request. */
const isStrange = ({ outsider, allowed }) => Boolean(outsider) && !allowed;

/**
 * Opens the issue again, as a change of its fix is on its way, with a `comment` when there is something to say. It is
 * closed again once that is merged or given up.
 */
async function openAgain({ term, record, comment }, outside) {
  const { key, after } = record.data;
  const { name, token } = trackerOf(key);
  // The operator can have opened it, or do it later: it has to be closed again all the same, with what is true then.
  after.closed = false;
  delete after.asked;
  delete record.data.stages.close?.result;
  try {
    const isClosed = !after.released && Boolean((await outside.readIssue(key))?.resolution);
    const changes = [...isClosed ? [{ field: "reopen", text: "Open the issue again." }] : [],
      ...comment ? [{ field: "comment", to: [`${comment}\n\n${CREDIT}`], text: "New comment.", notify: true }] : []];
    if (changes.length > 0) {
      if (!outside.canCorrect(key)) throw new Error(`${token} is not set where you started it.`);
      await outside.correctIssue(key, changes);
    }
    if (isClosed) after.openedAgain = new Date(outside.now()).toISOString();
  } catch ({ message }) {
    term.say(`${key} was not changed: ${oneLine(message)} Open it again in ${name} yourself${
      comment ? `, with this comment: ${comment}` : ""}.`);
  }
  await record.save();
}

/**
 * Once a change of the merged fix is proposed on the forum, opens the issue again with the address of the topic: once
 * for each topic, also after a stop in the middle. Not while the message may not be there.
 */
async function tellOfTopic({ term, record }, outside) {
  const { after, forum } = record.data;
  if (!forum?.change || forum.unsure || after.proposedOn === forum.id) return;
  after.keptOpen = !after.released;
  await openAgain({ term, record, comment: `A change of this fix is proposed on the forum: ${forum.url}` }, outside);
  after.proposedOn = forum.id;
  await record.save();
}

/**
 * Has Claude answer what the operator asks about the merged fix, and what others wrote about it, then asks what to do
 * with what it prepared. `change` gets what the operator wants to change in the fix. Resolves to false when they decide
 * later.
 */
async function talkMerged({ term, record, config, change }, outside) {
  const { data } = record;
  const { after, key } = data;
  let failed = false;
  const end = async () => {
    delete after.talks;
    await record.save();
    return true;
  };
  for (;;) {
    after.released ??= await releasedIn(key, outside).catch(() => undefined);
    const { words, news = [] } = after;
    // The day can come while Claude reads.
    const now = outside.now();
    const topic = askAboutChange(data.forum, now);
    const known = news.filter((one) => !isStrange(one));
    if (words || ((known.length > 0 || topic) && !failed)) {
      delete after.words;
      after.talks = true;
      // An answer to one of them is prepared by its id.
      after.heard = [...(after.heard ?? []).filter(({ id }) => !known.some((one) => one.id === id)), ...known];
      const answered = await discuss({ term, record, config }, { message: words
        ?? [known.length > 0 && READ_REMARKS, topic].filter(Boolean).join("\n\n"),
      by: words ? "operator" : "factory", merged: { branch: after.merge.base, pullRequest: data.publish.url,
        releasedIn: after.released, issueIsOpenAgain: Boolean(after.keptOpen), topic: data.forum?.change
          && { url: data.forum.url, canBeMadeFrom: day(data.forum.waits.until) },
        comments: known } }, outside);
      failed = !["answered", "cut"].includes(answered);
      if (!failed) after.news = news.filter(isStrange);
      if (!failed && topic && !words) data.forum = readChange(data.forum, now);
      await record.save();
      continue;
    }
    // What was prepared before the merge is not about the merged fix.
    const talk = data.talk?.said.at(-1)?.merged ? data.talk : {};
    const { toApply = [], proposed = [], posts = [], issues = [] } = talk;
    const wanted = after.released ? [] : [...toApply, ...proposed];
    const waits = data.forum?.change && isWaiting(data.forum, now);
    const stays = waits || after.keptOpen;
    const reopen = talk.reopen && !after.released && !after.keptOpen;
    const first = (wanted.length > 0 && "y") || (posts.length > 0 && "p") || (issues.length > 0 && "i")
      || (reopen && "r") || ((news.length > 0 || topic) && "l") || (stays && "w") || (talk.said ? "n" : "d");
    const title = first === "l" ? `${news.length > 0 ? "someone wrote about the merged fix"
      : "the forum is to be read about the merged fix"}. What now?`
      : first === "d" ? "what do you want to ask about the merged fix?" : "what follows from Claude's answer?";
    let message;
    const choice = toldToDo(talk) ?? await term.ask(`${key}: ${title}`, {
      ...wanted.length > 0 ? { y: proposed.length > 0 ? "do what Claude proposes" : "change what we agreed" } : {},
      ...posts.length > 0 ? { p: "read the message again, then post it" } : {},
      ...issues.length > 0 ? { i: CREATE_ISSUE } : {},
      ...reopen ? { r: `open ${key} again` } : {},
      ...stays ? { w: waits ? "wait for the forum" : `leave ${key} open` } : {},
      ...news.length > 0 || topic ? { l: "have Claude look into it" } : {},
      d: "ask Claude", n: "nothing more to do", q: "decide later" },
    { proposal: { y: "Have the factory make this change?", p: "Post this message?", i: "Create this issue?",
        r: `Open ${key} again?`, l: "Have Claude look into it?", n: "Is there nothing more to do?",
        w: waits ? "Keep waiting for the forum?" : `Leave ${key} open?` }[first],
      view: "after", main: first, why: news.length > 0 ? after.said : undefined, what: {
      y: `Claude makes the change in a new pull request for ${key}, which you read before it goes out. `
        + "The issue is open again until it is merged.",
      p: "You can change its text before it goes out under your name.",
      r: "It stays open until a change of the fix is merged, or until you say that there is nothing more to do.",
      l: "Claude reads it with the code of the fix, then tells you whether it is right and what to do.",
      d: "You ask or suggest something. Nothing changes before you agree.",
      w: "Nothing changes now. You can still ask Claude something at any time.",
      n: `${stays ? `The factory gives up the change${waits ? ", no longer follows the forum" : ""} and closes ${key
        } again. ` : "The factory goes on with what follows the merge. "}You can still ask Claude something later.` },
    write: { choice: "d", take: (text) => {
      message = text;
    } } });
    if (choice === undefined || choice === "q") return false;
    if (choice === "d") {
      after.words = message ?? await term.line("\nWhat do you want to ask or suggest? ", { cancel: true });
      continue;
    }
    if (choice === "l") {
      for (const one of news) one.allowed = true;
      failed = false;
      continue;
    }
    if (choice === "n" || choice === "w") {
      delete after.news;
      if (choice === "n") {
        delete after.keptOpen;
        delete after.proposedOn;
        delete data.forum;
      }
      if (data.talk) Object.assign(data.talk, { toApply: [], proposed: [], posts: [], issues: [], reopen: false });
      delete data.talk?.unanswered;
      return end();
    }
    const on = { term, record, config, back: "back", view: "after" };
    if (choice === "p") {
      if (await editPost(on, outside) === "later") return false;
      await tellOfTopic({ term, record }, outside);
      if (after.keptOpen) talk.reopen = false;
    }
    if (choice === "r") {
      after.keptOpen = !after.released;
      talk.reopen = false;
      await openAgain({ term, record }, outside);
    }
    if (choice === "i" && await createProposed(on, outside) === "later") return false;
    goOnDoing(talk);
    if (choice === "y") {
      Object.assign(talk, { toApply: [], proposed: [] });
      // Another change can still be discussed there.
      if (!waits) {
        delete after.keptOpen;
        delete data.forum;
      }
      change(wanted);
      await openAgain({ term, record }, outside);
    }
    const { talk: { toApply: more, proposed: others, posts: unsent, issues: toCreate } } = data;
    if (!data.talk.reopen && [more, others, unsent, toCreate, after.news].every((list) => !list?.length)) return end();
  }
}

/**
 * What is left once the pull request is merged: the issue, and CI on each branch that has the fix. A backport
 * made meanwhile is followed too. Resolves to the exit code.
 */
async function closeOut({ term, record, config }, outside) {
  const { data } = record;
  const { after } = data;
  const repository = data.repository;
  const number = numberOf(data.publish.url);
  const expected = expectedTests(data.stages);
  const final = ({ verdict }) => ["green", "others", "none", "reverted"].includes(verdict?.state) || verdict?.left;
  const followUps = after.followUps ??= [];
  const canFollow = Boolean(config.stages.follow);
  const add = (one) => followUps.push({ number: followUps.length + 1, state: "todo", ...one });
  /** The issue stays open until the change that the operator asked for is merged. */
  const isSettled = () => !after.keptOpen && !data.forum?.change
    && !followUps.some((of) => of.wanted && isUnderWay(of));
  const whereItIs = () => after.branches.map(({ name }) => name).join(" ");
  const isToClose = () => Boolean(whereItIs()) && after.asked !== whereItIs() && isSettled();
  /** One that changes the branch is under way: what CI says of it meanwhile is known. */
  const isBusy = ({ name }) => followUps.some((of) => of.branch === name && of.kind !== "backport" && isUnderWay(of));
  /** A backport waits until the fix is known to do well where it is, and has all that the operator wants in it. */
  const mayStart = ({ kind }) => kind !== "backport"
    || (isSettled() && ["green", "others", "none"].includes(after.branches[0]?.verdict?.state));
  /** One that comes again waits for the one before on its branch. */
  const isNext = (of) => !of.again || !followUps.some((other) => other !== of && other.kind === "backport"
    && other.branch === of.branch && other.number < of.number && isUnderWay(other));
  const isLost = ({ kind }) => kind === "backport" && Boolean(after.branches[0]?.verdict?.left
    || after.branches[0]?.verdict?.state === "reverted");
  const change = (wanted) => {
    const { base, commit } = after.merge;
    add({ kind: "correction", wanted, branch: base, commits: commitsOn(after, { name: base, commit }) });
  };
  /** A branch that has the fix without the change that was just merged needs it too. */
  const bringTo = (of) => {
    const names = [...after.branches, ...followUps.filter(({ kind, state }) => kind === "backport"
      && !["todo", "dropped", "closed"].includes(state)).map(({ branch }) => ({ name: branch }))]
      .map(({ name }) => name).filter((name) => name !== of.branch);
    for (const branch of new Set(names)) {
      add({ kind: "backport", again: true, branch, commits: [after.merge.commit],
        why: `This branch has the fix, and not ${nameOf(of)}.` });
    }
  };
  const keepLessons = async () => {
    after.lessons = lessonsOf(data);
    await writeFile(record.path("lessons.md"), lessonsPage(data.key, after.lessons));
    await record.save();
  };
  delete data.respond?.stopped;
  // What the operator asked just before the merge, and that no correction can bring any more. An older version of the
  // factory did not say from where.
  const asked = askedBefore(data.review);
  const { sent } = data.review ?? {};
  const unsaid = data.respond?.correcting && sent?.more && !sent.items ? 1 : 0;
  const from = data.publish.answered ?? (isUnsent(data) ? 0 : asked.length - unsaid);
  const words = asked.slice(from).filter(Boolean).join("\n\n");
  if (words) after.words = words;
  data.publish.answered = asked.length;
  delete data.respond?.correcting;
  let listenedAt;
  let lookedAt;
  let shown;
  const show = (text, topic = text) => {
    if (topic !== shown) term.step(text);
    shown = topic;
  };
  await keepLessons();
  for (;;) {
    await tellOfTopic({ term, record }, outside);
    if (!(outside.now() - listenedAt < QUIET_MS)) {
      listenedAt = outside.now();
      // What cannot be read now is read the next time.
      const found = await lookForRemarks(data, config.forum.read, outside).catch(() => undefined);
      if (found) {
        keepRemarks(after, found);
        await record.save();
      }
    }
    if (data.forum?.change && !(outside.now() - lookedAt < config.forum.everyMinutes * 60_000)) {
      lookedAt = outside.now();
      if (await lookAtHold(data, config.forum, outside)) await record.save();
    }
    if (after.words || after.talks || askAboutChange(data.forum, outside.now())) {
      if (!await talkMerged({ term, record, config, change }, outside)) return 3;
      shown = undefined;
    }
    // What stops the Close stage stops the run: trying it again costs a session.
    const where = whereItIs();
    if (isToClose()) {
      if (!await closeIssue({ term, record, config }, outside)) return 3;
      await closeOthers({ term, record }, outside);
      after.asked = where;
      await record.save();
      shown = undefined;
    }
    try {
      const landing = await outside.readLanding({ repository, number, key: data.key, merge: after.merge });
      Object.assign(after, { files: landing.files, without: landing.without });
      after.branches = landing.branches.map((branch) => {
        const known = after.branches.find(({ name, commit }) => name === branch.name && commit === branch.commit);
        return { ...known, ...branch };
      });
      const isNew = isSettled() && after.asked !== whereItIs();
      // The facts are others than those of an earlier answer, which must not be there at the next start.
      if (isNew) delete data.stages.close?.result;
      await record.save();
      if (isNew) continue;
      for (const of of followUps.filter(({ state }) => state === "sent")) {
        await watchFollowUp({ term, record, repository, of }, outside);
      }
      // The commit to look for on its branch is another one now.
      if (followUps.some(({ state, read }) => state === "merged" && !read)) {
        for (const of of followUps.filter(({ state, read }) => state === "merged" && !read)) {
          of.read = true;
          if (of.wanted) bringTo(of);
        }
        continue;
      }
      for (const branch of after.branches.filter((one) => !final(one) && !isBusy(one))) {
        const since = Date.parse(branch.at ?? after.merge.at);
        branch.verdict = await outside.checkBranch({ repository, branch: branch.name, commit: branch.commit, since,
          expected, after: branch.skipped });
        await waitForTests({ term, key: data.key, branch }, outside);
        const isLate = !branch.unrun && outside.now() - (branch.waitsFrom ?? since) > BUILD_WAIT_MS;
        if (branch.verdict.state === "pending" && isLate) {
          // After a red build that had the fix, only the operator can say that no other one is worth waiting for.
          if (branch.skipped) {
            branch.waitsFrom = outside.now();
            await term.tell(`${data.key}: still no other build of ${branch.name} on ci.xwiki.org after 48 hours`);
          } else branch.verdict.state = "none";
        }
        await record.save();
        if (branch.verdict.state !== "red") continue;
        const { build, url } = branch.verdict;
        delete branch.other;
        // One question that was left for later is not a reason to look for the cause again.
        if (branch.cause?.build !== build || branch.cause.failed) {
          show(`After the merge: finding what makes ${branch.name} red on ci.xwiki.org…`);
          const { change, effect } = data.stages.fix.result.answer;
          branch.cause = { build, ...await outside.causeOf({ repository, branch: branch.name,
            commits: commitsOn(after, branch), about: { issue: `${data.key} ${data.title}`, change, effect },
            verdict: branch.verdict, limits: config.cause }) };
        }
        const { cause } = branch;
        branch.verdict.cause = cause;
        // The two days go on after a build that others broke.
        if (cause.by !== "other") delete branch.unrun;
        await record.save();
        if (cause.by === "other" || (cause.by === "fix" && cause.corrected)) {
          const ours = cause.by === "fix";
          // Once the tests of the fix passed there, no other build has anything to add.
          const { failing, missing, ours: failed } = branch.verdict;
          if (!ours && failing > 0 && missing.length + failed.length === 0) {
            branch.verdict.state = "others";
          } else {
            Object.assign(branch, { other: { build, url, why: cause.why, ours }, skipped: build,
              waitsFrom: outside.now() });
            branch.verdict = { state: "pending" };
          }
          await record.save();
          shown = undefined;
          continue;
        }
        // A test can fail by chance: the next build tells, and the operator is asked if it is red again.
        const again = cause.by !== "fix" && !branch.unclear;
        if (again) branch.unclear = true;
        else if (branch.failed !== build) {
          branch.failed = build;
          if (cause.by === "fix" || branch.verdict.ours.length > 0) {
            after.failures.push({ url, text: describeBranch(branch) });
          }
          await keepLessons();
        }
        // Once for each branch: when its correction did not make it green, the operator decides.
        const alone = cause.by === "fix" && canFollow
          && !followUps.some((of) => of.kind === "correction" && !of.wanted && of.branch === branch.name);
        if (alone) {
          await term.tell(`${data.key}: ${branch.name} is red because of the fix. The factory prepares a correction, `
            + "which you read before it goes out");
        }
        const choice = alone ? "correction" : again ? "wait"
          : await askRed({ term, key: data.key, branch, canFollow });
        if (choice === undefined) return 3;
        if (choice === "leave") branch.verdict.left = true;
        else {
          const { tests, summary } = branch.verdict;
          if (choice !== "wait") {
            add({ kind: choice, branch: branch.name, commits: commitsOn(after, branch), ci: { url, tests, summary,
              cause: cause.why } });
          }
          Object.assign(branch, { skipped: build, waitsFrom: outside.now() });
          branch.verdict = { state: "pending" };
        }
        await record.save();
        shown = undefined;
      }
      for (const of of followUps.filter((one) => one.state === "todo" && isLost(one))) of.state = "dropped";
      if (after.branches.every(final) && !after.keptOpen && !data.forum?.change
        && !followUps.some(isUnderWay)) {
        // A change that was given up leaves the issue open.
        if (isToClose()) continue;
        break;
      }
    } catch (error) {
      show(`After the merge: it could not be read, trying again… (${oneLine(error.message)})`, "unread");
    }
    // What stops one stops the run, as for any stage.
    const next = followUps.find((of) => ["todo", "ready", "sending"].includes(of.state) && mayStart(of) && isNext(of));
    if (next) {
      if (next.kind === "backport" && next.state === "todo" && !next.again) {
        next.commits = commitsOn(after, after.branches[0]);
      }
      // The commit of the first one, for a revert of both.
      if (next.again) next.before ??= after.branches.find(({ name }) => name === next.branch)?.commit;
      if (!await followUp({ term, record, config, repository, of: next }, outside)) return 3;
      shown = undefined;
      continue;
    }
    const sent = followUps.filter(({ state }) => state === "sent");
    const waiting = after.branches.filter((one) => !final(one) && !isBusy(one)).map(({ name }) => name);
    const forum = data.forum?.change && `the forum, until ${day(data.forum.waits.until)}`;
    if (after.keptOpen && !forum && sent.length + waiting.length === 0) {
      show(`After the merge: ${data.key} is open again. Ask Claude for the change, or say that nothing more is to do`);
    } else if (sent.length + waiting.length > 0 || forum) {
      show(`After the merge: waiting for ${[...forum ? [forum] : [], ...waiting.length > 0
        ? [`the next build of ${waiting.join(" and ")} on ci.xwiki.org`] : [],
      ...sent.map((of) => `the pull request of ${nameOf(of)}`)].join(" and ")}…`);
    }
    const choice = await term.pause(QUIET_MS,
      { r: "check now", t: "ask Claude about the merged fix", q: "stop watching" }, undefined, { write: "t" });
    if (choice === "t") after.talks = true;
    if (choice === "r") listenedAt = undefined;
    if (choice === "q") {
      data.respond = { ...data.respond, stopped: true };
      await record.save();
      return 3;
    }
  }
  after.done = new Date(outside.now()).toISOString();
  await keepLessons();
  if (!term.page) {
    term.say();
    term.title(`${data.key}  The fix is merged, and followed to its end.`);
    for (const branch of after.branches) term.item(describeBranch(branch));
    for (const note of after.notes ?? []) term.item(note);
    if (after.lessons.length > 0) term.say(`\n  What had to be corrected on the way: ${record.path("lessons.md")}`);
  }
  await term.tell(`${data.key}: the fix is merged, and followed to its end`);
  return 0;
}

/** How many issues wait for room on the disk: the first one tells the operator. */
let withoutRoom = 0;
/** Waits until the disk has room for a stage, which would otherwise fill it. Resolves to false when it is stopped. */
async function waitForRoom({ term, key, label }, outside) {
  withoutRoom += 1;
  try {
    if (withoutRoom === 1) await term.tell(`${key}: waiting for disk space`);
    for (;;) {
      const free = await outside.freeGigabytes();
      if (free >= DISK_GB) return true;
      term.step(`${label}: waiting for disk space: ${free} GB are free, and it needs ${DISK_GB} to start…`,
        { queued: true });
      if (await term.pause(WATCH_MS, { q: "stop here" }) === "q") return false;
    }
  } finally {
    withoutRoom -= 1;
  }
}

/**
 * Does the work of a stage when its turn comes, and there is room if it `builds`. The board names an issue while it
 * waits for its first one. It gives its turn back while there is no room, as other stages need none, and while it waits
 * for an answer of the operator.
 */
async function atWork(action, { term, record, label, turn, builds }, outside) {
  const { data } = record;
  let told = false;
  let isStarted = false;
  const { result, left } = await takeTurn(async (aside) => {
    if (builds && await outside.freeGigabytes() < DISK_GB) return { noRoom: true };
    term.working?.(true);
    term.aside = async (ask, isLast) => {
      term.working?.(false);
      told = false;
      isStarted = true;
      const answer = await aside(ask, isLast);
      term.working?.(!isLast(answer));
      return answer;
    };
    try {
      return await action();
    } finally {
      delete term.aside;
      term.working?.(false);
    }
  }, { root: outside.root, stage: turn, reads: !builds, wait: async (ready) => {
    if (!told) {
      told = true;
      term.step(`${label}: waiting for its turn, after another issue…`, { queued: true });
      if (!data.title) {
        // Triage tells what is wrong with an issue that cannot be read.
        data.title = await outside.readIssue(data.key).then((issue) => issue?.title, () => undefined);
        await record.save();
      }
    }
    return await term.pause(WATCH_MS, isStarted ? {} : { q: "stop here" }, ready) === "q";
  } });
  if (left) return { stopped: "You stopped it before its turn came.", asked: true };
  if (!result.noRoom) return result;
  return await waitForRoom({ term, key: data.key, label }, outside)
    ? atWork(action, { term, record, label, turn, builds }, outside)
    : { stopped: "You stopped it before there was room on the disk.", asked: true };
}

/**
 * The same `term`, which keeps in the record who answered what, when, and how long the question waited for them. A
 * stage that asks something does not keep the others waiting.
 */
function keepingAnswers(term, record, { onAnswer }) {
  const { data } = record;
  /** A question that is asked again, by a factory started again for instance, waits since the first time. */
  const asked = async (question) => {
    if (Object.hasOwn(data.waiting ?? {}, question)) return;
    data.waiting = { ...data.waiting, [question]: new Date().toISOString() };
    await record.save();
  };
  const keep = async (question, answer, later) => {
    if (answer === undefined) return answer;
    onAnswer();
    data.answers = [...data.answers ?? [], { question: oneLine(question), answer: oneLine(answer), by: data.operator,
      at: new Date().toISOString(), waitedMs: later || !data.waiting?.[question] ? undefined
        : Date.now() - Date.parse(data.waiting[question]) }];
    if (!later) delete data.waiting?.[question];
    await record.save();
    return answer;
  };
  const kept = { ...term,
    ask: async (title, choices, ...rest) => {
      // Someone else is waited for: it does not count as time that the operator let it wait.
      if (rest[0]?.waits) delete data.waiting?.[title];
      else await asked(title);
      const ask = async () => {
        const choice = await term.ask(title, choices, ...rest);
        await keep(title, choices[choice], choice === "q");
        return choice;
      };
      if (!kept.aside) return ask();
      // With `ends`, the stage has nothing left to do once they answer "later".
      const { ends } = rest[0] ?? {};
      return kept.aside(ask, (choice) => Boolean(ends) && choice === "q");
    },
    line: async (prompt, ...rest) => {
      await asked(prompt);
      return keep(prompt, await term.line(prompt, ...rest));
    } };
  return kept;
}

/** The record of `key`; undefined when there is none or it is damaged, which must not keep it from being set aside. */
const readable = async (key, root) => existsSync(join(root, "runs", key))
  ? openRecord(key, root).catch(() => undefined) : undefined;

/** Sets the run on `key` aside for good. The issue is nobody's again, unless its pull request is there. */
export async function setAside(key, say, outside = world) {
  await withLock(async () => {
    const record = await readable(key, outside.root);
    if (record && !record.data.publish?.url) await assign({ term: { say }, record, back: true }, outside);
    await archiveRecord(key, outside.root);
  }, outside.root, join("runs", `${key}.lock`));
}

/**
 * Starts, or goes on with, the run on `key`; `restart` sets the previous one aside. One that goes on because the
 * factory was `restarted` leaves out what is only worth it once, until it works or the operator answers. Resolves to
 * the exit code: 0 when the issue is refused or its pull request closed, 3 when the run stopped or waits for the
 * operator.
 */
export async function runIssue(key, given, { restart = false, restarted, proposed, taken: asked } = {},
  outer = world) {
  checkKey(key);
  const end = await withLock(async () => {
    const config = await outer.readConfig();
    await outer.loadTrackers();
    const repository = await outer.findRepository(key, config, outer.root);
    // What the factory proposes counts once the operator accepts it.
    const problem = proposed ? undefined : await tooMany(key, config.maxUnderWay, outer.root, { restart });
    if (problem) throw new Error(problem);
    // The new run answers for the issue that the previous one took.
    const { assigned, taken: before } = restart ? (await readable(key, outer.root))?.data ?? {} : {};
    // It may have other commits since.
    const taken = asked ?? (before && await outer.readTaken(`gh:${before.repository}#${before.number}`)
      .catch(({ message }) => {
        throw new Error(`${before.url} cannot be taken over again. ${message} Take ${key} off the board instead.`);
      }));
    if (restart) await archiveRecord(key, outer.root);
    const record = await openRecord(key, outer.root);
    const { data } = record;
    if (assigned) {
      data.assigned = assigned;
      await record.save();
    }
    if (taken) await takeOver(record, taken);
    data.repository = repository;
    data.operator ??= await outer.operator();
    // Kept now: what the factory proposes must not count as what the operator started.
    if (proposed) {
      data.proposed = proposed;
      await record.save();
    }
    given.follow?.(record);
    delete data.halted;
    let agreed = !restarted;
    const agree = () => {
      agreed = true;
    };
    const term = keepingAnswers(given, record, { onAnswer: agree });
    for (const talk of [data.triageTalk, data.talk]) {
      if (talk?.said.at(-1)?.by === "factory") talk.said.pop();
      if (talk?.said.at(-1)?.by !== "operator") continue;
      const text = giveBack(talk, "The factory stopped before.");
      await record.save();
      term.say(`The factory stopped before Claude answered. Your message was: ${text}`);
    }
    const outside = { ...outer, works: agree, isAgreed: () => agreed };
    const context = { term, record, config };
    // A run published before the factory watched its pull request.
    if (data.publish?.url && !data.publish.commits) {
      data.publish = { commits: [data.publish.commit], sent: data.publish.fix, ...data.publish };
    }
    // One that was stopped before its end was kept still has to give the issue back.
    const wasOver = finished(data) && Boolean(data.endedAt);
    const work = async () => {
      for (;;) {
        if (data.after?.done) {
          term.say(`\nThe pull request is merged: ${data.publish.url}`);
          return 0;
        }
        if (data.after) return closeOut(context, outside);
        const code = await decide(context, outside) ?? await prove(context, outside) ?? await repair(context, outside);
        if (code !== undefined) return code;
        // What comes up from now on is what the operator lets it watch for.
        agree();
        const end = await watch(context, outside);
        if (end !== undefined) return end;
      }
    };
    const code = await work();
    // Closing the issue chose who has it.
    if (data.outcome?.state === "refused" && !data.outcome.closed) await assign({ term, record, back: true }, outside);
    // What the board tells the operator, until they have seen it.
    if (!wasOver && finished(data)) {
      data.endedAt = new Date(outer.now()).toISOString();
      await record.save();
      await dropBuilt(record);
    }
    return code;
  }, outer.root, join("runs", `${key}.lock`));
  // The operator starts the issue again, from a question about its Triage.
  return end === "b" ? runIssue(key, given, { restart: true }, outer) : end;
}
