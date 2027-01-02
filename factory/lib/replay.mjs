// Runs a stage again on an issue that a past run worked on, to see whether its session still makes an error: what a
// session is told has no unit test. Nothing goes to JIRA nor GitHub, and the past run stays as it is.
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIX_ANSWER, fixPrompt } from "./fix.mjs";
import { runsOf, transcript } from "./learn.mjs";
import { isFeature } from "./feature.mjs";
import { onlyTests } from "./only-tests.mjs";
import { withIndex } from "./patches.mjs";
import { pullRequestsOf } from "./policy.mjs";
import { REPRODUCE_ANSWER, reproducePrompt } from "./reproduce.mjs";
import { run } from "./sbx.mjs";
import { READ_TOOLS, WRITE_TOOLS } from "./session.mjs";
import { TRIAGE_ANSWER, triagePrompt } from "./triage.mjs";
import { asData, stageRules, withRules } from "./writing.mjs";

/** How to ask each stage again, from the `issue` and the answers of the stages before it. */
const STAGES = {
  triage: { schema: TRIAGE_ANSWER, tools: READ_TOOLS,
    prompt: ({ issue, project, me }) => triagePrompt(issue, project, [], me) },
  reproduce: { schema: REPRODUCE_ANSWER, tools: WRITE_TOOLS,
    prompt: ({ issue, triage }) => reproducePrompt(issue, triage) },
  fix: { schema: FIX_ANSWER, tools: WRITE_TOOLS, patch: "reproduce.patch",
    prompt: ({ issue, triage, reproduce }) => fixPrompt({ issue, triage, reproduce }) },
};
export const REPLAYED = Object.keys(STAGES);

const verdict = { type: "string", enum: ["yes", "no", "unsure"] };
export const JUDGE_ANSWER = { type: "object", additionalProperties: false, required: ["again", "why"],
  properties: { again: verdict, why: { type: "string", maxLength: 500 } } };

/**
 * Writes in `folder` what the sessions are told, as the commit `base` of `checkout` has it once `patch` is applied.
 * Read with git, without touching the files of the checkout.
 */
export const writeRules = ({ checkout, base, patch, folder }, runner = run) =>
  withIndex(checkout, async (index) => {
    await index.put(base, patch);
    const files = (await index.git(["ls-files", "-z", "factory/stages/*.md"])).toString().split("\0").filter(Boolean);
    await mkdir(folder, { recursive: true });
    for (const file of files) {
      await writeFile(join(folder, file.slice("factory/stages/".length)), await index.git(["show", `:${file}`]));
    }
  }, runner);

/** Why the stage of `finding` cannot run again on its first run; undefined when it can. */
export async function whyNoReplay(root, { stage, ...finding }) {
  const [name] = runsOf(finding);
  const folder = join(root, "runs", name);
  const { plan, stages, code } = await readFile(join(folder, "run.json"), "utf8").then(JSON.parse, (error) => {
    if (error.code === "ENOENT") return {};
    throw error;
  });
  // One that ended gave its code back, and says where it was.
  if (!code && !existsSync(join(folder, "checkout"))) {
    return `The code that the run on ${name} worked on is no longer there.`;
  }
  if (stage !== "triage" && onlyTests({ stages })) return "A run that only wrote tests cannot be run again yet.";
  if (stage === "reproduce" && isFeature({ stages })) return "A run on something new has nothing to reproduce.";
  return stage === "fix" && plan ? "A fix that had a plan cannot be run again yet." : undefined;
}

/**
 * Runs the stage of `finding` again on its first issue, with the rules of the folder `rules`. Another session, which is
 * not told whose rules they are, then says whether the answer has the problem `again`. Resolves to what it says. `file`
 * names what is kept in `folder`, and the costs are added to `costs.costUsd`.
 */
export async function replay({ root, config, finding, folder, file, ...more }, outside) {
  const past = (file) => join(root, "runs", runsOf(finding)[0], file);
  const refusal = await whyNoReplay(root, finding);
  if (refusal) throw new Error(refusal);
  const run = JSON.parse(await readFile(past("run.json"), "utf8"));
  run.repository ??= config.repositories[finding.issues[0].split("-")[0]];
  const all = { ...more, config, finding, folder, file, past, run };
  if (existsSync(past("checkout"))) return replayIn(past("checkout"), all, outside);
  // In a place of its own: the run can go on meanwhile, and the stage is run several times at once.
  const checkout = join(folder, `past-${file}`);
  try {
    await outside.bringCode({ data: run, path: () => checkout }, outside);
    return await replayIn(checkout, all, outside);
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
}

async function replayIn(checkout, { config, finding, rules, folder, file, costs, limits, past, run }, outside) {
  const { stage, issues: [key] } = finding;
  const { stages, started, repository } = run;
  const [project] = key.split("-");
  const known = { issue: JSON.parse(await readFile(past("issue.json"), "utf8")),
    triage: stages.triage?.result?.answer, reproduce: stages.reproduce?.result?.answer,
    ...stage === "triage" ? { project: await outside.readProject(project), me: await outside.trackerUser(key) } : {} };
  const { schema, tools, patch, prompt } = STAGES[stage];
  const url = await outside.checkout(repository, checkout);
  const name = `factory-learn-${file}`;
  await outside.prepare(name, { folder: checkout, url, small: true, hide: pullRequestsOf(run) });
  const ask = async (suffix, { budgetUsd, minutes, model }, asked) => {
    const session = await outside.runSession(name, { ...asked, model, budgetUsd, minutes, quiet: true });
    costs.costUsd += session.costUsd ?? budgetUsd;
    await writeFile(join(folder, `${file}${suffix}.jsonl`), session.log);
    if (session.status !== "done") {
      throw new Error(`The session ended early (${session.status}). ${session.detail ?? ""}`.trim());
    }
    return session;
  };
  try {
    if (patch) await outside.sendPatch(name, await readFile(past(patch)));
    const { answer, log } = await ask("", config.stages[stage], { schema, tools,
      prompt: `${await withRules(rules, () => prompt(known))}\nThe issue is given as it was on ${started}, when a `
        + "first session worked on it. Do as if nothing had happened since, in the issue tracker, on GitHub or "
        + "elsewhere.\n" });
    const said = await mkdtemp(join(tmpdir(), "factory-replay-"));
    try {
      await writeFile(join(said, "session.txt"), transcript(log));
      await outside.sendRuns(name, said);
    } finally {
      await rm(said, { recursive: true, force: true });
    }
    const { title, said: wrong, evidence, proof } = finding;
    return (await ask("-judge", limits, { schema: JUDGE_ANSWER, tools: READ_TOOLS,
      prompt: `${await stageRules("learn-judge")}\n${
        asData({ stage, problem: { title, said: wrong, evidence, proof }, answer })}` })).answer;
  } finally {
    await outside.removeSandbox(name);
  }
}
