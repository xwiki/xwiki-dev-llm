// What a run does outside its own logic: on GitHub, in JIRA, in git and in the sandboxes. The tests replace it.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { addAccess, allowAccess, takeRefusals } from "../access.mjs";
import { createAdvisory, findAdvisory, isAdmin, openFork, readPolicy, whyNoSecurity } from "../advisory.mjs";
import { checkBranch, readLanding } from "../after-merge.mjs";
import { judgeRemarks, readRemarks } from "../afterwards.mjs";
import { askReview, whoKnows, whyNotAsk } from "../ask-reviewer.mjs";
import { commitOf } from "../care.mjs";
import { causeOf } from "../ci-cause.mjs";
import { mergeIntoMain, moveOnto, moveToMain } from "../conflict.mjs";
import { isMerged, isOpen, proveCorrection } from "../correct.mjs";
import {
  approvePull, describePull, nameEntry, partsOf, postReview, postText, readAccount, readEntry,
} from "../entry.mjs";
import { openBase, ownChange } from "../finish.mjs";
import { openBranch, pickCommits } from "../follow-up.mjs";
import { judgeAnswers } from "../forum-wait.mjs";
import { canPost, findTopic, postProposal, readTopic } from "../forum.mjs";
import { browsersIn, knownImages } from "../images.mjs";
import { easiestIssues } from "../intake.mjs";
import { checkIsolation, isFine } from "../isolation.mjs";
import { addFact } from "../knowledge.mjs";
import { alreadyReported } from "../known-issues.mjs";
import { sendRuns } from "../learn.mjs";
import { sendFiles, takeFiles } from "../made.mjs";
import { dependentsOf, hasBrowserTests, isLarge, scriptModules } from "../modules.mjs";
import { giveNode } from "../node.mjs";
import { giveDownloads } from "../offline.mjs";
import { makeMistake } from "../only-tests.mjs";
import { boxLogin, ownLogin } from "../own-login.mjs";
import { comparePatches, limitPatch } from "../patches.mjs";
import { hidePullRequest } from "../policy.mjs";
import { readPlace, sendPost } from "../prepared.mjs";
import { findRepository, findTarget, foundRepositories, listRepositories } from "../projects.mjs";
import { checkBase, makeCommit, readBranches, sendPullRequest } from "../publish.mjs";
import { land } from "../land.mjs";
import { explainCheck, mergePullRequest, pushCommit, readPullRequest, sendReply } from "../pull-request.mjs";
import { withClones } from "../queue.mjs";
import { factoryRoot } from "../record.mjs";
import { replay, writeRules } from "../replay.mjs";
import { countNewer } from "../restart.mjs";
import { checkRed } from "../reproduce.mjs";
import { openCopy, openEditor, readEdits, showDiff } from "../review.mjs";
import {
  CHECKOUT, createSandbox, readChanges, removeSandbox, removeSandboxes, sendCommits, sendImages, sendPatch, takePatch,
} from "../sandbox.mjs";
import { run, sbx } from "../sbx.mjs";
import { SECURITY, restoreSession, runSignedIn, saveSession, securityPlugin, sendPlugin } from "../session.mjs";
import { freeGigabytes } from "../setup.mjs";
import { giveRecorder, keepBuilt, openSites, sendPictures, startSites, takePictures } from "../show.mjs";
import { refreshSnapshots, unpublished } from "../snapshots.mjs";
import { joinPull, readTaken } from "../taken.mjs";
import { chooseJava, ensureTemplate, dropTemplates, giveXWiki, hasTemplate, sayHowToBuild, templateName } from "../template.mjs";
import { loadTrackers, trackerOf, trackers } from "../trackers.mjs";
import { bringCode, dropCode } from "../tidy.mjs";
import { openPullRequests } from "../triage.mjs";
import { hideCode } from "../try.mjs";
import {
  checkNewTests, checkUses, problemWithNames, buildDependents, redWithout, checkWithout, scriptsWithout, verify,
} from "../verify.mjs";
import { readCredits, readPulls } from "../watch.mjs";
import { dailyClose } from "../waiting.mjs";

const CONFIG = new URL("../../config.json", import.meta.url);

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
 * the web to one says which, or that there is none. A `small` one leaves room for another that works. With
 * `security`, it has the plugin of the security team too, when the operator has it.
 */
export async function prepare(name,
  { folder, url, plugin = true, web = plugin, hide, small = false, security = false }) {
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
    if (!control) throw new Error("The isolation check could not see its own server");
    if (!ok) {
      const wrong = findings.filter((finding) => !isFine(finding)).map(({ route, detail }) => `${route} (${detail})`);
      throw new Error(`The sandbox was not proven isolated: ${wrong.join(", ")}`);
    }
    for (const rule of (hide ?? []).flatMap((one) => hidePullRequest(name, one))) await sbx(rule);
    if (plugin) {
      await sendPlugin(name);
      const folder = security && await securityPlugin();
      if (folder) await sendPlugin(name, run, { folder, to: SECURITY });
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
  now: Date.now, root: factoryRoot(), login: ownLogin, boxLogin, countNewer: () => countNewer(),
  freeGigabytes, bringCode: (record, outside) => bringCode(record, outside), dropCode: (folder) => dropCode(folder),
  dropTemplates: (root) => dropTemplates(root),
  readConfig, allowAlways, ...trackers,
  openPullRequests, prepare,
  checkout: inClone(checkout), checkoutPrivate: inClone(checkoutPrivate), openBase: inClone(openBase),
  ownChange: inClone(ownChange), joinPull: inClone(joinPull), makeMistake: inClone(makeMistake), readTaken,
  readyTemplate, findRepository, findTarget, listRepositories, foundRepositories, alreadyReported, easiestIssues,
  judgeAnswers, readRemarks, judgeRemarks,
  loadTrackers: () => loadTrackers(factoryRoot()),
  whyNoSecurity: (repository) => whyNoSecurity(repository),
  takeRefusals, allowAccess, runSession: (name, asked) => runSignedIn(name, asked), saveSession, restoreSession,
  removeSandbox, removeSandboxes, takePatch,
  readChanges, sendPatch,
  sendImages, giveDownloads: (name) => giveDownloads(name), knownImages: () => knownImages(), browsersIn, checkRed,
  verify, checkUses, dependentsOf, buildDependents,
  redWithout, hasBrowserTests, scriptModules, scriptsWithout, checkWithout, problemWithNames, checkNewTests,
  comparePatches, limitPatch, canPost, findTopic, postProposal, readTopic, partsOf, readEntry, nameEntry, postReview,
  postText, approvePull, describePull, readAccount, readPulls, readCredits,
  readPlace, sendPost,
  openCopy: inClone(openCopy), readEdits, showDiff, openEditor,
  editor: () => process.env.XWIKI_FACTORY_EDITOR, makeCommit: inClone(makeCommit), checkBase: inClone(checkBase),
  readBranches, pickCommits: inClone(pickCommits), openBranch: inClone(openBranch),
  unpublished, mergeIntoMain: inClone(mergeIntoMain), moveOnto: inClone(moveOnto), moveToMain: inClone(moveToMain),
  whoKnows, whyNotAsk, askReview,
  sendPullRequest, readPullRequest, mergePullRequest, explainCheck, pushCommit: inClone(pushCommit), sendReply,
  readPolicy: () => readPolicy(), findAdvisory, createAdvisory, openFork, isAdmin, land: inClone(land),
  operator,
  startSites, giveRecorder, keepBuilt, openSites, takePictures, sendPictures, hideCode, sendFiles, takeFiles,
  trackerUser, keepTrackerUser,
  commitOf, readLanding, checkBranch, causeOf, sendRuns,
  isOpen, isMerged, proveCorrection, replay, writeRules, addFact, dailyClose,
};
