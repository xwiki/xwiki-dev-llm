// `factory run <KEY>`: today, the Triage stage and the operator's decision on it.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addAccess, allowAccess, covers, takeRefusals } from "./access.mjs";
import { checkIsolation } from "./isolation.mjs";
import { archiveRecord, checkKey, factoryRoot, openRecord, withLock } from "./record.mjs";
import { createSandbox, removeSandbox, sendCommits } from "./sandbox.mjs";
import { run, sbx } from "./sbx.mjs";
import { runSession, sendPlugin } from "./session.mjs";
import { oneLine, plain } from "./terminal.mjs";
import {
  TRIAGE_ANSWER, openPullRequests, readIssue, refusalFromAnswer, refusalFromFacts, triageDetails,
  triagePrompt,
} from "./triage.mjs";

const CONFIG = new URL("../config.json", import.meta.url);
const TOOLS = ["Bash", "Read", "Skill", "WebSearch"];
const MAX_ROUNDS = 4;

const readConfig = async () => JSON.parse(await readFile(CONFIG, "utf8"));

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

/** Puts the tip of `repository`'s main branch in `target`, unless the run already has it, and resolves to its URL. */
async function checkout(repository, target) {
  const clone = join(factoryRoot(), "repositories", repository.split("/")[1]);
  const url = `https://github.com/${repository}.git`;
  if (!existsSync(target)) {
    if (!existsSync(clone)) {
      await mkdir(join(factoryRoot(), "repositories"), { recursive: true });
      await git("clone", "--quiet", "--no-checkout", url, clone);
    }
    await git("-C", clone, "fetch", "--quiet", "--prune", "origin");
    // The folder of a run set aside is no longer where git put it.
    await git("-C", clone, "worktree", "prune");
    await git("-C", clone, "worktree", "add", "--quiet", "--detach", target, "origin/HEAD");
  }
  return url;
}

/** Creates the sandbox of a stage, proves that it is isolated, and only then puts anything in it. */
async function prepare(name, { template, folder, url }) {
  const existing = JSON.parse(await sbx(["ls", "--json"]));
  // Left by a run of this issue that was stopped: the name is this stage's own, and the lock is held.
  if (existing.some((sandbox) => sandbox.name === name)) await removeSandbox(name);
  await createSandbox(name, { template });
  try {
    const { ok, findings, control } = await checkIsolation(name);
    const open = findings.filter(({ state, accepted }) => state !== "closed" && !accepted).map(({ route }) => route);
    if (!control) throw new Error("The isolation check could not see its own server");
    if (!ok) throw new Error(`The sandbox is not isolated: ${open.join(", ")}`);
    await sendPlugin(name);
    await sendCommits(name, folder, url);
  } catch (error) {
    await removeSandbox(name).catch(() => {});
    throw error;
  }
}

/** What a run does outside its own logic. The tests replace it. */
export const world = {
  now: Date.now, root: factoryRoot(), readConfig, allowAlways, readIssue, openPullRequests, checkout, prepare,
  takeRefusals, allowAccess, runSession, removeSandbox,
};

/**
 * Asks the operator about the refused requests that have no answer yet. Resolves to `{ opened, refused, left }`:
 * `left` holds those nobody answered.
 */
export async function reviewAccess({ term, record, config, refusals, reasons = [], stage, finished = false }, outside) {
  const { data } = record;
  const result = { opened: [], refused: [], left: [] };
  for (const refusal of refusals.filter(({ kind }) => kind === "ask")) {
    if (covers(config.allowedAccess, refusal) || covers(data.allowed, refusal)) {
      result.opened.push(refusal);
      continue;
    }
    if (covers(data.refused, refusal)) {
      result.refused.push(refusal);
      continue;
    }
    if (result.left.length > 0) {
      result.left.push(refusal);
      continue;
    }
    const host = refusal.site.replace(/:\d+$/, "");
    const why = reasons.find(({ site }) => site.toLowerCase().includes(host))?.why;
    term.say();
    term.title(`${data.key}  ${stage} was refused access to a site`);
    term.say();
    term.field("Site", refusal.site);
    term.field("Requests", `${refusal.requests}, ${refusal.methods.join(", ") || "not readable as web requests"}`);
    for (const path of refusal.paths.slice(0, 5)) term.item(oneLine(path, 150));
    term.field("Needed", finished ? "no: the stage finished without it" : "yes: the stage could not finish");
    term.field("It says", why ? `"${why}"` : "nothing about it");
    term.say();
    const answer = await term.ask(`${data.key}: allow access to ${host}?`,
      { o: "allow for this run", a: "always allow", n: "refuse", q: "decide later" });
    if (answer === "a") {
      await outside.allowAlways(refusal);
      config.allowedAccess = addAccess(config.allowedAccess, refusal);
      term.say("Added to factory/config.json, for you to commit.");
    }
    if (answer === "o" || answer === "a") {
      data.allowed = addAccess(data.allowed, refusal);
      result.opened.push(refusal);
    } else if (answer === "n") {
      data.refused = addAccess(data.refused, refusal);
      result.refused.push(refusal);
    } else {
      result.left.push(refusal);
    }
    await record.save();
  }
  return result;
}

const listed = (list) => list.map(({ site, methods }) => `${site} ${methods.join(",")}`.trim()).join("; ") || "none";

/** The Triage session, continued after each answer about a site. Resolves to `{ answer }` or `{ stopped }`. */
async function triageSession({ term, record, config, issue, name }, outside) {
  const { data } = record;
  const state = data.stages.triage;
  const limits = config.stages.triage;
  let prompt = await triagePrompt(issue);
  let resume;
  let spentUsd = 0;
  let spentMs = 0;
  for (let round = 1; ; round += 1) {
    const budgetUsd = Math.min(limits.budgetUsd, config.run.budgetUsd - data.costUsd + spentUsd);
    const minutes = Math.min(limits.minutes - spentMs / 60_000, config.run.activeMinutes - data.activeMs / 60_000);
    if (budgetUsd <= spentUsd || minutes <= 0) return { stopped: "The cost or time cap is reached." };
    term.say(round === 1 ? "Triage: running…" : "Triage: going on…");
    const start = outside.now();
    const session = await outside.runSession(name,
      { prompt, schema: TRIAGE_ANSWER, model: limits.model, budgetUsd, minutes, tools: TOOLS, resume });
    const elapsed = outside.now() - start;
    // The cost is the session's since its beginning. One that was cut does not tell it: count its whole cap.
    const totalUsd = Math.max(session.costUsd ?? budgetUsd, spentUsd);
    data.costUsd += totalUsd - spentUsd;
    data.activeMs += elapsed;
    spentUsd = totalUsd;
    spentMs += elapsed;
    await writeFile(record.path(`triage-${state.attempts}-${round}.jsonl`), session.log);
    const refusals = await outside.takeRefusals(name);
    state.refusals.push(...refusals);
    data.pending = refusals.filter(({ kind }) => kind === "ask");
    await record.save();
    if (session.status !== "done") {
      return { stopped: `The session ended early (${session.status}). ${session.detail ?? ""}` };
    }
    const { answer } = session;
    const finished = answer.outcome === "done";
    const review = await reviewAccess(
      { term, record, config, refusals, reasons: answer.needsAccess, stage: "Triage", finished }, outside);
    data.pending = review.left;
    await record.save();
    if (answer.outcome === "done") return { answer };
    if (review.left.length > 0) return { stopped: "It waits for your answer about a site." };
    if (round >= MAX_ROUNDS || review.opened.length + review.refused.length === 0) {
      return { stopped: `It is blocked: ${answer.problem}` };
    }
    for (const entry of review.opened) await outside.allowAccess(name, entry);
    prompt = `The operator decided. Now open: ${listed(review.opened)}. Refused: ${listed(review.refused)}. `
      + "Go on with the Triage. Answer without the refused sites if you can; otherwise stay blocked and say why.";
    resume = session.id;
  }
}

async function triage({ term, record, config }, outside) {
  const { data } = record;
  const repository = config.repositories[data.key.split("-")[0]];
  const issue = await outside.readIssue(data.key);
  const pullRequests = issue ? await outside.openPullRequests(data.key, repository) : [];
  const refusal = refusalFromFacts(issue, pullRequests, process.env.XWIKI_FACTORY_JIRA_USER);
  if (refusal) return { refusal };
  data.title = issue.title;
  await writeFile(record.path("issue.json"), `${JSON.stringify(issue, null, 2)}\n`);
  term.say(`${data.key}  ${oneLine(issue.title)}\nTriage: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-triage`;
  const folder = record.path("checkout");
  const url = await outside.checkout(repository, folder);
  await outside.prepare(name, { template: config.template, folder, url });
  try {
    for (const entry of [...config.allowedAccess, ...data.allowed]) await outside.allowAccess(name, entry);
    // Those of the isolation check, which are not the stage's.
    await outside.takeRefusals(name);
    return await triageSession({ term, record, config, issue, name }, outside);
  } finally {
    await outside.removeSandbox(name);
  }
}

const spent = ({ costUsd, activeMs }) =>
  `$${costUsd.toFixed(2)}, ${Math.max(1, Math.round(activeMs / 60_000))} min`;

function showAnswer(term, { data }, answer) {
  term.say();
  term.title(`${data.key}  ${oneLine(data.title)}`);
  term.say(`The factory can take it. Risk: ${answer.tier.level}. Spent: ${spent(data)}.\n`);
  term.field("Problem", answer.problem);
  term.field("Fix", answer.fix);
  term.field("Proof", answer.proof);
  if (answer.watchOut.length > 0) {
    term.say("\n  Watch out");
    for (const text of answer.watchOut) term.item(text);
  }
  term.say();
}

/** Asks whether the factory may take the issue, showing the evidence as often as asked. */
async function askTriage(term, record, answer) {
  showAnswer(term, record, answer);
  const { key } = record.data;
  for (;;) {
    const choice = await term.ask(`${key}: may the factory take this issue?`,
      { a: "accept", r: "refuse", d: "details", q: "decide later" });
    if (choice !== "d") return choice;
    for (const [title, text] of triageDetails(answer)) {
      term.say();
      term.title(`  ${title}`);
      term.block(text);
    }
    term.say(`\n  Also in ${record.path("triage.md")}\n`);
  }
}

/** Keeps the answer as a page the operator can open. */
async function writeAnswer(record, answer) {
  const { key, title } = record.data;
  const parts = [["Problem", answer.problem], ["Fix", answer.fix], ["Proof", answer.proof],
    ["Watch out", answer.watchOut.map((text) => `- ${oneLine(text)}`).join("\n") || "Nothing."],
    ...triageDetails(answer)];
  const body = parts.map(([heading, text]) => `## ${heading}\n\n${plain(text, 5000)}\n`).join("\n");
  await writeFile(record.path("triage.md"), `# ${key}: ${oneLine(title)}\n\n${body}`);
}

/** Has the Triage run to its end? Resolves to false when it stopped or waits for the operator. */
async function finishTriage({ term, record, config }, outside) {
  const { data } = record;
  const state = data.stages.triage;
  if (state.result) return true;
  if (data.pending?.length > 0) {
    const { left } = await reviewAccess({ term, record, config, refusals: data.pending, stage: "Triage" }, outside);
    data.pending = left;
    await record.save();
    if (left.length > 0) return false;
  }
  state.attempts += 1;
  await record.save();
  const result = await triage({ term, record, config }, outside);
  if (!result.stopped) state.result = result;
  if (result.answer) await writeAnswer(record, result.answer);
  await record.save();
  if (result.stopped) {
    term.say();
    term.title(`${data.key}  Triage stopped`);
    term.block(result.stopped);
    term.say(`\n  Run the same command to start it again. Its files:\n  ${record.folder}`);
  }
  return !result.stopped;
}

/**
 * Starts, or goes on with, the run on `key`; `restart` sets the previous one aside. Resolves to the exit code:
 * 0 when the issue is accepted or refused, 3 when the run stopped or waits for the operator.
 */
export async function runIssue(key, term, { restart = false } = {}, outside = world) {
  checkKey(key);
  return withLock(async () => {
    const config = await outside.readConfig();
    if (!config.repositories[key.split("-")[0]]) throw new Error(`The factory does not cover ${key}`);
    if (restart) await archiveRecord(key, outside.root);
    const record = await openRecord(key, outside.root);
    const { data } = record;
    data.stages.triage ??= { attempts: 0, refusals: [] };
    if (!await finishTriage({ term, record, config }, outside)) return 3;

    const { result } = data.stages.triage;
    const refusal = result.refusal ?? refusalFromAnswer(result.answer);
    if (refusal) {
      data.outcome = { state: "refused", by: "factory", reason: refusal };
      await record.save();
      term.say();
      term.title(`${key}  ${oneLine(data.title)}`.trim());
      term.say("The factory does not take it.\n");
      term.block(refusal);
      if (result.answer) term.say(`\n  Details: ${record.path("triage.md")}`);
      return 0;
    }
    if (!data.outcome) {
      const choice = await askTriage(term, record, result.answer);
      if (choice === undefined || choice === "q") {
        term.say("\nRun the same command when you want to answer.");
        return 3;
      }
      data.outcome = choice === "a" ? { state: "accepted", by: "operator" }
        : { state: "refused", by: "operator", reason: await term.line("Why? ") ?? "" };
      await record.save();
    }
    term.say(data.outcome.state === "accepted"
      ? `\n${key} is accepted. The next stages are not built yet; nothing was written to JIRA or GitHub.`
      : `\n${key} is refused.`);
    return 0;
  }, outside.root);
}
