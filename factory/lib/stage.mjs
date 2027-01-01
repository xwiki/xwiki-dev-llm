// What every stage does: its Claude session, the caps, the sites it was refused, and the check of its result.
import { writeFile } from "node:fs/promises";
import { addAccess, covers } from "./access.mjs";
import { withWorkedAround } from "./session.mjs";
import { saidSince } from "./stop.mjs";
import { oneLine } from "./text.mjs";
import { trackerRules } from "./trackers.mjs";
import { stageRules } from "./writing.mjs";

const MAX_ACCESS_ROUNDS = 4;
/** What a session that ran out of time or money gets on top, to answer the operator who waits for it. */
const LAST_WORD = { usd: 0.5, minutes: 4, prompt: "Your time is over. Answer now, with what you know: run nothing "
  + "more. Say what you did not finish and what it would tell, so that the operator can ask you to go on with it." };

const hostOf = ({ site }) => site.replace(/:\d+$/, "");
/** Why a stage says in `reasons` that it needs the site of `refusal`; undefined when it does not. */
const whyOf = (refusal, reasons) =>
  reasons.find(({ site }) => site.toLowerCase().split(/[^a-z0-9.-]+/).includes(hostOf(refusal)))?.why;

/** Those of `refusals` that reviewAccess() asks about. */
function worthAsking({ data, config, refusals, reasons, finished }) {
  const open = refusals.filter((refusal) => refusal.kind === "ask"
    && ![config.allowedAccess, data.allowed, data.refused].some((list) => covers(list, refusal)));
  const named = open.filter((refusal) => whyOf(refusal, reasons) !== undefined);
  return finished || named.length > 0 ? named : open;
}

/**
 * Asks the operator about the refused requests that have no answer yet. Resolves to `{ opened, refused, left }`:
 * `left` holds those nobody answered. Only the sites that the stage says it needs, in `reasons`, are asked about: a
 * build tries many that change nothing. One that could not finish and names none of those that have no answer has them
 * all asked about.
 */
export async function reviewAccess({ term, record, config, refusals, reasons = [], stage, finished = false }, outside) {
  const { data } = record;
  const result = { opened: [], refused: [], left: [] };
  const asked = worthAsking({ data, config, refusals, reasons, finished });
  for (const refusal of refusals.filter(({ kind }) => kind === "ask")) {
    if (covers(config.allowedAccess, refusal) || covers(data.allowed, refusal)) {
      result.opened.push(refusal);
      continue;
    }
    if (covers(data.refused, refusal)) {
      result.refused.push(refusal);
      continue;
    }
    const host = hostOf(refusal);
    const why = whyOf(refusal, reasons);
    if (!asked.includes(refusal)) continue;
    if (result.left.length > 0) {
      result.left.push(refusal);
      continue;
    }
    term.say();
    term.title(`${data.key}  ${stage} was refused access to a site`);
    term.say();
    term.field("Site", refusal.site);
    term.field("Requests", `${refusal.requests}, ${refusal.methods.join(", ") || "not readable as web requests"}`);
    for (const path of refusal.paths.slice(0, 5)) term.item(oneLine(path, 150));
    term.field("Needed",
      finished ? "the stage finished, but says that it needs it" : "yes: the stage could not finish");
    term.field("It says", why ? `"${why}"` : "nothing about it");
    term.say();
    const answer = await term.ask(`${data.key}: allow access to ${host}?`,
      { o: "allow for this run", a: "always allow", n: "refuse", q: "decide later" },
      { halted: `Claude needs access to ${host}.`,
        why: "Claude works in a closed sandbox. It can read web pages there, and the factory asks you about the rest.",
        what: { o: "Claude goes on, and can use it for this issue only.",
          a: "The same for every issue. It is kept in factory/config.json.",
          n: "Claude goes on without it, and may not finish." } });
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

/**
 * Runs the session of a stage in the sandbox `name`. It goes on in the same session after each answer about a
 * site, and when `check(answer, round)` resolves to a `problem`, up to the stage's number of attempts. A `stop` from
 * it ends the stage at once, and an `ask` is a question to it that is no attempt.
 * `from` is the session `{ id, costUsd }` to go on with, already in the sandbox, and `keep` gets this one once it is
 * done. `field` is the one of the answer to read, when the session can be asked for several things. A `quiet` one
 * talks with the operator: when its caps stop it, it is asked for what it has. One of a private run gets no other site.
 * Resolves to `{ answer, checked }`, with `cut` when that is all it has, or to `{ stopped }`, with `asked` when the
 * operator chose that.
 */
export async function stageSession(
  { term, record, config, id, label, name, schema, tools, check, field, from, keep, quiet, ...first },
  outside) {
  const { data } = record;
  const state = data.stages[id];
  const limits = config.stages[id];
  const { isPrivate } = outside;
  let prompt = [!from && isPrivate && await stageRules("private", { alone: true }),
    from ? first.prompt : `${await trackerRules(data.key)}${first.prompt}`, saidSince(data, id)]
    .filter(Boolean).join("\n\n");
  let resume = from?.id;
  // A session that goes on counts its cost from its beginning.
  let alreadyUsd = from?.costUsd ?? 0;
  let spentUsd = alreadyUsd;
  let spentMs = 0;
  let attempt = 1;
  let accessRounds = 0;
  let goesOn = false;
  let isLast = false;
  const count = (ms) => {
    data.activeMs += ms;
    spentMs += ms;
  };
  /** Keeps what went wrong: the next attempt, or the next run of the stage, forgets it. */
  const failed = (text) => {
    data.trouble = [...data.trouble ?? [], { stage: id, text: oneLine(text, 500) }];
  };
  /** What is left of the cap of the whole run. Its time has none: each stage has its own. */
  const leftUsd = () => config.run.budgetUsd * (1 + (data.extended ?? 0)) - data.costUsd;
  for (let round = 1; ; round += 1) {
    while (leftUsd() <= 0) {
      const choice = await term.ask(`${data.key}: the run reached its cap, after $${data.costUsd.toFixed(2)}. Go on?`,
      { g: "go on, up to as much again", q: "decide later" },
      { ends: true, halted: `It reached its limit of money, after $${data.costUsd.toFixed(2)}.`,
      why: "Each issue has a cap, so that one that goes nowhere does not cost more and more.",
        what: { g: `Up to $${config.run.budgetUsd} more. It asks again after that.` } });
      if (choice !== "g") return { stopped: "The cost cap of the run is reached.", asked: true };
      data.extended = (data.extended ?? 0) + 1;
      await record.save();
    }
    if (goesOn) {
      // What the operator just gave is for this stage first.
      goesOn = false;
      alreadyUsd = spentUsd;
      spentMs = 0;
    }
    const ofRunUsd = leftUsd() + spentUsd;
    const own = isLast ? { usd: spentUsd + LAST_WORD.usd, minutes: LAST_WORD.minutes }
      : { usd: limits.budgetUsd + alreadyUsd, minutes: limits.minutes - spentMs / 60_000 };
    const budgetUsd = Math.min(own.usd, ofRunUsd);
    const { minutes } = own;
    if (budgetUsd <= spentUsd || minutes <= 0) {
      return { stopped: "Claude was not done with this step when it reached its limit: "
        + `${minutes <= 0 ? `${limits.minutes} minutes of work` : `$${limits.budgetUsd}`}.` };
    }
    term.step(round === 1 ? `${label}: Claude is working…` : `${label}: Claude goes on…`);
    const start = outside.now();
    const session = await outside.runSession(name,
      { prompt, schema: withWorkedAround(schema), model: limits.model, budgetUsd, minutes,
        tools, resume, quiet });
    const readAt = outside.now();
    // The time that it waited for the login of the operator is not its own.
    count(readAt - start - (session.waitedMs ?? 0));
    // The cost is the session's since its beginning. One that was cut does not tell it: count its whole cap.
    const totalUsd = Math.max(session.costUsd ?? budgetUsd, spentUsd);
    data.costUsd += totalUsd - spentUsd;
    spentUsd = totalUsd;
    await writeFile(record.path(`${id}-${state.attempts}-${round}.jsonl`), session.log);
    const refused = await outside.takeRefusals(name);
    state.refusals.push(...refused);
    const refusals = isPrivate ? [] : refused;
    // Of one that was cut, nothing says that it needs them.
    state.pending = [];
    for (const text of session.workedAround ?? []) {
      data.workedAround = [...data.workedAround ?? [], { stage: id, text: oneLine(text, 500) }];
    }
    // One that ended well and says nothing is not one that Claude refused.
    const how = session.status === "failed" && session.isError === false ? "no answer" : session.status;
    if (session.status !== "done") failed(`The session ended early (${how}).`);
    await record.save();
    if (quiet && session.id && !isLast && /cap$/.test(session.status)) {
      isLast = true;
      resume = session.id;
      prompt = field ? `${LAST_WORD.prompt} Answer in \`${field}\`.` : LAST_WORD.prompt;
      continue;
    }
    // The cap of the run cut it, not its own: the operator is asked, and it goes on where it was. What a cut session
    // cost is not known, so only what it was given tells whose cap it reached.
    if (session.id && !isLast && session.status === "cost cap" && ofRunUsd < own.usd) {
      goesOn = true;
      resume = session.id;
      prompt = "You were stopped for a while. Go on where you were, then answer as you were asked.";
      continue;
    }
    if (session.status !== "done") {
      const closed = refusals.filter(({ kind }) => kind === "ask");
      return { stopped: [`The session ended early (${how}).`, session.detail,
        closed.length > 0 && `These sites were refused to it: ${listed(closed)}.`].filter(Boolean).join(" ") };
    }
    const answer = field ? session.answer[field] : session.answer;
    resume = session.id;
    if (!answer) {
      failed(`The session gave no answer in ${field}.`);
      await record.save();
      if (attempt >= (limits.attempts ?? 1)) return { stopped: `The session gave no answer in \`${field}\`.` };
      attempt += 1;
      prompt = `Your answer has no \`${field}\`. Answer again, in \`${field}\` only.`;
      continue;
    }
    const finished = answer.outcome !== "blocked";
    const reasons = answer.needsAccess ?? [];
    // Asked about first at the next start, when the factory is stopped before the operator answers.
    state.pending = worthAsking({ data, config, refusals, reasons, finished });
    await record.save();
    const review = await reviewAccess({ term, record, config, refusals, reasons, stage: label, finished }, outside);
    state.pending = review.left;
    await record.save();
    for (const entry of review.opened) await outside.allowAccess(name, entry);
    if (finished) {
      const checkStart = outside.now();
      const checked = await check?.(answer, `${state.attempts}-${round}`);
      // The number of attempts limits the checks: they take no time from the session.
      data.activeMs += outside.now() - checkStart;
      if (checked?.problem) failed(checked.problem);
      await record.save();
      if (checked?.stop) return { stopped: checked.stop, vulnerability: checked.vulnerability };
      if (checked?.ask) {
        // Nothing failed: it does not count as an attempt.
        prompt = checked.ask;
        continue;
      }
      if (!checked?.problem) {
        await keep?.({ id: session.id, costUsd: spentUsd, tokens: session.tokens, at: readAt });
        return { answer, checked, ...isLast ? { cut: true } : {} };
      }
      if (attempt >= (limits.attempts ?? 1)) {
        return { stopped: `After ${attempt} attempts, it still does not pass its check. ${checked.problem}` };
      }
      attempt += 1;
      const closed = refusals.filter((entry) => entry.kind === "ask" && !review.opened.includes(entry));
      prompt = `The factory checked your work, and it does not pass:\n\n${checked.problem}\n\n`
        + "Correct it, then answer again."
        + (closed.length > 0 ? ` These sites were refused: ${listed(closed)}. If one of them is why it does not pass, `
          + "answer `blocked` and list it in `needsAccess`." : "");
      continue;
    }
    if (review.left.length > 0) return { stopped: "It waits for your answer about a site.", asked: true };
    accessRounds += 1;
    if (accessRounds >= MAX_ACCESS_ROUNDS || review.opened.length + review.refused.length === 0) {
      return { stopped: `It is blocked: ${answer.problem}` };
    }
    prompt = `The operator decided. Now open: ${listed(review.opened)}. Refused: ${listed(review.refused)}. `
      + "Go on with your stage. Answer without the refused sites if you can; otherwise stay blocked and say why.";
  }
}
