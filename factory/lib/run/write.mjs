// What a run writes: the test that shows the bug, the plan of a high-risk change, and the fix with its checks.
import { readFile, writeFile } from "node:fs/promises";
import { FIX_SESSION } from "../discuss.mjs";
import { NEEDS_NEW_CODE, NOTHING_TO_REPRODUCE, isFeature } from "../feature.mjs";
import { correctPrompt, fixPrompt } from "../fix.mjs";
import { inBrowser, isLarge, modulesOf, withBrowserTests } from "../modules.mjs";
import { asFix, caughtBy, onlyTests, onlyTestsPrompt, problemWithMistake, splitMistake } from "../only-tests.mjs";
import { isSilent } from "../patches.mjs";
import { isFunctional, isPom, isTest } from "../paths.mjs";
import {
  PLAN_ANSWER, cannotTake, hasPlan, isHigh, mustPlan, planDetails, planPrompt, planScreen, planTalkPrompt, reopenPlan,
  riskOf,
} from "../plan.mjs";
import { checkOnlyTests, loadBrowser, poms, proveCaught, proveNewTests, proveRed, verifyChange } from "../proof.mjs";
import { REPRODUCE_ANSWER, browserRules, problemWithFiles, reproduceDetails, reproducePrompt } from "../reproduce.mjs";
import { silenceable } from "../respond.mjs";
import { askedBefore, hash, proofChanged } from "../review.mjs";
import { writePage } from "../screens.mjs";
import { IS_SECRET, mayBeSecurity } from "../secret.mjs";
import { READ_TOOLS, WRITE_TOOLS } from "../session.mjs";
import { allPicturesOf, shown } from "../show.mjs";
import { unpublishedText } from "../snapshots.mjs";
import { stageSession } from "../stage.mjs";
import { hasNoIssue } from "../no-issue.mjs";
import { asAuthor, caughtIn, provenBy, startFromPull } from "../taken.mjs";
import { oneLine } from "../text.mjs";
import { picturesTried } from "../try.mjs";
import {
  addedTests, browserTestsBeside, functionalContent, newBrowserTests, olderClasses, problemWithFix,
  problemWithNewBrowserTests, raisedRisk, isFileOf, renderingTests, ownRules, testFiles,
} from "../verify.mjs";
import {
  SESSION, answerIn, approvedPlan, finishStage, fixSession, inSandbox, keepSession, keepToDiscuss, keptIssue, mistakeOf,
  stopAtVulnerability, withFiles,
} from "./common.mjs";

/** Asked once of a session that says so: the run ends when it says it again. */
const IS_VULNERABILITY = "You name `security` in the `kinds` of `tier`: the factory then stops for good, as a public "
  + "pull request would tell everyone of a vulnerability. Keep it only when someone can already see or do what they "
  + "must not, in the code without your change, and say in `why` who and how. What a mistake in your change could "
  + "cause is not one: name the other kinds for it. If you made no change because of it, make it now.";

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

const PLAN_SESSION = { session: "planSession", file: "plan-session.tar" };

/** The rules of the Plan stage, with all that it must know. */
async function rulesOfPlan(record) {
  const { data } = record;
  const { triage: { result: { answer: triaged } }, reproduce: { result: { answer: reproduced } } } = data.stages;
  return planPrompt({ issue: await keptIssue(record), triage: triaged, reproduce: reproduced, risk: riskOf(data),
    previous: data.plan?.previous }, data.plan?.asked);
}

/**
 * Runs `ask(name)` in a sandbox with the code that the plan is about, and the files that were `said` before. It is
 * `small` for one that builds nothing. Nothing that it writes there is kept.
 */
async function withPlanned({ record, config, small, said = [] }, ask, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path(data.review?.sentPatch ?? "reproduce.patch"));
  const name = `factory-${data.key.toLowerCase()}-plan`;
  return inSandbox(name, { record, config, folder, url, small }, async () => {
    if (patch.length > 0) await outside.sendPatch(name, patch);
    return withFiles({ record, name, of: "plan", said }, () => ask(name), outside);
  }, outside);
}

/** The Plan stage of a high-risk change. */
async function plan({ term, record, config }, outside) {
  const { data } = record;
  const prompt = await rulesOfPlan(record);
  term.step(`${data.key}  ${oneLine(data.title)}\nPlan: preparing the sandbox…`);
  const { result, shown: drawn } = await withPlanned({ record, config }, (name) => stageSession({
    term, record, config, id: "plan", label: "Plan", name, prompt, schema: PLAN_ANSWER, tools: READ_TOOLS,
    keep: keepToDiscuss({ record, name, ...PLAN_SESSION }, outside),
  }, outside), outside);
  // What was said of an earlier plan is not about this one.
  if (data.planTalk && !result.stopped) data.planTalk.since = data.planTalk.said.length;
  return { ...result, drawn };
}

/**
 * Has the session that made the plan answer a message of the operator, who has not decided yet, and correct the plan.
 * As it builds nothing, it does not wait for its turn.
 */
async function discussPlan({ term, record, config }, message, outside) {
  const { data } = record;
  const talk = data.planTalk ??= { said: [] };
  const { answer: known, drawn } = data.stages.plan.result;
  data.stages.plan.attempts += 1;
  await answerIn(talk, { term, record, message, ...PLAN_SESSION, work: async (from, said) => {
    // What was said before is about an earlier plan.
    const { since = 0 } = talk;
    const prompt = planTalkPrompt({ message,
      ...!from && { rules: await rulesOfPlan(record), known, said: said.slice(since) } });
    // The drawing of the plan comes first: see madeFile().
    const files = [{}, drawn ?? {}, ...said.map((one, at) => at < since ? {} : one)];
    return withPlanned({ record, config, small: true, said: files }, async (name) => {
      if (from) await outside.restoreSession(name, await readFile(record.path(PLAN_SESSION.file)));
      return stageSession({
        term, record, config, id: "plan", label: "Discussion", name, prompt, schema: PLAN_ANSWER, tools: READ_TOOLS,
        from, quiet: true, keep: keepToDiscuss({ record, name, ...PLAN_SESSION }, outside),
        check: async ({ reply }) => reply.trim() ? {} : { problem: "You did not answer the operator in `reply`." },
      }, outside);
    }, outside);
  }, keep: (result) => {
    const { reply, ...answer } = result.answer;
    data.stages.plan.result = { ...result, answer, drawn };
  } });
}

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

export async function fix({ term, record, config }, outside) {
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
  let confirmed = false;
  const check = async (answer, { base, round, take = () => outside.takePatch(name, base, folder) }) => {
    const approved = data.plan?.approved?.kinds;
    const allowed = approved && mayBeSecurity(data) ? [...approved, "security"] : approved;
    const replan = (risk) => {
      reopenPlan(data, risk);
      return { stop: `It needs a plan that you approve. ${risk.why}` };
    };
    if (answer.outcome === "cannot" && !allowed
      && (onlyTests(data) || hasNoIssue(data) || !isHigh(answer.tier))) {
      return { stop: `It could not be fixed: ${answer.problem}` };
    }
    const { patch, changes } = await take();
    await writeFile(record.path("fix.patch"), patch);
    // XWiki would run the same program with it.
    const silent = await isSilent(folder, patch, outside.comparePatches, base);
    // There is no code to plan: problemWithFix() refuses any other change.
    const raised = onlyTests(data) || silent ? undefined : raisedRisk({ changes, answer, allowed });
    if (raised) {
      const cannot = cannotTake(data, raised.kinds);
      if (!cannot && !hasNoIssue(data)) return replan(raised);
      const isSecret = raised.kinds.includes("security") && !mayBeSecurity(data);
      if (isSecret && !confirmed) {
        // It ends the run: the session may have named what a mistake in its change could do.
        confirmed = true;
        return { ask: IS_VULNERABILITY };
      }
      if (cannot) {
        // What else prevents it still does once the operator lets it go on.
        const others = isSecret ? cannotTake(data, raised.kinds.filter((kind) => kind !== "security")) : cannot;
        return { stop: [isSecret && IS_SECRET, others, raised.why].filter(Boolean).join(" "),
          vulnerability: isSecret && raised.why };
      }
      // The operator reads it with the change: there is no plan to approve.
      if (!data.raised?.some(({ why }) => why === raised.why)) data.raised = [...data.raised ?? [], raised];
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
      high: hasPlan(data), testsOnly: onlyTests(data), feature: isFeature(data), noIssue: hasNoIssue(data),
      // The operator chose what their own change silences, which can be all that it is for.
      silenced: [...silenceable(data), ...ownRules(data)] })
      ?? problemWithNewBrowserTests(changes, proofTests)
      ?? await outside.problemWithNames({ checkout: folder, base, functionalTests: answer.functionalTests, changes });
    if (problem) return { problem };
    if (chosen || moved || proofChanged(changes, proven) || proofIn(changes).length > proven.length) {
      const wrong = await proveAgain({ base, patch, changes, guards: answer.guards ?? [], round, chosen });
      if (wrong) return wrong;
    }
    const without = await proveNewTests({ term, record, config, folder, url, base, patch, changes, round,
      proven: reproduced.tests, guards: answer.guards, mayPass: hasNoIssue(data) }, outside);
    if (without.problem) return without;
    const inXWiki = silent ? [] : answer.functionalTests;
    // Those that passed on the same code, but for the unit tests, have nothing new to say.
    const contentOn = (commit) => hash(JSON.stringify([commit, inXWiki, functionalContent(changes)]));
    let of = contentOn(base);
    const known = data.functional?.of === of;
    const verify = (what, logName, functionalTests) => verifyChange({ term, record, config, folder, url, patch: what,
      changes, logName, modules: modulesOf(changes, poms(folder, changes), alone), proofTests: reproduced.tests,
      functionalTests }, outside);
    let result = await verify(patch, `fix-check-${round}.log`, known ? [] : inXWiki);
    const newer = result.problem && alone && await checkOnMain({ base, patch, changes, round, guards: answer.guards,
      verify: (what) => verify(what, `fix-check-${round}-main.log`, inXWiki) });
    if (newer) {
      ({ result } = newer);
      of = contentOn(newer.onto);
    }
    if (result.problem && alone) {
      result = { ...result, problem: result.problem + unpublishedText(await outside.unpublished(folder)) };
    }
    if (!result.problem && !result.stop && !result.notRun?.length && !result.red) data.functional = { of };
    const texts = onlyTests(data) ? [] : [...renderingTests(changes, proven),
      // The class of the test of the bug is the only one with a browser that runs without the fix.
      ...isFeature(data) || !proofTests.some(inBrowser) ? newBrowserTests(changes) : []];
    const unproven = texts.length > 0 && `Not run without the ${isFeature(data) ? "change" : "fix"}, `
      + `so they may not test it: ${texts.join(", ")}.`;
    const earlier = ({ select }) =>
      `Functional test ${select} passed on an earlier version of this fix: only unit tests changed since.`;
    const shows = isFeature(data) && without.unbuilt ? NEEDS_NEW_CODE : without.check;
    const caught = onlyTests(data)
      && caughtBy(reproduced.tests, data.stages.reproduce.result.checked.caughtToo);
    return { ...result, proven: Boolean(caught || without.red), checks: [caught || shows, reproduced.replaced
      && `In place of the first test, as you asked, the bug is proven by ${
        reproduced.tests.map(({ class: name, method }) => `${name}#${method}`).join(", ")}, red without the fix.`,
      unproven, ...result.checks, silent && "No functional test was run: only comments and annotations change.",
      ...known ? inXWiki.map(earlier) : []].filter(Boolean) };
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

/** Keeps the proven failure in a file. Nothing is asked: the fix can start. */
async function writeReproducePage(record, { answer, checked }) {
  const screen = { fields: [["Test", answer.scenario], ["Result", answer.result]], watchOut: answer.watchOut };
  await writePage(record, "reproduce.md", { ...screen, details: reproduceDetails(answer, checked.failures) });
}

/**
 * The Reproduce stage, whose failure to reproduce ends the run once the operator agrees. Resolves to the exit code
 * when the run goes no further.
 */
export async function prove({ term, record, config }, outside) {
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
      await writeReproducePage(record, result);
    }
    if (!data.stages.fix?.result && !data.review) await writeReproducePage(record, result);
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
  }
  await record.save();
  if (choice === "t") return prove({ term, record, config }, outside);
  return choice === "e" ? 0 : 3;
}

/**
 * Has a high-risk change planned, as often as the operator sends the plan back, and discussed as long as they want.
 * Resolves to the exit code when the run goes no further, and to undefined once the fix can be written.
 */
export async function agreeOnPlan({ term, record, config }, outside) {
  const { data } = record;
  while (mustPlan(data)) {
    if (!await finishStage({ term, record, config, id: "plan", label: "Plan", run: plan }, outside)
      || await stopAtVulnerability({ term, record, config, id: "plan", label: "Plan" }, outside)) return 3;
    const { answer } = data.stages.plan.result;
    const risk = riskOf(data);
    const cannot = answer.outcome === "cannot" ? "No plan was found." : cannotTake(data, risk.kinds);
    const screen = { ...planScreen(answer), details: planDetails(answer, risk) };
    await writePage(record, "plan.md", screen);
    outside.waits?.();
    let message;
    const write = { choice: "t", take: (text) => {
      message = text;
    } };
    const choice = await term.ask(`${data.key}: ${cannot ? "what to do without a plan" : "approve this plan"}?`, {
      ...cannot ? {} : { a: "approve" }, s: "send back",
      // One that is published is ended on its pull request.
      ...data.publish?.url ? {} : { r: "stop here for good" }, t: "discuss", q: "decide later" }, { view: "plan", write,
      what: { a: "Claude writes the fix as planned. You review it before anything goes out.",
        s: "You say what is wrong, and Claude makes another plan.",
        r: "The run ends, and you say why. The issue does not change.",
        t: "You ask or correct something. Claude answers, and changes the plan if needed." } });
    if (choice === "t") {
      message ??= await term.line("\nWhat do you want to ask or correct? ", { cancel: true });
      if (message) await discussPlan({ term, record, config }, message, outside);
      continue;
    }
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
      return 3;
    }
    await record.save();
    if (choice === "r") return 0;
  }
  return undefined;
}
