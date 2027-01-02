// A run after its merge: the issue in the tracker, the builds of each branch, the backports, and what people say.
import { readFile, writeFile } from "node:fs/promises";
import { BUILD_WAIT_MS, closePrompt, describeBranch, expectedTests, lessonsOf, lessonsPage } from "../after-merge.mjs";
import { READ_REMARKS, keepRemarks, lookForRemarks, releasedIn } from "../afterwards.mjs";
import { day } from "../ask-reviewer.mjs";
import { stillMarked } from "../conflict.mjs";
import { createProposed } from "../discuss.mjs";
import {
  FOLLOW_ANSWER, askAnswer, askFollow, followPrompt, headOf, isAgreed, isOpen as isUnderWay, nameOf, problemWithFollow,
  revertTexts, sameFiles, titleOf, withTestsRun,
} from "../follow-up.mjs";
import { askAboutChange, isWaiting, lookAtHold, readChange } from "../forum-wait.mjs";
import { CLOSE_ANSWER, askFields, fieldsToClose, problemWithClosing } from "../issue-fields.mjs";
import { inBrowser, isLarge, modulesOf, withBrowserTests } from "../modules.mjs";
import { maySend } from "../one-decision.mjs";
import { onlyTests } from "../only-tests.mjs";
import { riskOf } from "../plan.mjs";
import { closeOthers, editPost } from "../prepared.mjs";
import { poms, proveNewTests, verifyChange } from "../proof.mjs";
import { modelName, problemWithTexts } from "../publish.mjs";
import { jenkinsBuild, numberOf } from "../pull-request.mjs";
import { overall, silenceable } from "../respond.mjs";
import { CREATE_ISSUE, askedBefore } from "../review.mjs";
import { READ_TOOLS, WRITE_TOOLS } from "../session.mjs";
import { stageSession } from "../stage.mjs";
import { toldOf } from "../sum.mjs";
import { oneLine } from "../text.mjs";
import { goOnDoing, toldToDo } from "../told.mjs";
import { hasNoIssue, headline, startOf } from "../no-issue.mjs";
import { TELLS_NOTHING, isSecret, secretKey } from "../secret.mjs";
import { trackerOf } from "../trackers.mjs";
import { forbidden, problemWithUnnamed, runsByItself, toLookAt, weakened } from "../verify.mjs";
import { CREDIT } from "../writing.mjs";
import { QUIET_MS, authorLog, finishStage, inSandbox, isUnsent, waitForTests } from "./common.mjs";
import { discuss } from "./discuss.mjs";
import { leftOf, whyTelling } from "./private.mjs";
import {
  endComments, hearComments, keepSince, problemWithReplies, sendAnswer, toAnswer, whyRead,
} from "./follow-comments.mjs";

/** The branches that still have the fix: it was taken out of the others again. */
const withTheFix = ({ branches }) => branches.filter(({ verdict }) => verdict?.state !== "reverted");

/** The Close stage: a session that applies the rules of the knowledge base to facts read by a script. */
async function closing({ term, record, config }, outside) {
  const { data } = record;
  const { after } = data;
  const landing = { ...after, branches: withTheFix(after) };
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const others = landing.branches.flatMap(({ unreleased }) => unreleased);
  const { others: types, ...issue } = await outside.readClosing(data.key, others);
  const me = await outside.trackerUser(data.key);
  const { change, effect, affects } = toldOf(data);
  const prompt = await closePrompt({ key: data.key, title: data.title, issue: issue.now, operator: me,
    project: { versions: issue.versions.slice(-30), released: issue.released.slice(-30), components: issue.components },
    branches: landing.branches.map(({ name, version, unreleased }) => ({ name,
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
      const problem = problemWithClosing(answer, { ...issue, me }, landing);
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
  const branches = withTheFix(after);
  if (branches.length === 0) return true;
  if (!await finishStage({ term, record, config, id: "close", label: "Close", run: closing }, outside)) return false;
  const { answer } = data.stages.close.result;
  const followUps = after.followUps ??= [];
  for (const { branch, why } of config.stages.follow ? answer.backports ?? [] : []) {
    if (followUps.some((of) => of.kind === "backport" && of.branch === branch)) continue;
    followUps.push({ number: followUps.length + 1, kind: "backport", state: "todo", branch, why });
  }
  for (const branch of branches.filter(({ release }) => release === undefined)) {
    branch.release = await askVersion({ term, data, branch,
      proposed: answer.branches.find(({ name }) => name === branch.name) }, outside);
    if (branch.release === undefined) return false;
    await record.save();
  }
  let problem;
  for (;;) {
    const found = await outside.readClosing(data.key);
    const { changes: all, notes } = fieldsToClose(found, { landing: { branches }, ...answer });
    const changes = data.secret && !data.secret.restricted ? all.filter(({ field }) => TELLS_NOTHING.includes(field))
      : all;
    // A person can have closed it before the factory.
    const isClosed = found.now.resolution.length > 0;
    // Done once the issue no longer has the version.
    const left = (after.left ?? []).filter(({ version }) => !version || found.now.fix.includes(version))
      .map(({ note }) => note);
    if (changes.length === 0) {
      after.notes = [...left, ...notes];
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
      after.notes = [...left, ...notes, ...changes.filter((change) => !chosen.includes(change))
        .map(({ text }) => `Not done by the factory: ${text}`)];
      return true;
    } catch (error) {
      problem = oneLine(error.message);
    }
  }
}

/** Asks what to do about a red build. Resolves to it, or to undefined when the operator decides later. */
async function askRed({ term, key, branch, canFollow }) {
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
  const first = headline(data);
  const url = `https://github.com/${data.repository}.git`;
  const folder = record.path(`follow-${of.number}`);
  /** Whether it was made already, and someone asks for something about it. */
  const isChanged = (of.asked?.length > 0 && !of.anew) || Boolean(of.remarks);
  term.step(`${key}  ${oneLine(title)}\nFollow: preparing ${of.remarks ? "an answer to the comments on " : ""}${
    nameOf(of)}…`);
  await outside.openBranch({ clone: record.path("checkout"), folder, branch: of.branch,
    // What someone asks to change applies to the commit it was made on.
    keep: isChanged });
  const revert = of.kind === "revert";
  const picked = of.kind === "correction" ? { patch: Buffer.alloc(0), files: [], said: "" }
    : await outside.pickCommits({ checkout: folder, commits: of.commits, revert });
  if (of.kind !== "correction" && picked.patch.length === 0) {
    return { stopped: `There is nothing to do on ${of.branch}: its files are already like that.` };
  }
  const { fix: { result: { answer: fixed } }, reproduce: { result: { answer: reproduced } } } = data.stages;
  const file = record.path(`follow-${of.number}.patch`);
  const start = isChanged ? await readFile(file) : picked.patch;
  const alone = isLarge(config, data.repository);
  const check = async ({ patch, changes, answer, round }) => {
    const proofTests = revert ? [] : reproduced.tests;
    const modules = [...new Set([...modulesOf(changes, poms(folder, changes), alone),
      ...proofTests.filter((test) => !inBrowser(test)).map(({ module }) => module)])];
    return verifyChange({ term, record, config, folder, url, patch, changes, logName: `follow-check-${round}.log`,
      modules: modules.length > 1 ? modules.filter((one) => one !== ".") : modules, proofTests, mayBeSilent: revert,
      functionalTests: withBrowserTests(answer.functionalTests, proofTests) }, outside);
  };
  if (revert && picked.files.length === 0 && !isChanged) {
    // git did it alone: no session has anything to add.
    const answer = revertTexts({ first, noIssue: hasNoIssue(data), branch: of.branch, undone: undoneOn(data, of.branch),
      commits: of.commits, build: of.ci?.url });
    const changes = await outside.readChanges(folder, "HEAD", picked.patch);
    const checked = await check({ patch: picked.patch, changes, answer, round: `${data.stages.follow.attempts}-1` });
    if (checked.problem) return { stopped: `The branch does not build without the fix. ${checked.problem}` };
    await writeFile(file, picked.patch);
    return { answer, checked };
  }
  const model = modelName(await authorLog(record));
  const { change, effect, approach } = fixed;
  const secret = isSecret(data);
  const prompt = await followPrompt({ kind: of.kind, branch: of.branch, key, writtenBy: model,
    title: secret ? first.slice(startOf(data).length) : title,
    ...hasNoIssue(data) && { noIssue: true, commitStartsWith: first },
    commits: of.commits, conflicts: picked.files, gitSays: picked.said, asked: of.asked, why: of.why,
    comments: toAnswer(of),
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
        const unanswered = problemWithReplies(answer, of);
        if (unanswered) return { problem: unanswered };
        await writeFile(file, patch);
        if (of.remarks) {
          await keepSince({ record, of }, outside);
          // It was checked before it went out.
          if (!of.corrected) return { checks: of.kept.checks };
        }
        of.asMerged = of.kind === "backport" && picked.files.length === 0
          && sameFiles(changes, await outside.readChanges(folder, "HEAD", picked.patch));
        const marked = stillMarked(changes);
        const { functionalTests } = answer;
        const problem = (changes.length === 0 && "You changed nothing.")
          || (marked && `A conflict is still marked in ${marked}. Solve it, then remove its markers.`)
          || runsByItself(changes) || (of.kind === "correction" && forbidden(changes))
          || (!revert && problemWithUnnamed(changes, withBrowserTests(functionalTests, reproduced.tests)))
          || problemWithFollow(answer, { ...of, start: startOf(data) })
          || (!revert && problemWithTexts(answer, { first, model, url: secret }))
          || (secret && whyTelling(answer.commit, data))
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

/** Keeps in the record that `of` is `merged`: its commit is what counts on its branch from now on. */
function keepMerged({ data, of }, merged) {
  const { after } = data;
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
    const branch = after.branches.find(({ name }) => name === of.branch);
    branch.verdict = { state: "reverted" };
    const note = `The fix was taken out of ${of.branch}: open ${data.key} again, and correct its fix version.`;
    after.notes = [...after.notes ?? [], note];
    // It is still to do when the issue is updated for another branch.
    after.left = [...after.left ?? [], { note, version: branch.release }];
  }
}

/** Opens its pull request, under the operator's name. That of a private fix is a commit on its branch instead. */
async function sendFollowUp({ term, record, repository, of }, outside) {
  const { data } = record;
  const { key } = data;
  const checkout = record.path(`follow-${of.number}`);
  const patch = await readFile(record.path(`follow-${of.number}.patch`));
  term.step(`Follow: sending ${nameOf(of)}…`);
  if (!of.commit) {
    of.commit = await outside.makeCommit({ checkout, fix: patch, message: of.answer.commit });
    await record.save();
  }
  if (isSecret(data)) {
    const landed = await outside.land({ checkout, branch: of.branch, commit: of.commit, message: of.answer.commit });
    if (landed.conflict) {
      // It is prepared again, on the branch as it is now.
      of.state = "todo";
      delete of.commit;
      of.anew = true;
    } else keepMerged({ data, of }, landed);
    return record.save();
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
          { t: "try again", x: of.remarks ? "leave its comments to me" : "drop it", q: "decide later" },
          { view: "after", what: { t: "The factory prepares it again from the beginning.",
            x: of.remarks ? "Its pull request stays as it is. You answer there, and merge it yourself."
              : "It is not made. You can still make it yourself." } });
        if (choice === "t") continue;
        if (choice !== "x") return false;
        if (of.remarks) return leaveComments({ record, of });
        of.state = "dropped";
        await record.save();
        return true;
      }
      const { answer, checked } = data.stages.follow.result;
      Object.assign(of, { answer, checks: checked.checks, state: "ready" });
      delete of.anew;
      delete data.stages.follow.result;
      await record.save();
    }
    if (of.state === "ready" && of.remarks) {
      const why = await whyRead({ record, config, of });
      const choice = why.length > 0 ? await askAnswer({ term, key: data.key, of, why }) : of.merge ? "m" : "p";
      if (choice === undefined || choice === "q") return false;
      if (choice === "x") return leaveComments({ record, of });
      if (choice === "s") {
        const more = await term.line("\nWhat should be different? ", { cancel: true });
        if (more) Object.assign(of, { asked: [...of.asked ?? [], more], state: "todo" });
      } else Object.assign(of, { merge: choice === "m", state: "sending" });
      await record.save();
      if (of.state !== "sending") continue;
      if (why.length === 0 && (of.corrected || of.answer.replies.some(({ reply }) => reply.trim()))) {
        await term.tell(`${data.key}: Claude ${of.corrected ? "corrects" : "answers a comment on"} ${nameOf(of)
          }, as nothing about it needs you: ${of.url}`);
      }
    }
    if (of.state === "ready") {
      of.answer.body = isSecret(data) ? "" : withTestsRun(of.answer.body, of.checks);
      await record.save();
      const agreed = !isSecret(data) && isAgreed(of, { talk: data.talk,
        text: await readFile(record.path("pull-request.md"), "utf8").catch(() => undefined) });
      if (agreed) {
        await term.tell(`${data.key}: ${nameOf(of)} goes out, as you agreed in the pull request. It is merged once `
          + "its checks pass");
      }
      let message;
      const choice = agreed ? "m" : await askFollow({ term, key: data.key, of, direct: isSecret(data), take: (text) => {
        message = text;
      } });
      if (choice === undefined || choice === "q") return false;
      if (choice === "d") {
        data.after.words = message ?? await term.line("\nWhat do you want to ask or suggest? ", { cancel: true });
        return true;
      }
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
    if (of.state === "sending") {
      await (of.remarks ? sendAnswer : sendFollowUp)({ term, record, repository, of }, outside);
    }
    return true;
  }
}

/** What Claude is asked when something remains from the discussion of the merged fix. */
const GO_ON = "Go on with what we agreed about the merged fix. Prepare now all that remains, in the lists of your "
  + "answer: the factory can post a topic on the forum and follow its answers, open the issue again, comment on it, "
  + "create issues and make a change. Say only what I have to know.";
/**
 * Whether the discussion of the merged fix leaves something to do now. An older version of the factory did not ask
 * Claude: the operator then says it.
 */
const isUnsettled = ({ talk, forum }) => Boolean(talk?.said.at(-1)?.merged) && talk.remains?.length !== 0
  && !forum?.change;
const whatRemains = ({ remains }) => `${remains ? `Still to do about the merged fix: ${remains.length > 1
  ? remains.map((one, i) => `${i + 1}) ${one}`).join(" ") : remains[0]}`
  : "Claude's last answer, in the discussion below, ends with steps that nobody has prepared yet."
  } No backport goes out before that is settled.`;

const COMMENTED = "someone commented on it";
const LEFT = "its comments wait for you";
/** The operator answers there, and merges it. Resolves to true: nothing else is to do about it. */
async function leaveComments({ record, of }) {
  Object.assign(of, { needs: LEFT, merge: false });
  await endComments({ record, of });
  return true;
}

/**
 * Looks at its pull request: merges it when it may, has Claude answer what people write there, and tells once when it
 * needs the operator. Resolves to false when they decide later.
 */
async function watchFollowUp({ term, record, config, repository, of }, outside) {
  const { data } = record;
  const number = numberOf(of.url);
  const { state, head, checks, comments, base, conflict, merge: merged } =
    await outside.readPullRequest({ repository, number });
  if (state === "merged") keepMerged({ data, of }, merged);
  else if (state !== "open") of.state = "closed";
  else {
    const now = overall(checks);
    // An older version left the comments to the operator.
    if (of.needs === COMMENTED) delete of.needs;
    if (head === of.commit && of.needs !== LEFT) {
      if (!await hearComments({ term, record, config, repository, of, comments }, outside)) return false;
      if (of.remarks) return true;
    }
    const why = (head !== of.commit && "someone changed its branch")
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
  return true;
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
  if (hasNoIssue(record.data)) return record.save();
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
    const note = `${key} was not changed: ${oneLine(message)} Open it again in ${name} yourself${
      comment ? `, with this comment: ${comment}` : ""}.`;
    after.notes = [...after.notes ?? [], note];
    await term.tell(note);
  }
  await record.save();
}

/**
 * Once a change of the merged fix is proposed on the forum, opens the issue again with the address of the topic: once
 * for each topic, also after a stop in the middle. Not while the message may not be there.
 */
async function tellOfTopic({ term, record }, outside) {
  const { after, forum } = record.data;
  if (!forum?.change || forum.unsure || forum.held || after.proposedOn === forum.id) return;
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
      || (reopen && "r") || (isUnsettled(data) && "g") || ((news.length > 0 || topic) && "l") || (stays && "w")
      || (talk.said ? "n" : "d");
    const title = first === "l" ? `${news.length > 0 ? "someone wrote about the merged fix"
      : "the forum is to be read about the merged fix"}. What now?`
      : first === "d" ? "what do you want to ask about the merged fix?" : "what follows from Claude's answer?";
    let message;
    const choice = toldToDo(talk) ?? await term.ask(`${key}: ${title}`, {
      ...wanted.length > 0 ? { y: proposed.length > 0 ? "do what Claude proposes" : "change what we agreed" } : {},
      ...posts.length > 0 ? { p: "read the message again, then post it" } : {},
      ...issues.length > 0 ? { i: CREATE_ISSUE } : {},
      ...reopen ? { r: `open ${key} again` } : {},
      ...first === "g" ? { g: "have Claude prepare these steps" } : {},
      ...stays ? { w: waits ? "wait for the forum" : `leave ${key} open` } : {},
      ...news.length > 0 || topic ? { l: "have Claude look into it" } : {},
      d: "ask Claude", n: "nothing more to do", q: "decide later" },
    { proposal: { y: "Have the factory make this change?", p: "Post this message?", i: "Create this issue?",
        r: `Open ${key} again?`, g: "Have Claude prepare the next steps?", l: "Have Claude look into it?",
        n: "Is there nothing more to do?",
        w: waits ? "Keep waiting for the forum?" : `Leave ${key} open?` }[first],
      view: "after", main: first, why: first === "g" ? whatRemains(talk) : news.length > 0 ? after.said
        : undefined, what: {
      g: "Claude writes what these steps need, such as a topic for the forum or a comment. Nothing is sent: this page "
        + "then shows you each one, with a button to send it.",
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
    if (choice === "g") {
      after.words = GO_ON;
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
      if (data.talk) Object.assign(data.talk, { toApply: [], proposed: [], posts: [], issues: [], reopen: false,
        remains: [] });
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
      Object.assign(talk, { toApply: [], proposed: [], remains: [] });
      // Another change can still be discussed there.
      if (!waits) {
        delete after.keptOpen;
        delete data.forum;
      }
      change(wanted);
      await openAgain({ term, record }, outside);
    }
    const { talk: { toApply: more, proposed: others, posts: unsent, issues: toCreate } } = data;
    if (!data.talk.reopen && !isUnsettled(data)
      && [more, others, unsent, toCreate, after.news].every((list) => !list?.length)) return end();
  }
}

/**
 * What is left once the pull request is merged: the issue, and CI on each branch that has the fix. A backport
 * made meanwhile is followed too. Resolves to the exit code.
 */
export async function closeOut({ term, record, config }, outside) {
  const { data } = record;
  const { after } = data;
  const repository = data.repository;
  // The pull request of a private fix is in another repository, which is deleted.
  const number = isSecret(data) ? undefined : numberOf(data.publish.url);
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
  const mayStart = ({ kind, url }) => kind !== "backport" || Boolean(url)
    || (isSettled() && ["green", "others", "none"].includes(after.branches[0]?.verdict?.state));
  /** One that comes again waits for the one before on its branch. */
  const isNext = (of) => !of.again || !followUps.some((other) => other !== of && other.kind === "backport"
    && other.branch === of.branch && other.number < of.number && isUnderWay(other));
  const isLost = ({ kind, url }) => kind === "backport" && !url && Boolean(after.branches[0]?.verdict?.left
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
    if (after.words || after.talks || isUnsettled(data) || askAboutChange(data.forum, outside.now())) {
      if (!await talkMerged({ term, record, config, change }, outside)) return 3;
      shown = undefined;
    }
    // What stops the Close stage stops the run: trying it again costs a session.
    const where = whereItIs();
    if (isToClose()) {
      if (!hasNoIssue(data) && !await closeIssue({ term, record, config }, outside)) return 3;
      await closeOthers({ term, record }, outside);
      after.asked = where;
      await record.save();
      shown = undefined;
    }
    try {
      const landing = await outside.readLanding({ repository, number, start: startOf(data), merge: after.merge });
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
        if (!await watchFollowUp({ term, record, config, repository, of }, outside)) return 3;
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
      if (next.kind === "backport" && next.state === "todo" && !next.again && !next.url) {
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
    const forum = data.forum?.change
      && (data.forum.held ? "a moderator of the forum" : `the forum, until ${day(data.forum.waits.until)}`);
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
  if (isSecret(data)) after.notes = [...after.notes ?? [], ...leftOf(data, secretKey(data))];
  after.done = new Date(outside.now()).toISOString();
  await keepLessons();
  await term.tell(`${data.key}: the fix is merged, and followed to its end`);
  return 0;
}
