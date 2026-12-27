// A spec, for a topic that has no issue yet: a session reads the code, then asks the operator what only they can
// decide, in rounds, until nothing is left open. It then writes the spec, and the issues that make it. Nothing is
// created before the operator says so.
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NEW_ISSUE, NO_PROJECT, problemWithNewIssues } from "./issue-fields.mjs";
import { FACTORY, askSession } from "./learn.mjs";
import { HOW_TO_SHOW, earlierFiles, folderOf, keepFiles, served } from "./made.mjs";
import { checkKey, withLock } from "./record.mjs";
import { list, object, upTo } from "./schema.mjs";
import { oneLine } from "./terminal.mjs";
import { asData, brief, stageRules } from "./writing.mjs";
import { trackerOf, trackerRules } from "./trackers.mjs";

const TOOLS = ["Bash", "Read", "Edit", "Write", "Skill", "WebSearch"];
const SESSION = "session.tar";
const fileName = upTo(80);

/** What the session answers each time: questions, or the spec with its issues once none is left. */
export const SPEC_ANSWER = object({
  title: upTo(100),
  understood: upTo(600),
  decided: list(object({ what: upTo(200), why: brief }), 40),
  // The first option is the one that the session recommends.
  questions: list(object({ title: upTo(120), text: upTo(600), why: brief,
    options: list(object({ name: upTo(120), text: brief, file: fileName }), 4) }), 6),
  later: list(brief, 12),
  outOfScope: list(brief, 12),
  spec: upTo(20_000),
  // `key` is that of an issue that was created from an earlier version of the spec.
  issues: list(object({ ...NEW_ISSUE.properties, key: upTo(40), security: { type: "boolean" },
    after: { type: "array", items: { type: "integer" } } }), 15),
});

/** Where to work, for a spec that names no repository: the one that fits best first. */
const WHERE_ANSWER = object({ sure: { type: "boolean" },
  repositories: list(object({ name: upTo(120), why: brief }), 4) });

const started = /^\d{4}-\d\d-\d\dT[\d-]+Z$/;
const nameOf = (at) => String(at).replace(/[:.]/g, "-");
function folderFor(root, at) {
  const name = nameOf(at);
  if (!started.test(name)) throw new Error("There is no such spec");
  return join(root, "specs", name);
}
const recordOf = (root, at) => {
  const folder = folderFor(root, at);
  return { path: (...parts) => join(folder, ...parts) };
};
async function save(root, spec) {
  const file = join(folderFor(root, spec.started), "spec.json");
  await writeFile(`${file}.new`, `${JSON.stringify(spec, null, 2)}\n`);
  await rename(`${file}.new`, file);
}
async function readSpec(root, at) {
  const file = join(folderFor(root, at), "spec.json");
  return JSON.parse(await readFile(file, "utf8").catch(() => {
    throw new Error("There is no such spec");
  }));
}
/** Runs `action` with a spec, then keeps what it changed. Only one does at a time: another one fails with BUSY. */
const withSpec = (root, at, action) => withLock(async () => {
  const spec = await readSpec(root, at);
  try {
    return await action(spec);
  } finally {
    await save(root, spec);
  }
}, root, join("specs", `${nameOf(at)}.lock`));

/** Whether Claude has to work on it: at the start, and when the last round got its answers. */
export const isClaudes = ({ rounds }) => rounds.length === 0 || Boolean(rounds.at(-1).replies);

/** The specs of this machine that the operator did not close, the last one first. */
export async function readSpecs(root) {
  const names = (await readdir(join(root, "specs")).catch(() => [])).filter((name) => started.test(name));
  const all = await Promise.all(names.map((name) => readSpec(root, name).catch(() => undefined)));
  return all.filter((spec) => spec && !spec.closed)
    .sort((one, other) => Date.parse(other.started) - Date.parse(one.started));
}

/**
 * Keeps a new spec about `idea`, for the repository that `where` names, as findTarget() reads it, or for the one that
 * Claude finds when it is empty. Resolves to when it started, its name.
 */
export async function newSpec({ root, config, where, idea }, outside) {
  const what = String(idea ?? "").trim();
  if (!what) throw new Error("Say first what you want.");
  const target = String(where ?? "").trim() ? await outside.findTarget(where, { config, root }) : {};
  const spec = { started: new Date(outside.now()).toISOString(), ...target, idea: what, costUsd: 0,
    rounds: [], created: [] };
  await mkdir(folderFor(root, spec.started), { recursive: true });
  await save(root, spec);
  return spec.started;
}

const listOf = (created) => created.map(({ key, title }) => `${key} (${title})`).join(", ");
/**
 * What is wrong with an answer, `files` being all that the session has shown and `created` the issues that exist
 * already; undefined when it can be used.
 */
export function problemWithSpec({ questions, spec, issues }, { project, files, created = [] }) {
  if (Boolean(spec.trim()) === questions.length > 0) {
    return "Answer with `questions`, or with `spec` once nothing is left to ask: one of them, and never both.";
  }
  if (questions.length > 0 && issues.length > 0) return "`issues` come with the spec, once nothing is left to ask.";
  const alone = questions.find(({ options }) => options.length < 2);
  if (alone) return `This question has less than two options: ${oneLine(alone.title)}`;
  const missing = questions.flatMap(({ options }) => options).find(({ file }) => file && !files.includes(file));
  if (missing) return `There is no such file in \`~/files\`: ${oneLine(missing.file)}`;
  const wrong = issues.findIndex(({ after }, i) => after.some((number) => number < 1 || number > i));
  if (wrong >= 0) return `\`after\` of the issue ${wrong + 1} must only have the numbers of issues before it.`;
  const keys = issues.map(({ key }) => key).filter(Boolean);
  if (spec && (keys.length !== created.length || created.some(({ key }) => !keys.includes(key)))) {
    return "In `issues`, `key` must be there once for each issue that is created already, and empty for the others. "
      + `Created: ${listOf(created) || "none"}.`;
  }
  return problemWithNewIssues(issues, project);
}

/** The replies of the operator to the questions of a round, as the session reads them. */
function saidOf({ answer: { questions }, replies: { choices, note } }) {
  const lines = questions.map(({ title, options }, i) => {
    const { option, text } = choices[i] ?? {};
    const said = [options[option]?.name, text].filter(Boolean).join(". ");
    return `- ${title}: ${said || "(no answer)"}`;
  });
  return [...lines, note && `${lines.length > 0 ? "\n" : ""}${note}`].filter(Boolean).join("\n");
}

/** What the session is told: all of it the first time, or when it could not be kept, then only what is new. */
async function promptOf(spec, { project, issues, resumed }) {
  const { key, repository, idea, rounds } = spec;
  const last = rounds.at(-1);
  if (resumed) {
    return [`The operator answers, in their own words:\n\n${saidOf(last)}`,
      spec.created.length > 0 && `These issues are created: ${listOf(spec.created)}.`]
      .filter(Boolean).join("\n\n");
  }
  // Questions can come after a spec, which is then to be written again.
  const { spec: text, issues: cut } = rounds.findLast(({ answer }) => answer.spec)?.answer ?? {};
  const before = last && { decided: last.answer.decided, later: last.answer.later, outOfScope: last.answer.outOfScope,
    spec: text, issues: cut, created: spec.created };
  return [await trackerRules(key), await stageRules("spec"), "\n", HOW_TO_SHOW, "\n\n",
    asData({ repository, project: key ? { key, ...project } : undefined, openIssues: issues, ...before && { before } }),
    `\nWhat the operator wants, in their own words:\n\n${idea}`,
    last ? `\n\nThey were asked questions before, and answered the last ones so:\n\n${saidOf(last)}` : ""].join("");
}

/**
 * Finds the repository of a spec that names none. Resolves to it as findTarget() does, or to undefined after it asked
 * the operator, as a round with one question.
 */
async function findWhere(spec, { root, config, record, checkout }, outside) {
  const asked = spec.rounds.at(-1);
  if (asked) {
    const { choices: [{ option, text }], note } = asked.replies;
    try {
      return await outside.findTarget(asked.answer.questions[0].options[option]?.name || text || note,
        { config, root });
    } catch (error) {
      // The question is asked again, with what is wrong.
      delete asked.replies;
      throw error;
    }
  }
  const all = await outside.listRepositories(root);
  // This session only reads a list. A sandbox needs some code: that of the factory is always there.
  const url = await outside.checkout(FACTORY, checkout);
  const { answer: { sure, repositories } } = await askSession({ costs: spec, folder: record.path(), file: "where",
    checkout, url, hide: [], tools: ["Bash", "Read", "WebSearch"], schema: WHERE_ANSWER, limits: config.spec,
    name: `factory-where-${nameOf(spec.started).toLowerCase()}`,
    prompt: [await stageRules("where"), "\n", asData({ repositories: all }),
      `\nWhat the operator wants, in their own words:\n\n${spec.idea}`].join(""),
    problemWith: ({ sure: certain, repositories: found }) => {
      const wrong = found.find(({ name }) => !all.some((one) => one.name === name));
      if (wrong) return `This is not in \`repositories\`: ${oneLine(wrong.name)}`;
      return found.length < (certain ? 1 : 2) ? "Name one repository when you are sure, and two at least otherwise."
        : undefined;
    } }, outside);
  await rm(checkout, { recursive: true, force: true });
  if (sure) return outside.findTarget(repositories[0].name, { config, root });
  spec.rounds.push({ files: [], left: [], answer: { title: spec.idea.split("\n")[0].slice(0, 80), understood: "", decided: [],
    later: [], outOfScope: [], spec: "", issues: [], questions: [{ title: "In which repository?",
      text: "It could go in several. You can also write another one.", why: "",
      options: repositories.map(({ name, why }) => ({ name, text: why, file: "" })) }] } });
  return undefined;
}

/**
 * Has Claude go on with a spec, until it has questions or is written. What stops it is kept in the spec. Resolves to
 * the spec.
 */
export const thinkSpec = ({ root, config, started: at }, outside) => withSpec(root, at, async (spec) => {
  const { rounds } = spec;
  const record = recordOf(root, at);
  const limits = config.spec;
  if (!isClaudes(spec)) return spec;
  delete spec.stopped;
  const checkout = record.path("checkout");
  let resumed;
  try {
    if (!spec.repository) {
      // The specs of an older version only have the key.
      const found = spec.key ? await outside.findTarget(spec.key, { config, root })
        : await findWhere(spec, { root, config, record, checkout }, outside);
      if (!found) return spec;
      Object.assign(spec, found);
    }
    const { key, repository } = spec;
    const [project, issues, archive] = await Promise.all([key ? outside.readProject(key) : NO_PROJECT,
      key ? outside.openTitles(key) : [],
      spec.session && readFile(record.path(SESSION)).catch(() => undefined)]);
    resumed = archive && spec.session;
    const earlier = await earlierFiles(record, "spec", rounds);
    let shown;
    const url = await outside.checkout(repository, checkout);
    // It reads more than it builds: it works beside an issue, so that the operator does not wait for that one to end.
    const { answer } = await askSession({
      costs: spec, folder: record.path(), file: `round-${rounds.length + 1}`, checkout, url, hide: [], tools: TOOLS,
      name: `factory-spec-${nameOf(at).toLowerCase()}`, schema: SPEC_ANSWER, resumed,
      // Its cost and its cap count from the first round.
      limits: { ...limits, budgetUsd: limits.budgetUsd + (resumed?.costUsd ?? 0) },
      prompt: await promptOf(spec, { project, issues, resumed }),
      before: async (name) => {
        await outside.sendFiles(name, earlier);
        if (resumed) await outside.restoreSession(name, archive);
      },
      problemWith: async (found, { name }) => {
        shown = await outside.takeFiles(name, earlier);
        return problemWithSpec(found, { project, files: Object.keys({ ...earlier, ...shown.files }),
          created: spec.created });
      },
      after: async (name, session) => {
        spec.session = undefined;
        // Without it, the next round starts from what was decided: it never costs the answer.
        const kept = await outside.saveSession(name, session.id).catch(() => undefined);
        if (!kept) return;
        await writeFile(record.path(SESSION), kept);
        spec.session = session;
      },
    }, outside);
    rounds.push({ answer, files: await keepFiles(record, "spec", rounds.length, shown.files), left: shown.left });
  } catch (error) {
    spec.stopped = oneLine(error.message);
    // The next try goes on with that session once more, then without it, from what was decided.
    if (resumed?.failed) delete spec.session;
    else if (resumed && spec.session === resumed) resumed.failed = true;
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
  return spec;
});

/**
 * Keeps what the operator answers to the last round: a `{ option, text }` for each question, `option` being the number
 * of the one they chose, and a `note` on anything else.
 */
export const answerSpec = (root, { started: at, choices = [], note }) => withSpec(root, at, (spec) => {
  const last = spec.rounds.at(-1);
  if (!last || last.replies) throw new Error("There is nothing to answer now.");
  const kept = last.answer.questions.map((_, i) => ({
    option: Number.isInteger(choices[i]?.option) ? choices[i].option : undefined,
    text: String(choices[i]?.text ?? "").trim() }));
  const words = String(note ?? "").trim();
  if (!words && !kept.some(({ option, text }) => option !== undefined || text)) {
    throw new Error("Answer something first.");
  }
  last.replies = { choices: kept, note: words };
});

/**
 * Creates issues of a written spec under the operator's name, in the order of the spec, and links each to those it
 * needs. `issues` has the `number` of each, with its texts as the operator left them. Resolves to their keys.
 */
export const createFromSpec = (root, { started: at, issues }, outside) => withSpec(root, at, async (spec) => {
  const last = spec.rounds.at(-1);
  if (!last?.answer.spec || last.replies) throw new Error("The spec is not written yet.");
  if (!spec.key) throw new Error(`${spec.repository} has no project in XWiki's trackers: create them yourself.`);
  if (!outside.canCorrect(spec.key)) {
    throw new Error(`${trackerOf(spec.key).token} is not set where you started the factory.`);
  }
  const keys = [];
  const unlinked = [];
  for (const { number, title, description } of [...issues].sort((one, other) => one.number - other.number)) {
    const issue = last.answer.issues[number - 1];
    if (!issue) throw new Error("There is no such issue in the spec.");
    // A tracker shows a new issue to everyone.
    if (issue.security) throw new Error("It may be a vulnerability: create it yourself, as a restricted issue.");
    if (!issue.key) {
      if (typeof title === "string" && title.trim()) issue.title = oneLine(title, 255);
      if (typeof description === "string" && description.trim()) issue.description = description.trim();
      issue.key = checkKey(await outside.createIssue(spec.key, issue));
      spec.created.push({ key: issue.key, title: issue.title });
      // Kept at once: it must not be created again if what follows fails.
      await save(root, spec);
      const needs = issue.after.map((one) => [issue.key, last.answer.issues[one - 1].key]);
      const needed = last.answer.issues.flatMap(({ after, key }) => after.includes(number) ? [[key, issue.key]] : []);
      for (const [from, to] of [...needs, ...needed].filter((pair) => pair.every(Boolean))) {
        try {
          await outside.correctIssue(from, [{ field: "link", relation: "depends on", key: to,
            text: `New link: depends on ${to}.` }]);
        } catch (error) {
          unlinked.push(`${from} depends on ${to}, but the link could not be added: ${oneLine(error.message)}`);
        }
      }
    }
    keys.push(issue.key);
  }
  if (unlinked.length > 0) spec.unlinked = [...spec.unlinked ?? [], ...unlinked];
  return keys;
});

/** Takes a spec off the page. Its folder stays. */
export const closeSpec = (root, { started: at }) => withSpec(root, at, (spec) => {
  spec.closed = true;
});

/** What the browser gets for the file `name` of the round `at` of a spec, or for its text without a round. */
export async function specFile(root, { of, at, name }) {
  const spec = await readSpec(root, of).catch(() => undefined);
  if (!spec) return undefined;
  if (at === undefined) {
    const text = spec.rounds.findLast(({ answer }) => answer.spec)?.answer.spec;
    return text && served("spec.md", Buffer.from(text));
  }
  if (!spec.rounds[at]?.files.includes(name)) return undefined;
  return served(name, await readFile(recordOf(root, of).path(folderOf("spec", at), name)).catch(() => undefined));
}
