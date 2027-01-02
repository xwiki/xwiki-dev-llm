// The operator works with Claude on one thing that waits for them: a review, what is left to do, an answer, ideas. A
// session reads what it says and the code, and writes the texts. Each one is posted only when the operator says so.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CODE, OWN, checkCode, keepDraft, keptCode, sendCode, sendKept, toFinish } from "./finish.mjs";
import { plainText, stepOf } from "./entry.mjs";
import { goOn } from "./goes-on.mjs";
import { FACTORY } from "./learn.mjs";
import { diffTexts } from "./patches.mjs";
import { modelName } from "./publish.mjs";
import { withLock, writeJson } from "./record.mjs";
import { list, object, upTo } from "./schema.mjs";
import { WRITE_TOOLS } from "./session.mjs";
import { oneLine } from "./text.mjs";
import { isAccepted, newsOf, whyNotMerge } from "./watch.mjs";
import { REPLY, asData, stageRules } from "./writing.mjs";

export const WORK_ANSWER = object({
  reply: REPLY,
  texts: list(object({ on: upTo(200), to: upTo(60), path: upTo(400), line: { type: "integer" }, about: upTo(120),
    text: upTo(30_000), description: { type: "boolean" }, security: { type: "boolean" } }), 25),
  approve: { type: "boolean" },
  squash: object({ title: upTo(300), body: upTo(5_000) }),
  quiet: { type: "boolean" },
  next: list(upTo(100), 3),
  code: CODE,
});

const folderOf = (root) => join(root, "waiting", "work");
const nameOf = (id) => `on-${String(id).replace(/[^\w.-]+/g, "-").slice(0, 150)}`;
/** The same for a sandbox, whose name takes fewer characters. */
const slugOf = (id) => nameOf(id).toLowerCase().replace(/[^a-z\d]+/g, "-").slice(0, 40).replace(/-$/, "");
const pathIn = (root, id) => (...parts) => join(folderOf(root), nameOf(id), ...parts);
const readOne = (path) => readFile(path("work.json"), "utf8").then(JSON.parse).catch(() => undefined);
async function save(root, work) {
  const file = pathIn(root, work.id)("work.json");
  await writeJson(file, work);
}
/** Runs `action` with the work on `id`, then keeps what it changed. Another one at the same time fails with BUSY. */
const withWork = (root, id, action, shown) => withLock(async () => {
  const work = await readOne(pathIn(root, id));
  if (!work) throw new Error("There is no work on this.");
  // A page left open can show an older answer: its texts, and the commits that were read for it.
  if (shown !== undefined && shown !== work.rounds.length) {
    throw new Error("Nothing was done: something came since what you read here. Read it below first.");
  }
  try {
    return await action(work);
  } finally {
    await save(root, work);
  }
}, root, join("waiting", "work", `${nameOf(id)}.lock`));

/** Whether Claude has to answer. */
export const isClaudesTurn = ({ rounds }) => !rounds.at(-1).answer;

/** Whether it is about something private, which the board does not show. The fork of an advisory always is. */
export const isSecret = ({ private: known, steps }) => Boolean(known) || steps.some(({ id }) => /-ghsa-/.test(id));

/**
 * What the last answer leaves to the operator: how many texts to `post`, whether a change is to `send`, and whether
 * they wanted to `approve` it. It is `settled` once nothing is left, or when they leave it so.
 */
export function leftOf({ rounds, code, approved, seen }) {
  const { by, answer: { texts, approve, quiet } } = rounds.at(-1);
  const post = texts.filter(({ posted, security }) => !posted && !security).length;
  const posted = texts.filter(({ posted: at }) => at).length;
  const left = { post, posted, send: Boolean(code && !code.sent), sent: Boolean(code?.sent),
    approve: Boolean(approve && !approved), approved: Boolean(approved) };
  // What was done before does not answer what the factory tells since.
  const isDone = posted > 0 || (by ? approve && left.approved : left.sent || left.approved);
  return { ...left, settled: seen === rounds.length || (post === 0 && !left.send && !left.approve
    && Boolean((by && quiet) || isDone)) };
}

/** What the operator works on with Claude and did not end, the last one first. */
export async function readWorks(root) {
  const names = (await readdir(folderOf(root)).catch(() => [])).filter((name) => !name.endsWith(".lock"));
  const all = await Promise.all(names.map((name) => readOne((...parts) => join(folderOf(root), name, ...parts))));
  return all.filter((work) => work && !work.ended).sort((one, other) => other.at.localeCompare(one.at));
}

/**
 * Keeps what the operator says about `id`, and the `texts` as they left them, each a `{ number, text }`. The first
 * time, `entry` is what the page shows of it.
 */
export async function sayInWork(root, { id, words, texts = [], entry, shown }, now) {
  const said = String(words ?? "").trim();
  if (!said) throw new Error("Say first what you want.");
  const at = new Date(now).toISOString();
  const path = pathIn(root, id);
  const known = await readOne(path);
  if (!known || known.ended) {
    if (!entry) throw new Error("This does not wait for you any more.");
    await rm(path(), { recursive: true, force: true });
    await mkdir(path(), { recursive: true });
    return save(root, { id, title: entry.title, steps: entry.steps, private: entry.private, at, costUsd: 0,
      rounds: [{ said, at }] });
  }
  return withWork(root, id, (work) => {
    if (isClaudesTurn(work)) throw new Error("Claude did not answer yet.");
    const kept = work.rounds.at(-1).answer.texts;
    for (const { number, text } of texts) {
      const one = kept[number - 1];
      const now = String(text ?? "").trim();
      if (one && !one.posted && now && now !== one.text.trim()) Object.assign(one, { text: now, edited: true });
    }
    work.at = at;
    work.rounds.push({ said, at });
  }, shown);
}

/** What is wrong with the texts of an answer about `entries`; undefined when each can be posted where it says. */
export function problemWithTexts({ reply, texts }, entries) {
  if (!reply.trim()) return "`reply` is empty: it is what the operator reads.";
  const secret = entries.some((entry) => entry.private);
  for (const { on, to, path, line, text, description } of texts) {
    const entry = entries.find(({ id }) => id === on);
    const where = `\`on\`: "${oneLine(on)}"`;
    if (!entry) return `Nothing here has this id: ${where}.`;
    if (secret && !entry.private) return `Anyone can read it, and you read something private: ${where}.`;
    if (!text.trim()) return `A text is empty: ${where}.`;
    if (description) {
      if (!entry.canEdit) return `The operator cannot change its description: ${where}.`;
      if (path || to) return `A description has neither a \`to\` nor a \`path\`: ${where}.`;
      if (texts.filter((one) => one.description && one.on === on).length > 1) {
        return `A pull request has one description: ${where}.`;
      }
      if (plainText(text) === plainText(entry.body)) return `Its description is already this one: ${where}.`;
      continue;
    }
    if (path && entry.kind !== "pull request") return `Only a pull request has lines: ${where}.`;
    if (path && to) return `A text has a \`to\` or a \`path\`, not both: ${where}.`;
    if (path && !entry.lines[path]?.includes(line)) {
      return `GitHub takes no comment on the line ${line} of ${oneLine(path)}, as the pull request does not show it: `
        + "take a line of its diff, or leave `path` empty and name the place in the text.";
    }
    const answered = entry.comments?.map(({ id }) => id) ?? entry.posts?.map(({ number }) => String(number)) ?? [];
    if (to && (entry.kind === "issue" || !answered.includes(to))) {
      return `There is nothing to answer at "${oneLine(to)}": ${where}.`;
    }
  }
  return undefined;
}

/** The texts that the operator posted, or changed in the last answer: the session only knows what it wrote. */
const theirsOf = ({ rounds }) => rounds.flatMap(({ answer }, i) => (answer?.texts ?? [])
  .filter(({ posted, edited }) => posted || (edited && i === rounds.length - 2)))
  .map(({ on, to, path, line, text, description, posted }) => ({ on, to, path, line, text, description,
    posted: posted ?? "not yet" }));

/** An entry as the session reads it: the lines of a change as `10-25`. */
const asRead = ({ lines, ...entry }) => ({ ...entry, ...lines && {
  lines: Object.fromEntries(Object.entries(lines).map(([path, all]) => {
    const ranges = [];
    for (const line of all) {
      const last = ranges.at(-1);
      if (last?.[1] === line - 1) last[1] = line;
      else ranges.push([line, line]);
    }
    return [path, ranges.map((range) => range.join("-"))];
  })) } });

/** What the session is told of the code it has; undefined when there is nothing to say. */
function codeText({ code }, { from, kept, draft, pull }) {
  if (from) {
    return "The code in the current directory is that of the private pull request. "
      + `\`git diff ${from} HEAD\` shows its change.\n`;
  }
  if (draft) {
    return `Your change of ${pull.id} is in the files as you left it: it was stopped before it passed the checks.\n`;
  }
  if (kept) return `Your change of ${pull.id}, which is not sent yet, is in the files as you left it.\n`;
  if (!code || !pull) return undefined;
  return code.sent ? `The operator sent your change of ${code.on}: ${code.sent}\n`
    : `${code.on} has other commits since your change, which was not sent and is no longer in the files.\n`;
}

async function promptOf(work, { entries, changed, resumed, me, from, texts, kept, draft, pull }) {
  const { title, steps, rounds } = work;
  const now = entries.map(asRead);
  const code = codeText(work, { from, kept, draft, pull });
  const last = rounds.at(-1);
  const said = last.by ? `\nWhat the factory saw there: ${last.said}.\n\n${await stageRules("news", { alone: true })}`
    : `\nWhat the operator says, in their own words:\n\n${last.said}`;
  if (resumed) {
    return [code, changed && `It is no longer as you read it. This is how it is now:\n\n${asData(now)}`,
      texts.length > 0 && `They posted these texts, or changed them, and this is how they are now:\n\n${
        asData(texts)}`, said].filter(Boolean).join("\n");
  }
  const before = rounds.slice(0, -1).map((round) => ({ [round.by ?? "operator"]: round.said,
    you: round.answer?.reply }));
  return [await stageRules("work"), "\n", asData({ operator: me, title,
    todo: steps.map(({ id, what, notes }) => ({ id, what, notes })), entries: now,
    ...before.length > 0 && { before, texts } }), "\n", code, said].filter(Boolean).join("");
}

/**
 * Adds to `entries` what the `texts` answer elsewhere, such as the topic of the forum where a rule is discussed, so
 * that they can be posted there. What cannot be read, or not by everyone, stays out: the texts are then refused.
 */
async function addPlaces(texts, entries, outside) {
  if (entries.some((entry) => entry.private)) return;
  for (const { on } of texts) {
    if (entries.some(({ id }) => id === on)) continue;
    const entry = await Promise.resolve(on).then(outside.readEntry).catch(() => undefined);
    if (entry && !entry.private) entries.push(entry);
  }
}

/** The repository whose code goes with the `entries`; that of the factory when none does, as a sandbox needs one. */
async function repositoryOf(steps, { root, config }, outside) {
  for (const { id } of steps) {
    const { repository, key } = outside.partsOf(id);
    if (repository) return repository;
    const found = key && await outside.findTarget(key, { config, root }).catch(() => undefined);
    if (found) return found.repository;
  }
  return FACTORY;
}

/** Has Claude answer the operator about `id`, and `say` where it is. What stops it is kept. Resolves to the work. */
export const goOnWithWork = ({ root, config, id, say = () => {} }, outside) => withWork(root, id, async (work) => {
  if (!isClaudesTurn(work)) return work;
  delete work.stopped;
  const path = pathIn(root, id);
  const checkout = path("checkout");
  const { rounds } = work;
  try {
    // Read again each time: someone can have answered since. A place that Claude added goes once nobody can read it.
    const readAt = new Date(outside.now()).toISOString();
    const read = await Promise.all(work.steps.map((step) => outside.readEntry(step.id).catch((error) => {
      if (!step.added) throw error;
    })));
    work.steps = work.steps.filter((_, i) => read[i]);
    const { steps } = work;
    const entries = read.filter(Boolean);
    const now = JSON.stringify(entries);
    const changed = now !== await readFile(path("entries.json"), "utf8").catch(() => undefined);
    const secret = entries.find((entry) => entry.private);
    // It stays so: its session goes on with what it read.
    if (secret) work.private = true;
    if (work.private && !secret) throw new Error("It is no longer private: end this conversation, then start again.");
    // An answer on another pull request does not make its code the work.
    const chosen = steps.filter(({ added }) => !added);
    const pull = work.private ? undefined : toFinish(entries.slice(0, chosen.length));
    const kept = keptCode(work, pull);
    const draft = keptCode({ code: work.draft }, pull);
    const repository = pull ? outside.partsOf(pull.id).repository : secret ? undefined
      : await repositoryOf(chosen, { root, config }, outside);
    const { url, from } = secret
      ? await outside.checkoutPrivate({ ...outside.partsOf(secret.id), base: secret.base }, checkout)
      : { url: await outside.checkout(repository, checkout) };
    const onto = pull && await outside.openBase({ checkout, base: pull.base, onto: (draft ?? kept)?.onto });
    const me = await outside.operator();
    let checks = 0;
    let code;
    const problemWithCode = async (found, name) => {
      if (!found.commit.trim()) return undefined;
      if (!pull) return "No pull request here can get code from you: leave `code.commit` empty, and say why.";
      checks += 1;
      const checked = await checkCode({ root, config, path, key: `work-${slugOf(id)}`, name, url, checkout, onto, pull,
        repository, code: found, kept, say, round: `${rounds.length}-${checks}` }, outside);
      code = checked.code;
      return checked.problem;
    };
    const { answer, log } = await goOn(work, { path, file: `round-${rounds.length}`, checkout, url, hide: [],
      // Anthropic's servers do the searches, and would send the words of a search out.
      web: !secret, tools: secret ? WRITE_TOOLS.filter((tool) => tool !== "WebSearch") : WRITE_TOOLS,
      name: `factory-work-${slugOf(id)}`,
      schema: WORK_ANSWER, limits: config.work,
      before: (draft ?? kept) && ((name) => sendKept(name, { path, draft }, outside)),
      unfinished: pull && (async (name) => {
        const isThere = await keepDraft(name, { path, checkout, onto, kept }, outside);
        work.draft = isThere ? { on: pull.id, onto, head: pull.head } : undefined;
      }),
      promptOf: (resumed) => promptOf(work, { entries, changed, resumed, me, from, texts: theirsOf(work), kept,
        draft, pull }),
      problemWith: async (found, { name }) => {
        await addPlaces(found.texts, entries, outside);
        return problemWithTexts(found, entries) ?? await problemWithCode(found.code, name);
      } }, outside);
    const used = entries.filter(({ id }, i) => i < steps.length || answer.texts.some(({ on }) => on === id));
    steps.push(...used.slice(steps.length).map((entry) =>
      ({ ...stepOf(entry, "Claude wrote an answer there"), added: true })));
    await writeFile(path("entries.json"), JSON.stringify(used));
    // Those who read a private pull request know of the vulnerability.
    if (secret) for (const text of answer.texts) text.security = false;
    // They approved what it was, not the commits that came since.
    if (work.approved && !used.some((entry) => readOf(work, entry).includes(work.approved.head))) {
      const own = used.find((entry) => entry.id === id);
      if (own && rounds.at(-1).by && answer.quiet) {
        const { head, from = head } = work.approved;
        Object.assign(work.approved, { head: own.head, from });
      }
      else delete work.approved;
    }
    // The one of the operator, or a draft, cannot be approved.
    if (answer.approve) answer.approve = Boolean(await toApprove(root, work, outside.readAccount));
    Object.assign(rounds.at(-1), { answer });
    work.readAt = readAt;
    if (work.watch) delete work.watch.news;
    if (code) {
      work.code = { ...code, model: modelName(log) };
      delete work.draft;
    }
    // It can no longer be sent: the pull request has other commits, or is closed.
    else if (!kept && !work.code?.sent) delete work.code;
  } catch (error) {
    work.stopped = oneLine(error.message);
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
  return work;
});

/**
 * Posts `texts` of the last answer about `id`, each a `{ number, text }` with the words that the operator left. The new
 * comments on a pull request go out as one review, so that its author is told once. With `approve`, that review also
 * approves the pull request, as approveFromWork() does. Each one is kept at once.
 */
export const postFromWork = (root, { id, texts, approve, shown }, outside) => withWork(root, id, async (work) => {
  const { answer } = work.rounds.at(-1);
  if (!answer) throw new Error("Claude did not answer yet.");
  const chosen = texts.map(({ number, text }) => {
    const one = answer.texts[number - 1];
    if (!one) throw new Error("There is no such text.");
    if (one.security) throw new Error("It may tell of a vulnerability: the factory does not post it.");
    const words = String(text ?? "").trim();
    if (!words) throw new Error("A text is empty.");
    if (!one.posted) one.text = words;
    return one;
  }).filter(({ posted }) => !posted);
  const entries = JSON.parse(await readFile(pathIn(root, id)("entries.json"), "utf8"));
  // Nothing goes out when it cannot be approved.
  const accepted = approve && await readToApprove(root, work, outside);
  const send = async (group, action) => {
    // Kept before: the factory can stop before it gets the answer.
    for (const one of group) one.tried = true;
    await save(root, work);
    try {
      const url = await action();
      for (const one of group) one.posted = url;
    } catch (error) {
      if (!error.refused) throw new Error(`It may be posted: look there before you try again. ${error.message}`);
      for (const one of group) delete one.tried;
      throw new Error(`Nothing was posted. ${error.message}`);
    }
    for (const one of group) delete one.tried;
    work.at = new Date(outside.now()).toISOString();
    await save(root, work);
  };
  for (const entry of entries) {
    const own = chosen.filter(({ on }) => on === entry.id);
    // First, as a comment can say that it is changed.
    const described = own.filter(({ description }) => description);
    for (const one of described) await send([one], () => outside.describePull(entry, one.text));
    const review = entry.kind === "pull request" ? own.filter(({ to, description }) => !to && !description) : [];
    const approving = async (group) => {
      const url = await outside.approvePull(accepted, group);
      work.approved = { url, head: accepted.head };
      return url;
    };
    if (accepted?.id === entry.id) {
      // The lines are those that Claude read: what the operator sent since can have moved them.
      const inline = review.some(({ path }) => path);
      if (inline) await send(review, () => outside.postReview(entry, review));
      await send(inline ? [] : review, () => approving(inline ? [] : review));
    } else if (review.length > 0) await send(review, () => outside.postReview(entry, review));
    for (const one of own.filter((text) => !review.includes(text) && !described.includes(text))) {
      await send([one], () => outside.postText(entry, one));
    }
  }
}, shown);

/** The change of the code that is to be sent, as a patch, for the work on `id`. */
export const readOwn = (root, id) => readFile(pathIn(root, id)(OWN), "utf8").catch(() => "");

/** What the text `number` of the last answer about `id` changes in the description of its pull request, as a patch. */
export async function readDescribed(root, id, number) {
  const { rounds } = await readOne(pathIn(root, id)) ?? { rounds: [] };
  const one = rounds.at(-1)?.answer?.texts[number - 1];
  const entry = one?.description && (await readEntries(root, id)).find((found) => found.id === one.on);
  return entry ? diffTexts(entry.body, one.text, "Description.md") : "";
}

/** Sends the change of the code to the branch of the pull request of `id`, once the operator says so. */
export const sendFromWork = (root, { id, shown }, outside) => withWork(root, id, async (work) => {
  if (isClaudesTurn(work)) throw new Error("Claude did not answer yet.");
  const { code } = work;
  if (!code || code.sent) throw new Error("There is no change to send.");
  const pull = await outside.readEntry(code.on);
  if (!keptCode(work, pull) || !toFinish([pull])) {
    throw new Error("Not sent: the pull request is closed, or has other commits than Claude read. Ask it to go on.");
  }
  const path = pathIn(root, id);
  const checkout = path("checkout");
  try {
    const { repository } = outside.partsOf(pull.id);
    await outside.checkout(repository, checkout);
    code.sent = await sendCode({ code, path, pull, repository, checkout }, outside);
    work.at = new Date(outside.now()).toISOString();
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
}, shown);

const readEntries = (root, id) => readFile(pathIn(root, id)("entries.json"), "utf8").then(JSON.parse, () => []);
/** The commits of `pull` that the operator can know of: the last one that Claude read, and what they sent. */
const readOf = ({ code }, pull) => [pull.head, code?.on === pull.id && code.sent?.split("/").at(-1)].filter(Boolean);

/**
 * The pull request of someone else that the operator can approve, as `{ on, url }`: with a `url` once they did, until
 * Claude reads other commits. Undefined when there is none. `account` resolves to their name on GitHub.
 */
export async function toApprove(root, work, account) {
  const entries = await readEntries(root, work.id);
  const pull = entries.find(({ id, kind, state, draft, private: secret }) => kind === "pull request"
    && state === "open" && !draft && !secret && work.steps.some((step) => step.id === id && !step.added));
  if (!pull || pull.author === await account()) return undefined;
  const { approved } = work;
  return { on: pull.id, ...approved && readOf(work, pull).includes(approved.head) && { url: approved.url } };
}

/** The pull request to approve, as it is now; undefined once it is approved. It fails when nobody read it as it is. */
async function readToApprove(root, work, outside) {
  const { on, url } = await toApprove(root, work, outside.readAccount) ?? {};
  if (!on) throw new Error("There is no pull request to approve.");
  if (url) return undefined;
  const read = (await readEntries(root, work.id)).find((entry) => entry.id === on);
  const pull = await outside.readEntry(on);
  if (pull.state !== "open" || pull.draft) {
    throw new Error(`Not approved: the pull request is ${pull.draft ? "a draft" : pull.state}.`);
  }
  if (!readOf(work, read).includes(pull.head)) {
    throw new Error("Not approved: the pull request has other commits than Claude read. Ask it what they change.");
  }
  return pull;
}

/** Approves the pull request of `id` on GitHub, once the operator says so, and only as they could read it. */
export const approveFromWork = (root, { id, shown }, outside) =>
  postFromWork(root, { id, texts: [], approve: true, shown }, outside);

/** Whether the pull request of `work` is followed. What is private has its own way to be merged. */
const isFollowed = (work) => work.id.startsWith("gh:") && !isSecret(work);

/**
 * Looks where the pull requests that the operator talks about are, except those that Claude is at work on. Resolves to
 * the ids of those that Claude has to read again: someone did something there, the operator has nothing left to send,
 * and nothing more came for `everyMinutes`, so that ten commits are read once.
 */
export async function followWorks(root, { everyMinutes, rounds: most }, isBusy, outside) {
  const works = (await readWorks(root)).filter((work) => isFollowed(work) && !isBusy(work.id)
    && work.watch?.pull.state !== "merged");
  if (works.length === 0) return [];
  const pulls = await outside.readPulls(works.map(({ id }) => id));
  const now = outside.now();
  const again = await Promise.all(works.map(({ id }) => pulls[id] && withWork(root, id, async (work) => {
    if (work.ended) return undefined;
    const pull = pulls[id];
    const read = (await readEntries(root, id)).find((entry) => entry.id === id);
    const { news: before, declined } = work.watch ?? {};
    // One that stopped reads it all when it goes on.
    const found = pull.state === "open" && !isClaudesTurn(work) ? newsOf(work, pull, read) : undefined;
    const news = found && { ...found, since: before?.key === found.key ? before.since : now };
    const at = new Date(now).toISOString();
    work.watch = { at, pull, news, declined, over: pull.state === "open" ? undefined : work.watch?.over ?? at };
    if (!news || !leftOf(work).settled) return undefined;
    // Anyone can write there: it must not cost without end.
    const asked = work.rounds.length - 1 - work.rounds.findLastIndex(({ by }) => !by);
    work.watch.waits = asked >= most;
    if (work.watch.waits || now - news.since < everyMinutes * 60_000 * 0.9) return undefined;
    if (pull.checks === "red") work.broken = pull.head;
    work.rounds.push({ said: news.says, by: "factory", at: new Date(now).toISOString() });
    return id;
  }).catch((error) => {
    if (error.code !== "BUSY") throw error;
  })));
  return again.filter(Boolean);
}

/** Leaves what is left about `id` as it is, and goes on following its pull request. */
export const waitInWork = (root, { id, shown }, outside) => withWork(root, id, (work) => {
  if (isClaudesTurn(work)) throw new Error("Claude did not answer yet.");
  work.seen = work.rounds.length;
  work.at = new Date(outside.now()).toISOString();
  if (work.watch) work.watch.declined = work.watch.pull.head;
}, shown);

/** Merges the pull request of `id` as one commit with this message, once the operator says so. */
export const mergeFromWork = (root, { id, title, body, shown }, outside) => withWork(root, id, async (work) => {
  if (!isFollowed(work)) throw new Error("It is not merged from here.");
  const subject = oneLine(String(title ?? ""));
  if (!subject) throw new Error("Not merged: the commit has no title.");
  const look = async () => (await outside.readPulls([id]))[id];
  const pull = await look();
  if (!pull) throw new Error("Not merged: GitHub does not give this pull request.");
  const why = whyNotMerge(pull, isAccepted(work, pull));
  if (why) throw new Error(`Not merged: ${why}.`);
  const text = String(body ?? "").trim();
  const credits = (await outside.readCredits(id)).filter((line) => !text.toLowerCase().includes(line.toLowerCase()));
  try {
    await outside.mergePullRequest({ ...outside.partsOf(id), commit: pull.head, title: subject,
      body: [text, credits.join("\n")].filter(Boolean).join("\n\n") });
  } catch (error) {
    // The merge itself can have worked, or someone else did it.
    if ((await look().catch(() => undefined))?.state !== "merged") throw new Error(`Not merged. ${error.message}`);
  }
  const at = new Date(outside.now()).toISOString();
  work.watch = { at, pull: { ...pull, state: "merged" }, over: at };
  work.at = at;
}, shown);

/** Ends the work on `id`: the next time starts anew. */
export const endWork = (root, { id }) => withWork(root, id, (work) => {
  work.ended = true;
});
