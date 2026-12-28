// Care runs: a session looks for one kind of problem in a repository, with a proof of each, and another one tries
// to refute them. Nothing changes in the extension: the operator reads what is left, and has an issue created for what
// is worth it, which then goes through the factory as any other.
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NEW_ISSUE, NO_PROJECT, problemWithNewIssues } from "./issue-fields.mjs";
import { CHECK_ANSWER, askSession, problemWithChecks } from "./learn.mjs";
import { isLarge } from "./modules.mjs";
import { takeTurn } from "./queue.mjs";
import { checkKey, withLock } from "./record.mjs";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { list, object, upTo } from "./schema.mjs";
import { PICTURE as PICTURE_NAME, keepPictures } from "./show.mjs";
import { oneLine } from "./terminal.mjs";
import { asData, brief, stageRules } from "./writing.mjs";
import { trackerOf, trackerRules } from "./trackers.mjs";

/** What can be looked for. `site` is there when it needs an XWiki with the extension. */
export const KINDS = {
  tests: { name: "Tests that miss errors" },
  design: { name: "Code to simplify" },
  architecture: { name: "Architecture to improve" },
  ui: { name: "Problems of the pages", site: true },
};
const TOOLS = ["Bash", "Read", "Edit", "Write", "Skill", "WebSearch"];

/** What a session answers; at most `most` findings. */
export const careAnswer = (most) => object({
  looked: list(object({ what: upTo(200), result: upTo(300) }), 60),
  notLooked: list(upTo(300), 20),
  findings: list(object({
    title: upTo(200), why: brief, proof: upTo(2500), places: list(upTo(300), 12),
    size: { type: "string", enum: ["small", "medium", "large"] },
    security: { type: "boolean" },
    picture: upTo(45),
    issue: NEW_ISSUE,
  }), most),
});

/** What the second session answers: with the texts of an issue that must say something else, empty otherwise. */
const CARE_CHECK = object({ checks: { type: "array", items: object({
  ...CHECK_ANSWER.properties.checks.items.properties,
  issue: object({ title: NEW_ISSUE.properties.title, description: NEW_ISSUE.properties.description }),
}) } });

/** The finding with what the second session said of it, and its issue as that session corrected it. */
function withCheck(finding, { issue: { title, description }, ...check }) {
  const right = { ...title.trim() ? { title: oneLine(title, 255) } : {},
    ...description.trim() ? { description: description.trim() } : {} };
  return { ...finding, issue: { ...finding.issue, ...right }, check };
}

const started = /^\d{4}-\d\d-\d\dT[\d-]+Z$/;
const folderOf = (root, name) => {
  if (!started.test(name)) throw new Error("There is no such care run");
  return join(root, "care", name);
};
async function save(root, name, care) {
  const file = join(folderOf(root, name), "care.json");
  await writeFile(`${file}.new`, `${JSON.stringify(care, null, 2)}\n`);
  await rename(`${file}.new`, file);
}
/** Whether it is under way, perhaps in another window of the factory. */
export const isPending = ({ ended, stopped }) => !ended && !stopped;
/** Says of the runs that did not end, when none is under way, that they were stopped, and removes their code. */
async function closePending(root) {
  for (const care of (await readCare(root)).filter(isPending)) {
    care.stopped = "The factory was stopped before its end.";
    // A session only tells its cost when it ends: that of the one that was cut is not counted.
    care.cut = true;
    await rm(join(folderOf(root, nameOf(care)), "checkout"), { recursive: true, force: true });
    await save(root, nameOf(care), care);
  }
}
/** To do when the factory starts: what it did not end was cut, unless another window is at it. */
export const closeCare = (root) => withLock(() => closePending(root), root, join("care", "lock"))
  .catch((error) => {
    if (error.code !== "BUSY") throw error;
  });
const nameOf = ({ started: at }) => at.replace(/[:.]/g, "-");

/** The care runs of this machine, the last one first. */
export async function readCare(root) {
  const names = (await readdir(join(root, "care")).catch(() => [])).filter((name) => started.test(name));
  const all = await Promise.all(names.map((name) => readFile(join(root, "care", name, "care.json"), "utf8")
    .then(JSON.parse).catch(() => undefined)));
  return all.filter(Boolean).sort((one, other) => Date.parse(other.started) - Date.parse(one.started));
}

/** What is wrong with an answer, whose `pictures` were taken from the sandbox; undefined when it can be used. */
function problemWithCare({ looked, findings }, { project, kind, pictures }) {
  if (looked.length === 0) return "`looked` does not say what you looked at.";
  const empty = findings.find(({ proof }) => !proof.trim());
  if (empty) return `There is no proof of this: ${oneLine(empty.title)}`;
  if (KINDS[kind].site) {
    const missing = findings.find(({ picture }) => !pictures[picture]);
    if (missing) return `There is no PNG picture of less than 3 MB in \`~/shots/${oneLine(missing.picture)}\`.`;
  }
  return problemWithNewIssues(findings.map(({ issue }) => issue), project);
}

const hasPom = (folder) => access(join(folder, "pom.xml")).then(() => true, () => false);

/** Waits for the machine: an issue that is under way comes first. */
async function inTurn(root, action) {
  const { result } = await takeTurn(action, { root, stage: "care", wait: async (ready) => {
    let timer;
    await Promise.race([ready, new Promise((resolve) => {
      timer = setTimeout(resolve, 10_000);
    })].filter(Boolean));
    clearTimeout(timer);
    return false;
  } });
  return result;
}

/**
 * Looks for problems of `kind` in the repository that `where` names, as findTarget() reads it, or in the part of it
 * that `only` says, and keeps the result in `care`. Resolves to it. Only one is under way on a machine:
 * another one fails with the code BUSY.
 */
export async function careRun({ root, config, where, only, kind }, outside) {
  const { care: limits } = config;
  if (!Object.hasOwn(KINDS, kind)) throw new Error("There is no such care run");
  if (!String(where ?? "").trim()) throw new Error("Say first where to look.");
  const { repository, key } = await outside.findTarget(where, { config, root });
  const part = oneLine(String(only ?? "").trim(), 300);
  if (isLarge(config, repository)) {
    if (!part) throw new Error(`${repository} is too big to be searched whole: say in which part of it.`);
    if (KINDS[kind].site) throw new Error(`The pages of ${repository} cannot be searched yet: it is too big to build.`);
  }
  return withLock(async () => {
    await closePending(root);
    const known = (await readCare(root))
      .filter((one) => one.repository ? one.repository === repository : one.key === key);
    const care = { started: new Date(outside.now()).toISOString(), repository, key, part, kind, costUsd: 0,
      looked: [], notLooked: [], findings: [] };
    const name = nameOf(care);
    const folder = folderOf(root, name);
    await mkdir(folder, { recursive: true });
    const checkout = join(folder, "checkout");
    await save(root, name, care);
    try {
      const url = await outside.checkout(repository, checkout);
      care.commit = await outside.commitOf(checkout);
      const project = key ? await outside.readProject(key) : NO_PROJECT;
      const { titles, partial } = key ? await outside.titlesAbout(key, { part, components: project.components })
        : { titles: [] };
      const last = known.find((one) => one.kind === kind && one.ended && (one.part ?? "") === part);
      const site = KINDS[kind].site && ((sandbox) => outside.startSites(sandbox, undefined, repository));
      const context = { costs: care, folder, checkout, url, hide: [], tools: TOOLS,
        name: `factory-care-${kind}`, small: false, before: site };
      let pictures = {};
      const rules = async (stage) => [await trackerRules(key), await stageRules(stage), "\n",
        await stageRules(`care-${kind}`, { alone: true })].join("");
      // What Maven does not build needs nothing more than the common one.
      if (key || await hasPom(checkout)) {
        await inTurn(root, () => outside.readyTemplate(repository, { say: () => {} }));
      }
      const { answer } = await inTurn(root, async () => askSession({ ...context, limits: limits.read, file: "read",
        schema: careAnswer(limits.most),
        prompt: `${await rules("care")}\n${asData({ repository, project: key ? { key, ...project } : undefined,
          only: part || undefined, most: limits.most,
          openIssues: titles, openIssuesPartial: partial || undefined, notLookedLastTime: last?.notLooked ?? [],
          known: known.flatMap(({ findings }) => findings)
            .map(({ title, check, dropped }) => ({ title, refuted: check?.verdict === "refuted", dropped })) })}`,
        problemWith: async (found, { name: sandbox }) => {
          const wanted = found.findings.map(({ picture }) => picture).filter((one) => PICTURE_NAME.test(one));
          pictures = wanted.length > 0 ? await outside.takePictures(sandbox, wanted) : {};
          return problemWithCare(found, { project, kind, pictures });
        } }, outside));
      Object.assign(care, { looked: answer.looked, notLooked: answer.notLooked });
      if (answer.findings.length > 0) {
        await keepPictures(join(folder, "shots"), pictures);
        const numbered = answer.findings.map((one, i) => ({ number: i + 1, ...one }));
        // They cost most of the search: they stay when the second session fails.
        care.findings = numbered.map((one) => ({ ...one, check: { verdict: "unchecked", why: "", better: "" } }));
        await save(root, name, care);
        const { answer: { checks } } = await inTurn(root, async () => askSession({ ...context, limits: limits.check,
          file: "check", schema: CARE_CHECK, prompt: `${await rules("care-check")}\n${asData(numbered)}`,
          problemWith: (found) => problemWithChecks(found, numbered.length) }, outside));
        care.findings = numbered.map((one) => withCheck(one, checks.find(({ number }) => number === one.number)));
        for (const finding of !key ? [] : care.findings.filter(({ check }) => check.verdict !== "refuted")) {
          finding.reported = await outside.alreadyReported(key, finding.issue, config.known);
        }
      }
      care.ended = new Date(outside.now()).toISOString();
    } catch (error) {
      care.stopped = oneLine(error.message);
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
    await save(root, name, care);
    return care;
  }, root, join("care", "lock"));
}

/** Runs `action` with a care run and one of its findings, then keeps what it changed. */
async function withFinding(root, { started: at, number }, action) {
  return withLock(async () => {
    const care = (await readCare(root)).find((one) => one.started === at);
    const finding = care?.findings.find((one) => one.number === number);
    if (!finding) throw new Error("There is no such finding");
    // The end of the search writes the findings again.
    if (isPending(care)) throw new Error("This search is still under way: wait for its end.");
    const result = await action(finding, care);
    await save(root, nameOf(care), care);
    return result;
  }, root, join("care", "answer.lock"));
}

/**
 * Creates the issue of a finding, under the operator's name, with its picture. `title` and `description` are
 * the texts as the operator left them. Resolves to its key.
 */
export const fileFinding = (root, { title, description, ...asked }, outside) =>
  withFinding(root, asked, async (finding, care) => {
    if (finding.issueKey) return finding.issueKey;
    // A tracker shows a new issue to everyone.
    if (finding.security) throw new Error("It may be a vulnerability: create it yourself, as a restricted issue.");
    if (!care.key) throw new Error(`${care.repository} has no project in XWiki's trackers: create it yourself.`);
    if (!outside.canCorrect(care.key)) {
      throw new Error(`${trackerOf(care.key).token} is not set where you started the factory.`);
    }
    if (typeof title === "string" && title.trim()) finding.issue.title = oneLine(title, 255);
    if (typeof description === "string" && description.trim()) finding.issue.description = description.trim();
    finding.issueKey = checkKey(await outside.createIssue(care.key, finding.issue));
    // Kept at once: it must not be created again if the factory stops while it attaches the picture.
    await save(root, nameOf(care), care);
    if (finding.picture) {
      try {
        await outside.attachToIssue(finding.issueKey, finding.picture,
          await readFile(join(folderOf(root, nameOf(care)), "shots", finding.picture)));
      } catch (error) {
        finding.noPicture = oneLine(error.message);
      }
    }
    return finding.issueKey;
  });

/** Leaves a finding out for good: the next runs are told why. */
export const dropFinding = (root, { reason, ...asked }) => withFinding(root, asked, (finding) => {
  finding.dropped = oneLine(String(reason ?? ""), 300) || "The operator did not say why";
});

/** The picture `file` of a care run; undefined when it has no such one. */
export async function carePicture(root, at, file) {
  const care = (await readCare(root)).find((one) => one.started === at);
  if (!PICTURE_NAME.test(file) || !care?.findings.some(({ picture }) => picture === file)) return undefined;
  return readFile(join(folderOf(root, nameOf(care)), "shots", file)).catch(() => undefined);
}

/** The most open issues that a session is given. */
const MOST_TITLES = 300;

/** The open issues of a project that pass `filter`, as `KEY: title`, the last ones first, and their `total`. */
async function readTitles(project, filter, get) {
  const more = filter && ` AND (${filter})`;
  const jql = encodeURIComponent(`project = "${project}" AND resolution is EMPTY${more} ORDER BY created DESC`);
  const response = await get(`https://jira.xwiki.org/rest/api/2/search?maxResults=${MOST_TITLES}&fields=summary&jql=${
    jql}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`JIRA answered ${response.status} for the open issues of ${project}`);
  const { total, issues } = await response.json();
  return { total, titles: issues.map(({ key, fields }) => `${key}: ${fields.summary}`) };
}

/** The open issues of a project that everyone can read, as `KEY: title`, the last ones first. */
export async function openTitles(project, get = fetch) {
  return (await readTitles(project, "", get)).titles;
}

/** The words of a part written in plain English that name nothing. */
const PLAIN = ["the", "and", "for", "module", "modules", "xwiki", "platform"];
/**
 * The words that name a part of a repository. The modules of a component have its name first, and are in its folder:
 * the first word of the first one says which it is, and the others, such as `api` or `default`, are everywhere.
 */
export const wordsOf = (part) => [...new Set(part.toLowerCase().split(/[\s,]+/).flatMap((one) => {
  const modules = one.split("/").map((name) => /^xwiki-[a-z]+-([a-z0-9]+)/.exec(name)?.[1]).filter(Boolean);
  if (modules.length > 0) return modules.find((name) => name !== "core") ?? [];
  return one.split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !PLAIN.includes(word));
}))];

/** The `components` of JIRA that these words name: `icon` is `Icon` and `Icon - Icon Themes`. */
function componentsOf(words, components) {
  const plain = (word) => word.replace(/s$/, "");
  const named = words.map(plain);
  return components.filter((component) => {
    const own = component.split(" - ")[0].toLowerCase().split(/\s+/).map(plain);
    return named.includes(own.join("")) || own.every((word) => named.includes(word));
  });
}

/**
 * The open issues of a project that a search in `part` must know, as openTitles() gives them: all of them when they
 * are few, otherwise those whose component or title names the part, then those whose description does. `partial` says
 * that the project has others.
 */
export async function titlesAbout(project, { part, components }, get = fetch) {
  const { total, titles } = await readTitles(project, "", get);
  const partial = total > titles.length;
  const words = wordsOf(part);
  if (!partial || words.length === 0) return { titles, partial };
  const having = (field) => words.map((word) => `${field} ~ "${word}"`).join(" OR ");
  const own = componentsOf(words, components).map((name) => JSON.stringify(name));
  const inOwn = own.length > 0 ? `component in (${own.join(",")}) OR ` : "";
  const near = await readTitles(project, `${inOwn}${having("summary")}`, get);
  const far = near.titles.length < MOST_TITLES ? await readTitles(project, having("description"), get) : { titles: [] };
  return { titles: [...new Set([...near.titles, ...far.titles])].slice(0, MOST_TITLES), partial };
}

/** The commit checked out in `checkout`. */
export const commitOf = async (checkout, runner = run) =>
  (await git(checkout, ["rev-parse", "HEAD"], {}, runner)).toString().trim();
