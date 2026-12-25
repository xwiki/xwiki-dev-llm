// The factory corrects its own program: a session changes it for a finding that the operator chose, the change is
// proven in a sandbox, and goes out as a pull request that the operator merges. This machine runs none of that code.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { FACTORY, askSession, asData, copyRuns, readReviews, withReviews } from "./learn.mjs";
import { gh } from "./pull-request.mjs";
import { modelName, quiet } from "./publish.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn, run } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";
import { stageRules } from "./writing.mjs";

const TOOLS = ["Bash", "Read", "Edit", "Write", "Skill", "WebSearch"];
const text = (maxLength) => ({ type: "string", maxLength });
const list = { type: "array", items: text(400), maxItems: 6 };

export const CORRECT_ANSWER = { type: "object", additionalProperties: false,
  required: ["outcome", "problem", "title", "commit", "description", "clarifications"],
  properties: { outcome: { type: "string", enum: ["done", "blocked"] }, problem: text(600), title: text(100),
    commit: { ...list, minItems: 1 }, description: text(1500), clarifications: list } };

const TESTS = /^tests\/factory\/[\w-]+\.test\.mjs$/;
/** What keeps a sandbox closed, and what is downloaded or allowed on this machine. */
const CLOSED =
  /^factory\/(lib\/(access|isolation|policy|sandbox|sbx|session|template)\.mjs|config\.json|template\/|review\/)/;
/** The same, in the lines of a file that has much else. */
const OPENS = new RegExp("\\b(createSandbox|allowAccess|allowAlways|allowedAccess|checkIsolation|hidePullRequest"
  + "|prepare)\\b|\\b(web|plugin)\\s*[:=]");
const HAS_SUCH_LINES = /^factory\/lib\/(issue-run|stage)\.mjs$/;
/** What judges the work of the sessions. */
const JUDGES = new RegExp("^factory/lib/(correct|issue-fields|issue-run|learn|maven|one-decision|plan|publish|reproduce"
  + "|respond|review|reviewer|stage|triage|verify)\\.mjs$");

/** Why these changes cannot be a correction; undefined when they can. */
export function problemWithCorrection(changes) {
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
  return changes.some(({ path, added }) => TESTS.test(path) && added.some((line) => /^test\(/.test(line))) ? undefined
    : "Add a test that fails without the change, in a `tests/factory/*.test.mjs` file.";
}

/** What the operator must look at before merging, as the tests cannot tell. */
export function cautions(changes) {
  const paths = (passes) => changes.filter(passes).map(({ path }) => `\`${path}\``).join(", ");
  const opens = paths(({ path }) => HAS_SUCH_LINES.test(path));
  const judges = paths(({ path }) => JUDGES.test(path));
  const older = paths(({ path, removed }) => TESTS.test(path) && removed.some((line) => line.trim()));
  const rules = paths(({ path }) => path.startsWith("factory/stages/"));
  return [
    opens && `**It changes a file that also opens the sandboxes** (${opens}): check that they stay as closed.`,
    judges && `**It changes how the factory judges its own work** (${judges}): check that it lets nothing more `
      + "through.",
    older && `**It changes older tests** (${older}): check that they still test as much.`,
    rules && `**It changes what a session is told** (${rules}), which no test covers.`,
  ].filter(Boolean);
}

/** The names of the tests that failed, from the TAP output of Node. */
const failed = (output) => [...output.matchAll(/^not ok \d+ - (.*)$/gm)]
  .map(([, name]) => oneLine(name.replace(/\\([\\#])/g, "$1"), 200));

/**
 * Runs, in the sandbox `name`, all the tests with the `patch`, then those it changed without the rest of it. Resolves
 * to `{ problem }`, or to how many tests passed and which ones `fail` without the change.
 */
export async function proveCorrection(name, { patch, changes }, runner = run) {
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
  const tests = changes.map(({ path }) => path).filter((path) => TESTS.test(path));
  const without = await inProject(`
    git reset --quiet --hard HEAD
    git apply --include='tests/factory/*' --whitespace=nowarn "$HOME/correction.patch" || exit 3
    node --test --test-reporter=tap "$@"`, { args: tests, timeout: 300_000 });
  if (without.code === 3) throw new Error(`The tests alone could not be applied: ${oneLine(without.stderr)}`);
  const fail = failed(without.stdout.toString());
  if (without.code === 0 || fail.length === 0) {
    return { problem: "Your tests also pass without your change, so they do not prove it." };
  }
  return { passed: Number(/^# pass (\d+)$/m.exec(output)?.[1] ?? 0), fail };
}

/** The commit and the pull request. What was run is written here, from what was seen. */
export function correctionTexts({ finding, answer, changes, proof, model }) {
  const title = `[Misc] Software factory: ${oneLine(answer.title)}`;
  const bullets = (lines) => lines.map((line) => `* ${line}`).join("\n");
  const one = (line) => quiet(oneLine(line, 400));
  const issues = finding.issues.map((key) => `[${key}](https://jira.xwiki.org/browse/${key})`).join(", ");
  return { title,
    commit: `${title}\n\n${bullets(answer.commit.map(one))}\n\nCo-Authored-By: ${model} <noreply@anthropic.com>\n`,
    body: `# Changes

## Description

${quiet(answer.description.trim())}

## Clarifications

${bullets([
    `The factory found the problem by reviewing its run on ${issues}, a second session confirmed it, and the operator `
      + "asked for this correction.",
    ...cautions(changes), ...answer.clarifications.map(one)])}

# Executed Tests

By the factory, in a new sandbox:

${bullets([`\`node --test\` (${proof.passed} tests pass) and \`node scripts/validate.mjs\``,
    `Without the change, these fail: ${proof.fail.map(quiet).join("; ")}`])}

🤖 Generated with [Claude Code](https://claude.com/claude-code)
` };
}

/** Whether a pull request is still open. */
export async function isOpen(url, runner = run) {
  const [, repository, number] = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(url);
  return (await gh([`repos/${repository}/pulls/${number}`], {}, runner)).state === "open";
}

/** Why the finding cannot be corrected here; undefined when it can. */
export const whyNot = ({ where, check, correction } = {}) => {
  if (check?.verdict !== "confirmed" || where !== "program") return "This finding cannot be corrected here.";
  return correction?.url && "This finding has its pull request already.";
};

/**
 * Corrects the finding `number` of the review that `started` then, and opens the pull request. Resolves to what is kept
 * with the finding: the `url`, or why it `stopped`. Fails, before any cost, while another correction is open.
 */
export async function correctFinding({ root, limits, started, number }, outside) {
  return withReviews(root, async () => {
    const reviews = await readReviews(root);
    const review = reviews.find((one) => one.started === started);
    const finding = review?.findings.find((one) => one.number === number);
    const refusal = whyNot(finding);
    if (refusal) throw new Error(refusal);
    for (const { correction } of reviews.flatMap(({ findings }) => findings)) {
      if (correction?.url && await outside.isOpen(correction.url)) {
        throw new Error(`One correction at a time: merge or close ${correction.url} first.`);
      }
    }
    const id = new Date(outside.now()).toISOString().replace(/[:.]/g, "-");
    const correction = { started: new Date(outside.now()).toISOString(), costUsd: finding.correction?.costUsd ?? 0 };
    const folder = join(root, "reviews", started.replace(/[:.]/g, "-"), `correction-${id}`);
    const checkout = join(folder, "checkout");
    await mkdir(folder, { recursive: true });
    try {
      const url = await outside.checkout(FACTORY, checkout);
      correction.url = await copyRuns(root, finding.issues, async (copies) => {
        let ready;
        const { answer, log } = await askSession({ costs: correction, folder, copies, checkout, url, limits,
          tools: TOOLS, file: "correct", schema: CORRECT_ANSWER,
          prompt: `${await stageRules("learn-correct")}\n${asData(finding)}`,
          problemWith: async (given, { name, base }) => {
            if (given.outcome === "blocked") return undefined;
            const { patch, changes } = await outside.takePatch(name, base, checkout);
            await writeFile(join(folder, "correction.patch"), patch);
            const problem = problemWithCorrection(changes);
            if (problem) return problem;
            if ([patch.toString(), JSON.stringify(given)].some((one) => one.includes(homedir()))) {
              return `Leave out the operator's own folder, ${homedir()}: a pull request is public.`;
            }
            const proof = await inProofSandbox({ checkout, url }, (other) =>
              outside.proveCorrection(other, { patch, changes }), outside);
            if (proof.problem) return proof.problem;
            ready = { patch, changes, proof };
            return undefined;
          } }, outside);
        if (answer.outcome === "blocked") throw new Error(answer.problem);
        return send({ ...ready, finding, answer, model: modelName(log), checkout, folder, id }, outside);
      });
    } catch (error) {
      correction.stopped = oneLine(error.message, 600);
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
    finding.correction = correction;
    await writeFile(join(folder, "..", "review.json"), `${JSON.stringify(review, null, 2)}\n`);
    return correction;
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

async function send({ patch, changes, proof, finding, answer, model, checkout, folder, id }, outside) {
  const { title, commit: message, body } = correctionTexts({ finding, answer, changes, proof, model });
  const bodyFile = join(folder, "pull-request.md");
  await writeFile(bodyFile, body);
  const commit = await outside.makeCommit({ checkout, fix: patch, message });
  const { base, problem } = await outside.checkBase({ checkout, commit });
  if (problem) throw new Error(problem);
  const { url } = await outside.sendPullRequest({ checkout, repository: FACTORY, commit, base, title, bodyFile,
    branch: `factory-correction-${id}` });
  return url;
}
