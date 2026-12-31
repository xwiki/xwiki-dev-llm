// What another session does with a fix before the operator sees it: it reviews it, and looks at what else uses it.
import { hasNoIssue } from "../no-issue.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { expectedOf } from "../expected.mjs";
import { isFeature } from "../feature.mjs";
import { runUses } from "../proof.mjs";
import { askedBefore, hash, sendBack } from "../review.mjs";
import {
  REVIEW_ANSWER, addFindings, describeFinding, openFindings, problemWithReview, reviewerPrompt,
} from "../reviewer.mjs";
import { READ_TOOLS } from "../session.mjs";
import { stageSession } from "../stage.mjs";
import { oneLine } from "../text.mjs";
import { brokenUses, idOf, problemWithUses, settleOwn, testsOfUses } from "../uses.mjs";
import { functionalContent } from "../verify.mjs";
import { approvedPlan, finishStage, inSandbox, mistakeOf, withOperators } from "./common.mjs";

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
    // Not that it was a pull request of the operator: it says nothing of the fix.
    issue: withOperators({ before: data.before }, JSON.parse(await readFile(record.path("issue.json"), "utf8"))),
    evidence: {
      testsOfTheBug: proof.answer.tests, failuresBeforeTheFix: proof.checked.failures, checks: checked.checks,
      ...await mistakeOf(record),
    },
    expected: expectedOf(data), somethingNew: (isFeature(data) && !hasNoIssue(data)) || undefined,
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
 * Has another session review the fix, and sends it back with what it found, the nits too: the operator should not have
 * to ask for them. The last review the factory does by itself leaves what it finds to them. Code that was written
 * because of what the tester saw gets one more, when something important is wrong with it. Resolves to "sent",
 * "stopped", or "ready" for the operator.
 */
export async function reviewAlone({ term, record, config }, outside) {
  const { data } = record;
  // The author of the fix says that what broke elsewhere is not its fault: the code is the one just reviewed.
  if (data.review?.reviewed) {
    const { of, result } = data.review.reviewed;
    delete data.review.reviewed;
    const isSame = of === hash(await readFile(record.path("fix.patch")));
    if (isSame) data.stages.review.result = { ...result, added: [] };
    await record.save();
    if (isSame) return "ready";
  }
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

/** How long a functional test that could not run is left alone, unless another Docker image is known since. */
const AGAIN_MS = 24 * 3_600_000;

/**
 * Runs the functional tests of what else uses what the fix touches, and sends it back when it breaks one, unless it
 * comes back unchanged: its author says that it is not its fault, and the operator is told. Those that ran with the
 * same code are not run again, nor those that could not run a short time ago. That none can run never stops the run:
 * the operator is told. Resolves as reviewAlone() does.
 */
export async function usesAlone({ term, record, config }, outside) {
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
  if (broken.length === 0 || rounds >= limits.rounds || data.stages.uses.sent === hash(patch)) return "ready";
  term.step("Other uses: the fix breaks another feature, so it goes back…");
  data.stages.uses.rounds = rounds + 1;
  data.stages.uses.sent = hash(patch);
  data.review ??= { round: 1, comments: "" };
  const { result } = data.stages.review;
  await sendBack(record, patch, { broken });
  data.review.reviewed = { of: hash(patch), result };
  await record.save();
  return "sent";
}
