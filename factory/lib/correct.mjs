// The factory corrects itself: a session changes its program, or what a stage is told, for a finding of its reviews, or
// proposes the rule on XWiki that was missing. The operator chooses the finding, or the factory takes the first one
// that waits when `auto` is set. The change is proven in sandboxes, by tests or by the stage run again. It goes out as
// a pull request only when the operator asks for it, and they merge it. This machine runs none of that code.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { BACKLOG, KNOWLEDGE_ANSWER, factTexts, problemWithFact } from "./knowledge.mjs";
import {
  FACTORY, askSession, copyRuns, pullRequestsOn, readReviews, runsOf, withReviews,
} from "./learn.mjs";
import { codeIn } from "./one-decision.mjs";
import { gh } from "./pull-request.mjs";
import { modelName, quiet } from "./publish.mjs";
import { writeJson } from "./record.mjs";
import { REPLAYED, whyNoReplay } from "./replay.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn, run } from "./sbx.mjs";
import { upTo } from "./schema.mjs";
import { WRITE_TOOLS } from "./session.mjs";
import { oneLine } from "./text.mjs";
import { asData, stageRules } from "./writing.mjs";
import { issueUrl } from "./trackers.mjs";

const list = { type: "array", items: upTo(400), maxItems: 6 };

export const CORRECT_ANSWER = { type: "object", additionalProperties: false,
  required: ["outcome", "problem", "title", "commit", "description", "clarifications"],
  properties: { outcome: { type: "string", enum: ["done", "blocked"] }, problem: upTo(600), title: upTo(100),
    commit: { ...list, minItems: 1 }, description: upTo(1500), clarifications: list } };

const TESTS = /^tests\/factory\/[\w-]+\.test\.mjs$/;
/** What keeps a sandbox closed or a run private, and what is downloaded or allowed on this machine. */
const CLOSED = new RegExp("^factory/(lib/(access|advisory|isolation|policy|sandbox|sbx|secret|session|template)\\.mjs"
  + "|lib/run/private\\.mjs|stages/(advisory|private)\\.md|config\\.json|template/|review/)");
/** The same, in the lines of a file that has much else. */
const OPENS = new RegExp("\\b(createSandbox|allowAccess|allowAlways|allowedAccess|checkIsolation|hidePullRequest"
  + "|prepare|pullRequestsO[fn]|asSecret|is(Secret|Private|Confidential)|goPrivately|mayBeSecurity"
  + "|whyNoSecurity|land)\\b"
  + "|\\b(web|plugin)\\s*[:=]|\\bhide\\s*[:=,)}]");
const HAS_SUCH_LINES = /^factory\/lib\/(correct|issue-run|learn|proof|replay|run\/[\w-]+|stage)\.mjs$/;
/** The program, whose files can all judge the work of the sessions or act on it, but for those that only show it. */
const PROGRAM = /^factory\/lib\//;
const ONLY_SHOWS = /^factory\/lib\/(live|notes|report|screens)\.mjs$/;

/** The files that say what the session of `stage` is told. The last one is for every stage. */
const rulesOf = (stage) => [`factory/stages/${stage}.md`, "factory/stages/writing.md"];
/** How often the stage must do without the error, with the change. */
const TIMES = 2;

/** The kinds of findings whose correction changes the shape of the code, and nothing of what it does. */
const RESHAPES = ["design", "architecture"];

/** By how many lines of code the changes make the program longer, without its tests, its comments nor its texts. */
export const growth = (changes) => changes.filter(({ path }) => /^factory\/(lib|web)\//.test(path))
  .reduce((sum, { path, added, removed }) => sum + codeIn(path, added) - codeIn(path, removed), 0);

/**
 * Why these changes cannot be a correction; undefined when they can. `stage` is the one that is run again to prove
 * them, if any: only what else they change needs a test. A correction of one `kind` of RESHAPES makes the program
 * shorter, and any other adds `mostLines` lines to it at most: the factory would otherwise only ever grow.
 */
export function problemWithCorrection(changes, stage, { kind, mostLines = Infinity } = {}) {
  if (changes.length === 0) return "You changed no file.";
  const outside = changes.find(({ path }) => !path.startsWith("factory/") && !path.startsWith("tests/factory/"));
  if (outside) return `Change only files of \`factory/\` and \`tests/factory/\`, not \`${outside.path}\`.`;
  const closed = changes.find(({ path, added, removed }) => CLOSED.test(path)
    || (path.startsWith("factory/lib/") && [...added, ...removed].some((line) => OPENS.test(line))));
  if (closed) {
    return `What you changed in \`${closed.path}\` decides what a sandbox may reach, or protects the operator's `
      + 'machine: only they change it. Do without, or answer "blocked".';
  }
  const gone = changes.find(({ path, status }) => TESTS.test(path) && status === "D");
  if (gone) return `Do not delete the tests of \`${gone.path}\`.`;
  const lines = growth(changes);
  if (RESHAPES.includes(kind)) {
    const tests = (of) => changes.filter(({ path }) => TESTS.test(path))
      .flatMap((one) => one[of]).filter((line) => /^test\(/.test(line)).length;
    if (tests("removed") > tests("added")) return "Keep every test: the program must still do all that it did.";
    return lines < 0 ? undefined
      : `The program must get shorter, and it gets ${lines} lines longer. Remove more than you add, or answer `
        + '"blocked".';
  }
  if (lines > mostLines) {
    return `The program gets ${lines} lines longer, and a correction may add ${mostLines} at most. Correct it with `
      + 'less code, or answer "blocked".';
  }
  if (stage && !changes.some(({ path }) => rulesOf(stage).includes(path))) {
    return `Change what the session of the stage is told, in \`factory/stages/${stage}.md\`.`;
  }
  if (stage && changes.every(({ path }) => /\.md$/.test(path) || TESTS.test(path))) return undefined;
  return changes.some(({ path, added }) => TESTS.test(path) && added.some((line) => /^test\(/.test(line))) ? undefined
    : "Add a test that fails without the change, in a `tests/factory/*.test.mjs` file.";
}

/** What the operator must look at before merging, as the tests cannot tell. */
export function cautions(changes, stage) {
  const paths = (passes) => changes.filter(passes).map(({ path }) => `\`${path}\``).join(", ");
  const opens = paths(({ path }) => HAS_SUCH_LINES.test(path));
  const judges = paths(({ path }) => PROGRAM.test(path) && !ONLY_SHOWS.test(path));
  const older = paths(({ path, removed }) => TESTS.test(path) && removed.some((line) => line.trim()));
  const rules = paths(({ path }) => path.startsWith("factory/stages/") && path !== rulesOf(stage)[0]);
  return [
    opens && `**It changes a file that also opens the sandboxes** (${opens}): check that they stay as closed.`,
    judges && `**It changes how the factory works, or judges its own work** (${judges}): check that it lets `
      + "nothing more through.",
    older && `**It changes older tests** (${older}): check that they still test as much.`,
    rules && `**It changes what a session is told** (${rules}), beyond what was run again.`,
  ].filter(Boolean);
}

/** The names of the tests that failed, from the TAP output of Node. */
const failed = (output) => [...output.matchAll(/^not ok \d+ - (.*)$/gm)]
  .map(([, name]) => oneLine(name.replace(/\\([\\#])/g, "$1"), 200));

/**
 * Runs, in the sandbox `name`, all the tests with the `patch`, then those it changed without the rest of it, unless it
 * `reshapes` the code, which no new test can show. Resolves to `{ problem }`, or to how many tests passed and which
 * ones `fail` without the change.
 */
export async function proveCorrection(name, { patch, changes, reshapes = false }, runner = run) {
  const inProject = (script, options) =>
    execIn(name, `. "$HOME/env.sh"\ncd "$1"\nshift\n${script}`, { ...options, args: [CHECKOUT, ...options.args ?? []] },
      runner);
  const all = await inProject(`
    cat > "$HOME/correction.patch"
    git apply --index --whitespace=nowarn "$HOME/correction.patch" || exit 3
    node scripts/validate.mjs >&2 || exit 4
    node --test --test-reporter=tap`, { input: patch, timeout: 600_000 });
  const output = all.stdout.toString();
  if (all.code === 3) throw new Error(`The correction could not be applied: ${oneLine(all.stderr)}`);
  if (all.code === 4) return { problem: `\`node scripts/validate.mjs\` fails:\n${all.stderr.slice(-2000)}` };
  if (all.code !== 0) {
    return { problem: `\`node --test\` fails with your change:\n${
      failed(output).map((one) => `- ${one}`).join("\n")}` };
  }
  const passed = Number(/^# pass (\d+)$/m.exec(output)?.[1] ?? 0);
  const tests = changes.map(({ path }) => path).filter((path) => TESTS.test(path));
  if (tests.length === 0 || reshapes) return { passed, fail: [] };
  const without = await inProject(`
    git reset --quiet --hard HEAD
    git apply --include='tests/factory/*' --whitespace=nowarn "$HOME/correction.patch" || exit 3
    node --test --test-reporter=tap "$@"`, { args: tests, timeout: 300_000 });
  if (without.code === 3) throw new Error(`The tests alone could not be applied: ${oneLine(without.stderr)}`);
  const fail = failed(without.stdout.toString());
  if (without.code === 0 || fail.length === 0) {
    return { problem: "Your tests also pass without your change, so they do not prove it." };
  }
  return { passed, fail };
}

function replayLines({ stage, issues: [key] }, { without, changed }) {
  const why = (judged) => quiet(oneLine(judged.why, 500));
  return [
    `The stage \`${stage}\`, run again on ${key} without the change, made the error again: ${why(without)}`,
    ...changed.map((judged, i) => `With the change, run ${i + 1} of ${TIMES} did not: ${why(judged)}`),
    "Another session judged each answer, without being told whether it had the change.",
  ];
}

/** The commit and the pull request. What was run is written here, from what was seen. */
export function correctionTexts({ finding, answer, changes, proof, model, auto = false }) {
  const title = `[Misc] Software factory: ${oneLine(answer.title)}`;
  const bullets = (lines) => lines.map((line) => `* ${line}`).join("\n");
  const one = (line) => quiet(oneLine(line, 400));
  const issues = finding.issues.map((key) => `[${key}](${issueUrl(key)})`).join(", ");
  const lines = growth(changes);
  return { title,
    commit: `${title}\n\n${bullets(answer.commit.map(one))}\n\nCo-Authored-By: ${model} <noreply@anthropic.com>\n`,
    body: `# Changes

## Description

${quiet(answer.description.trim())}

## Clarifications

${bullets([
    `The factory found the problem by reviewing ${issues ? `its run on ${issues}` : "its own code"}, a second session `
      + `confirmed it, and ${
        auto ? "the factory prepared this correction by itself" : "the operator asked for this correction"}.`,
    ...lines === 0 ? []
      : [`The program of the factory gets ${Math.abs(lines)} lines of code ${lines < 0 ? "shorter" : "longer"}.`],
    ...cautions(changes, proof.replayed && finding.stage), ...answer.clarifications.map(one)])}

# Executed Tests

By the factory, in a new sandbox:

${bullets([`\`node --test\` (${proof.passed} tests pass) and \`node scripts/validate.mjs\``,
    proof.fail.length > 0 && `Without the change, these fail: ${proof.fail.map(quiet).join("; ")}`,
    ...proof.replayed ? replayLines(finding, proof.replayed) : []].filter(Boolean))}

🤖 Generated with [Claude Code](https://claude.com/claude-code)
` };
}

/** Whether a pull request is still open. */
export async function isOpen(url, runner = run) {
  const [, repository, number] = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(url);
  return (await gh([`repos/${repository}/pulls/${number}`], {}, runner)).state === "open";
}

/** Whether a pull request that is no longer open was merged. */
export async function isMerged(url, runner = run) {
  const [, repository, number] = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(url);
  return (await gh([`repos/${repository}/pulls/${number}`], {}, runner)).merged === true;
}

/** Why the finding cannot be corrected here; undefined when it can. */
export const whyNot = ({ where, stage, check, correction } = {}) => {
  const can = ["program", "knowledge"].includes(where) || (where === "rules" && REPLAYED.includes(stage));
  if (check?.verdict !== "confirmed" || !can) {
    return "This finding cannot be corrected here.";
  }
  return correction?.url && "This finding has its pull request already.";
};

/** The pull request of a correction that is still open; undefined when there is none. */
async function openCorrection(reviews, outside) {
  for (const { correction } of reviews.flatMap(({ findings }) => findings.filter(isSent))) {
    if (await outside.isOpen(correction.url)) return correction.url;
  }
  return undefined;
}

/** Whether a correction has a pull request that nobody was seen to merge or close. */
const isSent = ({ correction }) => Boolean(correction?.url) && !correction.dropped;

/** Whether it is still to read how the pull request of a correction ended: older versions did not keep it. */
const isToRead = ({ correction }) => Boolean(correction?.url) && correction.corrected === undefined;

/**
 * Marks each correction whose pull request was merged, as corrected, or closed, as left out. What
 * cannot be read now is read later.
 */
export async function closeEnded(root, outside) {
  if (!(await readReviews(root)).some(({ findings }) => findings.some(isToRead))) return;
  await withReviews(root, async () => {
    for (const review of await readReviews(root)) {
      let ended = false;
      for (const finding of review.findings.filter(isToRead)) {
        const { url } = finding.correction;
        if (await outside.isOpen(url).catch(() => true)) continue;
        const merged = await outside.isMerged(url).catch(() => undefined);
        if (merged === undefined) continue;
        Object.assign(finding.correction, { dropped: true, corrected: merged });
        ended = true;
      }
      if (ended) await save(root, review);
    }
  }).catch((error) => {
    if (error.code !== "BUSY") throw error;
  });
}

const save = (root, review) => writeJson(join(root, "reviews", review.started.replace(/[:.]/g, "-"), "review.json"),
  review);

/**
 * The next finding to correct without being asked, the oldest first, as `{ started, number }`; undefined when there is
 * none. Those whose correction is ready, or stopped, are the operator's.
 */
export async function nextToCorrect(root) {
  for (const { started, findings } of (await readReviews(root)).reverse()) {
    for (const finding of findings.filter((one) => !one.correction && !whyNot(one))) {
      if (finding.where !== "rules" || !await whyNoReplay(root, finding).catch(() => "It cannot be read")) {
        return { started, number: finding.number };
      }
    }
  }
  return undefined;
}

/**
 * Corrects the finding `number` of the review that `started` then, and opens the pull request. When the operator did
 * not ask for it, with `auto`, all is made but the pull request, which is `ready`: asked again without `auto`, it
 * opens. With `drop`, the operator wants no correction, or it is `corrected` already.
 * Resolves to what is kept with the finding: the `url`, what is `ready`, `dropped`, or why it `stopped`. Fails, before
 * any cost, while the pull request of another correction is open, unless with `auto`, which opens none.
 */
export async function correctFinding({ root, config, started, number, auto, drop, corrected }, outside) {
  return withReviews(root, async () => {
    const reviews = await readReviews(root);
    const review = reviews.find((one) => one.started === started);
    const finding = review?.findings.find((one) => one.number === number);
    const refusal = drop && finding ? undefined : whyNot(finding);
    if (refusal) throw new Error(refusal);
    if (drop) {
      const { ready, stopped, ...kept } = finding.correction ?? {};
      finding.correction = { ...kept, dropped: true, corrected: Boolean(corrected) };
      await save(root, review);
      return finding.correction;
    }
    const open = !auto && await openCorrection(reviews, outside);
    if (open) throw new Error(`One correction at a time: merge or close ${open} first.`);
    const id = new Date(outside.now()).toISOString().replace(/[:.]/g, "-");
    const { correct: limits, judge } = config.learn;
    const ready = auto ? undefined : finding.correction?.ready;
    const stage = finding.where === "rules" ? finding.stage : undefined;
    const correction = { started: new Date(outside.now()).toISOString(), costUsd: finding.correction?.costUsd ?? 0 };
    const folder = join(root, "reviews", started.replace(/[:.]/g, "-"), `correction-${id}`);
    const checkout = join(folder, "checkout");
    await mkdir(folder, { recursive: true });
    const keep = async () => {
      finding.correction = correction;
      await save(root, review);
      return correction;
    };
    try {
      const url = await outside.checkout(FACTORY, checkout);
      const finish = async ({ patch, texts }) => {
        await writeFile(join(folder, "correction.patch"), patch);
        // Kept whatever becomes of its sending: what failed there is tried again, without making it again.
        correction.ready = ready ?? { folder: basename(folder), texts };
        if (auto) return;
        Object.assign(correction, await send({ patch, checkout, folder, ready: correction.ready, keep }, outside));
        delete correction.ready;
      };
      if (ready) {
        await finish({ texts: ready.texts,
          patch: await readFile(join(folder, "..", ready.folder, "correction.patch")) });
        return await keep();
      }
      /** Runs the stage again with what it is told once `patch` is applied. */
      const again = async (file, base, patch) => {
        const rules = join(folder, `rules-${file}`);
        await outside.writeRules({ checkout, base, patch, folder: rules });
        return outside.replay({ root, config, finding, rules, folder, file, costs: correction, limits: judge },
          outside);
      };
      if (finding.where === "knowledge") {
        await finish(await writeFact({ costs: correction, folder, checkout, url, limits, finding,
          hide: await pullRequestsOn(root, runsOf(finding)) }, outside));
        return await keep();
      }
      const without = stage && await again("without", "HEAD");
      if (without && without.again !== "yes") {
        throw new Error(`Nothing would prove a correction: run again on ${finding.issues[0]} as it is, the stage did `
          + `not make this error. ${without.why}`);
      }
      await finish(await copyRuns(root, runsOf(finding), async (copies, hide) => {
        let proven;
        let round = 0;
        const { answer, log } = await askSession({ costs: correction, folder, copies, hide, checkout, url,
          limits, tools: WRITE_TOOLS, file: "correct", schema: CORRECT_ANSWER,
          prompt: `${await stageRules("learn-correct")}\n${asData(finding)}`,
          problemWith: async (given, { name, base }) => {
            if (given.outcome === "blocked") return undefined;
            const { patch, changes } = await outside.takePatch(name, base, checkout);
            await writeFile(join(folder, "correction.patch"), patch);
            const problem = problemWithCorrection(changes, stage,
              { kind: finding.kind, mostLines: limits.mostLines });
            if (problem) return problem;
            const told = tellsWhere(patch.toString(), JSON.stringify(given));
            if (told) return told;
            const proof = await inProofSandbox({ checkout, url }, (other) =>
              outside.proveCorrection(other, { patch, changes, reshapes: RESHAPES.includes(finding.kind) }), outside);
            if (proof.problem) return proof.problem;
            if (stage) {
              round += 1;
              // Each is waited for, even when another one failed: it costs, and nothing else may start meanwhile.
              const ended = await Promise.allSettled(Array.from({ length: TIMES }, (_, i) =>
                again(`with-${round}-${i + 1}`, base, patch)));
              const broken = ended.find(({ status }) => status === "rejected");
              if (broken) throw broken.reason;
              const changed = ended.map(({ value }) => value);
              const wrong = changed.find((judged) => judged.again !== "no");
              if (wrong) {
                return `The stage was run again ${TIMES} times on ${finding.issues[0]} with your change. ${
                  wrong.again === "yes" ? "It made the error again" : "It could not be told whether it made the error"
                }: ${wrong.why}`;
              }
              proof.replayed = { without, changed };
            }
            proven = { patch, changes, proof };
            return undefined;
          } }, outside);
        if (answer.outcome === "blocked") throw new Error(answer.problem);
        return { patch: proven.patch,
          texts: correctionTexts({ ...proven, finding, answer, auto, model: modelName(log) }) };
      }));
    } catch (error) {
      correction.stopped = oneLine(error.message, 1000);
      // It costs nothing to open it again, but for one that has to be made again.
      correction.ready ??= ready;
      if (correction.ready && /git apply failed/.test(error.message)) {
        correction.stopped = "The factory's code changed since this correction was prepared: it must be made again.";
        delete correction.ready;
      }
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
    return keep();
  });
}

/** One that no session worked in, and that cannot read the web. */
async function inProofSandbox({ checkout, url }, action, outside) {
  const name = "factory-learn-proof";
  await outside.prepare(name, { folder: checkout, url, small: true, plugin: false });
  try {
    return await action(name);
  } finally {
    await outside.removeSandbox(name);
  }
}

/** Why these texts cannot go out: they have the folder of the operator. Undefined when they can. */
const tellsWhere = (...texts) => texts.some((one) => one.includes(homedir()))
  ? `Leave out the operator's own folder, ${homedir()}: a pull request is public.` : undefined;

/** What adds a missing rule to those that the knowledge base will measure, as `{ patch, texts }`. */
async function writeFact({ costs, folder, hide, checkout, url, limits, finding }, outside) {
  const entries = JSON.parse(await readFile(join(checkout, BACKLOG), "utf8"));
  const { answer, log } = await askSession({ costs, folder, checkout, url, limits, hide, file: "knowledge",
    schema: KNOWLEDGE_ANSWER, prompt: `${await stageRules("learn-knowledge")}\n${asData(finding)}`,
    problemWith: (given) => problemWithFact(given, entries)
      ?? (given.outcome === "done" ? tellsWhere(JSON.stringify(given)) : undefined) }, outside);
  if (answer.outcome === "blocked") throw new Error(answer.problem);
  const { patch, entry } = await outside.addFact(checkout, answer);
  const proof = await inProofSandbox({ checkout, url }, (name) =>
    outside.proveCorrection(name, { patch, changes: [] }), outside);
  if (proof.problem) throw new Error(proof.problem);
  return { patch, texts: factTexts({ finding, title: answer.title, entry, proof, model: modelName(log) }) };
}

/**
 * Opens the pull request of the correction that is `ready`. `keep` saves it with each commit made for it: the branch
 * can have it when only what follows failed, and another try must not open a second pull request.
 */
async function send({ patch, checkout, folder, ready, keep }, outside) {
  const { title, commit: message, body } = ready.texts;
  const bodyFile = join(folder, "pull-request.md");
  await writeFile(bodyFile, body);
  const commit = await outside.makeCommit({ checkout, fix: patch, message });
  const earlier = ready.commits ?? [];
  ready.commits = [...earlier, commit];
  await keep();
  const { base, problem } = await outside.checkBase({ checkout, commit });
  if (problem) throw new Error(problem);
  const { url, unassigned } = await outside.sendPullRequest({ checkout, repository: FACTORY, commit, base, title,
    bodyFile, earlier, branch: `factory-${ready.folder}` });
  return { url, ...unassigned && { unassigned } };
}
