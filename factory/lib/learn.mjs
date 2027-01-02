// The factory reviews its own runs: every few issues that ended, a session reads what they told the operator and what
// went wrong, then another one checks what it found. After some of these reviews, it reviews its own code the same way,
// so that its corrections do not make it grow or decay. Nothing is changed here: correct.mjs corrects what is found.
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notesOf } from "./notes.mjs";
import { riskOf } from "./plan.mjs";
import { pullRequestsOf } from "./policy.mjs";
import { allRuns, finished, withLock, writeJson } from "./record.mjs";
import { execIn, run } from "./sbx.mjs";
import { isSecret } from "./secret.mjs";
import { READ_TOOLS } from "./session.mjs";
import { object, upTo } from "./schema.mjs";
import { oneLine } from "./text.mjs";
import { asData, stageRules } from "./writing.mjs";

/** Whose code is reviewed: this plugin's, as every developer gets it. */
export const FACTORY = "xwiki/xwiki-dev-llm";
const MAX_SAID = 4000;
const MAX_OUTPUT = 1500;
const MAX_KNOWN = 30;
/** What the sessions get of a run, besides its record and what they said. */
const KEPT = ["issue.json", "lessons.md", "triage.md", "reproduce.md", "plan.md", "fix.md", "pull-request.md",
  "commit-message.txt", "fix.patch", "reproduce.patch", "shots"];

/** What is looked for in the factory's own code, each in its turn. */
const OWN_KINDS = ["bug", "design", "architecture"];

const FINDING = {
  kind: { type: "string", enum: ["falseClaim", "corrected", "waste"] },
  title: upTo(300),
  issues: { type: "array", items: upTo(80), minItems: 1 },
  said: upTo(1000),
  evidence: upTo(1500),
  where: { type: "string", enum: ["rules", "program", "knowledge"] },
  stage: { type: "string", enum: ["", "triage", "reproduce", "plan", "fix", "discuss", "review", "show", "try",
    "publish", "respond", "close", "follow"] },
  change: upTo(1000),
  proof: upTo(600),
};
const findings = (finding) => object({ findings: { type: "array", maxItems: 5, items: object(finding) } });
export const LEARN_ANSWER = findings(FINDING);
const OWN_ANSWER = findings({ title: FINDING.title, evidence: FINDING.evidence, change: upTo(2000),
  proof: FINDING.proof });

export const CHECK_ANSWER = object({ checks: { type: "array", items: object({
  number: { type: "integer" },
  verdict: { type: "string", enum: ["confirmed", "refuted", "unsure"] },
  why: upTo(800),
  better: upTo(1000),
}) } });

const cut = (words, most) => words.length <= most ? words : `${words.slice(0, most)} [… ${words.length - most} more]`;

function describe({ type }, part) {
  if (part.type === "text") return `${type === "assistant" ? "SAID" : "TOLD"}: ${cut(part.text, MAX_SAID)}`;
  if (part.type === "tool_use") return `DID: ${part.name} ${cut(JSON.stringify(part.input), MAX_OUTPUT)}`;
  if (part.type !== "tool_result") return undefined;
  const output = typeof part.content === "string" ? part.content
    : (part.content ?? []).map((one) => one.type === "text" ? one.text : `[${one.type}]`).join("\n");
  return `GOT: ${cut(output, MAX_OUTPUT)}`;
}

/** What a session was told, said and did, from its log: without the pictures, and with only the start of long texts. */
export function transcript(log) {
  const parts = log.split("\n").flatMap((line) => {
    try {
      const event = JSON.parse(line);
      const content = event.message?.content;
      return Array.isArray(content) ? content.map((part) => describe(event, part)) : [];
    } catch {
      // A line cut by a stopped session, or an empty one.
      return [];
    }
  });
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

/** Writes in `folder` what the sessions read of the run `run`, the name of its folder. */
async function writeRun(root, run, folder) {
  const from = join(root, "runs", run);
  const to = join(folder, run);
  await mkdir(join(to, "sessions"), { recursive: true });
  await cp(join(from, "run.json"), join(to, "run.json"));
  await writeFile(join(to, "failed.json"), JSON.stringify(await notesOf(root, run), null, 1));
  for (const name of await readdir(from)) {
    if (KEPT.includes(name)) await cp(join(from, name), join(to, name), { recursive: true });
    else if (name.endsWith(".jsonl")) {
      await writeFile(join(to, "sessions", name.replace(/\.jsonl$/, ".txt")),
        transcript(await readFile(join(from, name), "utf8")));
    }
  }
}

/** Puts the content of `folder` in `~/runs` of the sandbox. */
export async function sendRuns(name, folder, runner = run) {
  const env = { COPYFILE_DISABLE: "1" };
  const tar = await runner("tar", ["cf", "-", "-C", folder, "."], { env });
  if (tar.code !== 0) throw new Error(`The runs could not be packed: ${tar.stderr}`);
  const { code, stderr } = await execIn(name, 'mkdir -p "$HOME/runs" && tar xf - -C "$HOME/runs"',
    { input: tar.stdout }, runner);
  if (code !== 0) throw new Error(`The runs could not be unpacked in ${name}: ${stderr}`);
}

/** Why the checks do not fit the findings; undefined when they do. */
export function problemWithChecks({ checks }, count) {
  const numbers = checks.map(({ number }) => number).sort((one, other) => one - other);
  return numbers.length === count && numbers.every((number, i) => number === i + 1) ? undefined
    : `Answer each of the ${count} findings once, by its number, from 1 to ${count}.`;
}

/** The reviews of this machine, the last one first. */
export async function readReviews(root) {
  const names = await readdir(join(root, "reviews")).catch(() => []);
  const all = await Promise.all(names.map((name) => readFile(join(root, "reviews", name, "review.json"), "utf8")
    .then(JSON.parse).catch(() => undefined)));
  return all.filter(Boolean).sort((one, other) => Date.parse(other.started) - Date.parse(one.started));
}

/**
 * The runs that ended or were set aside, that a session worked on and that no review has read, by their end, as
 * `{ key, started, run }`, where `run` is the name of the folder.
 */
async function toReview(root, reviews) {
  const read = new Set(reviews.filter(({ ended }) => ended).flatMap(({ runs }) =>
    runs.map(({ key, started }) => `${key} ${started}`)));
  const runs = await Promise.all((await allRuns(root)).map((run) =>
    readFile(join(root, "runs", run, "run.json"), "utf8").then((data) => ({ ...JSON.parse(data), run }))
      .catch(() => ({}))));
  const end = ({ endedAt, started }) => Date.parse(endedAt ?? started);
  // The lessons are public, and the sessions that draw them have the web. The first versions of the factory refused a
  // vulnerability, and did not mark the run.
  const mayTell = (one) => !isSecret(one) && (one.openly || !riskOf(one).kinds.includes("security"));
  return runs.filter((one) => one.stages?.triage?.result?.answer && mayTell(one)
    && (finished(one) || one.run !== one.key) && !read.has(`${one.key} ${one.started}`))
    .sort((one, other) => end(one) - end(other)).map(({ key, started, run }) => ({ key, started, run }));
}

/** The issues that are `waiting` for a review, how many make one start, and the reviews that were `done`. */
export async function learned(root, { every, own } = {}) {
  const done = await readReviews(root);
  return { every, own, waiting: (await toReview(root, done)).map(({ key }) => key), done };
}

/**
 * Whether enough runs wait to start a review without being asked. After one that failed, the operator decides: the next
 * one could cost as much and fail the same way.
 */
export async function isDue(root, { every } = {}) {
  const reviews = await readReviews(root);
  return Boolean(every) && !reviews[0]?.stopped && (await toReview(root, reviews)).length >= every;
}

/** Whether `own.every` reviews of runs were done since the last one of the factory's code. */
export async function isCodeDue(root, { own } = {}) {
  const reviews = await readReviews(root);
  const last = reviews.findIndex(({ kind }) => kind);
  const since = last === -1 ? reviews : reviews.slice(0, last);
  return Boolean(own) && since.filter(({ ended }) => ended).length >= own.every;
}

/** The folders of the runs that show a finding. The first reviews only knew them by the key of their issue. */
export const runsOf = ({ runs, issues }) => runs ?? issues;

/** The pull requests of the runs in the folders `runs`, which a session on these runs must not read. */
export const pullRequestsOn = async (root, runs) => (await Promise.all(runs.map(async (run) =>
  pullRequestsOf(JSON.parse(await readFile(join(root, "runs", run, "run.json"), "utf8")))))).flat();

/**
 * Runs `action` with a folder that has what the sessions read of the runs in the folders `runs`, and the pull requests
 * of these runs, to hide.
 */
export async function copyRuns(root, runs, action) {
  const copies = await mkdtemp(join(tmpdir(), "factory-learn-"));
  try {
    for (const run of runs) await writeRun(root, run, copies);
    return await action(copies, await pullRequestsOn(root, runs));
  } finally {
    await rm(copies, { recursive: true, force: true });
  }
}

/** Runs `action` while nothing else on this machine reviews the runs or corrects the factory: fails with BUSY if so. */
export const withReviews = (root, action) => withLock(action, root, join("reviews", "lock"));

/**
 * Runs a session on the code in `checkout`, with the runs in `copies` if any, after `before(name)`, and resolves to its
 * `answer` and its `log`. It cannot read the pull requests in `hide`, nor any site without `web`. It is asked
 * again, `limits.rounds` times in all, when `problemWith(answer, { name, base })` says why, from the sandbox `name`
 * made at the commit `base`. Its cost is added to `costs.costUsd`. `resumed`, the `{ id, costUsd }` that
 * `after(name, session)` got at the end of another one, goes on with it, once `before` put it back in the sandbox.
 * `unfinished(name, session)` gets the one that its caps, its last round, or a check that could not run, end before its
 * work is right.
 */
export async function askSession(
  { costs, folder, copies, hide, checkout, url, limits, tools = READ_TOOLS, file, prompt, schema, problemWith,
    name = "factory-learn", small = true, web = true, before, after, unfinished, resumed }, outside) {
  const base = await outside.prepare(name, { folder: checkout, url, small, web, hide });
  try {
    if (copies) await outside.sendRuns(name, copies);
    await before?.(name);
    let counted = resumed?.costUsd ?? 0;
    let words = prompt;
    let resume = resumed?.id;
    for (let round = 1; ; round += 1) {
      const session = await outside.runSession(name, { prompt: words, schema, model: limits.model,
        budgetUsd: limits.budgetUsd, minutes: limits.minutes, tools, resume, quiet: true });
      // The cost of a session counts from its beginning. One that was cut does not tell it: count its whole cap.
      const costUsd = session.costUsd ?? limits.budgetUsd;
      costs.costUsd += costUsd - counted;
      counted = costUsd;
      await writeFile(join(folder, `${file}-${round}.jsonl`), session.log);
      if (session.status !== "done") {
        if (session.id && /cap$/.test(session.status)) await unfinished?.(name, { id: session.id, costUsd });
        throw new Error(`The session ended early (${session.status}). ${session.detail ?? ""}`.trim());
      }
      const keep = () => unfinished?.(name, { id: session.id, costUsd });
      let problem;
      try {
        problem = await problemWith?.(session.answer, { name, base });
      } catch (error) {
        // What it wrote is not at fault: the next try goes on from there.
        await keep();
        throw error;
      }
      if (!problem) {
        await after?.(name, { id: session.id, costUsd });
        return { answer: session.answer, log: session.log };
      }
      if (round === (limits.rounds ?? 2)) {
        await keep();
        throw new Error(problem);
      }
      resume = session.id;
      words = problem;
    }
  } finally {
    await outside.removeSandbox(name);
  }
}

/** What is wrong with the runs that the findings name; undefined when each is one of `runs`. */
const problemWithRuns = ({ findings: found }, runs) => {
  const wrong = found.flatMap(({ issues }) => issues).find((one) => !runs.includes(one));
  return wrong && `\`issues\` has "${oneLine(wrong)}", which is not a folder of \`~/runs\`.`;
};

/**
 * Reviews the runs that wait for it, the oldest first and `limits.most` at once, or the factory's own code when `own`
 * is set, and keeps the result in `reviews`. Resolves to it, or to undefined without a run to read. Only one is under
 * way on a machine: another one fails with the code BUSY.
 */
export async function reviewRuns({ root, limits, own = false }, outside) {
  return withReviews(root, async () => {
    const reviews = await readReviews(root);
    // One that stopped is done again.
    const last = reviews.find((one) => one.kind && !one.stopped)?.kind;
    const kind = OWN_KINDS[(OWN_KINDS.indexOf(last) + 1) % OWN_KINDS.length];
    const runs = own ? [] : (await toReview(root, reviews)).slice(0, limits.most);
    if (runs.length === 0 && !own) return undefined;
    const started = new Date(outside.now()).toISOString();
    const folder = join(root, "reviews", started.replace(/[:.]/g, "-"));
    await mkdir(folder, { recursive: true });
    const review = { started, ...own && { kind }, runs, costUsd: 0, findings: [] };
    const checkout = join(folder, "checkout");
    const known = reviews.flatMap(({ findings }) => findings).filter(({ check }) => check.verdict !== "refuted")
      .slice(0, MAX_KNOWN).map(({ title, change }) => ({ title, change }));
    try {
      const url = await outside.checkout(FACTORY, checkout);
      const names = runs.map(({ run }) => run);
      review.findings = await copyRuns(root, names, async (copies, hide) => {
        const context = { costs: review, folder, copies, hide, checkout, url };
        const { answer } = await askSession({ ...context, limits: limits.read, file: "read", ...own
          ? { schema: OWN_ANSWER, prompt: `${await stageRules("learn-code")}\n${asData({ kind, known })}` }
          : { schema: LEARN_ANSWER, prompt: `${await stageRules("learn")}\n${asData({ issues: names, known })}`,
            problemWith: (found) => problemWithRuns(found, names) } }, outside);
        if (answer.findings.length === 0) return [];
        const numbered = answer.findings.map((one, i) => ({ number: i + 1, ...one, ...own
          ? { kind, issues: [], said: "", where: "program", stage: "" }
          : { runs: one.issues, issues: [...new Set(one.issues.map((name) => name.split(".")[0]))] } }));
        const { answer: { checks } } = await askSession({ ...context, limits: limits.check, file: "check",
          schema: CHECK_ANSWER, prompt: `${await stageRules("learn-check")}\n${asData(numbered)}`,
          problemWith: (answer) => problemWithChecks(answer, numbered.length) }, outside);
        return numbered.map((one) => ({ ...one, check: checks.find(({ number }) => number === one.number) }));
      });
      review.ended = new Date(outside.now()).toISOString();
    } catch (error) {
      review.stopped = oneLine(error.message);
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
    await writeJson(join(folder, "review.json"), review);
    return review;
  });
}
