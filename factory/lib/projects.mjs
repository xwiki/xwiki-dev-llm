// The repository of each project: the factory takes the issues of any of them in the organizations of XWiki.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keyOfProject } from "./openproject.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { oneLine } from "./terminal.mjs";
import { trackerOf } from "./trackers.mjs";

const OWNERS = ["xwiki", "xwiki-contrib"];
const DAY_MS = 24 * 3_600_000;
const AT_ONCE = 5;

/** The project of the issues that a pom.xml gives: `{ key }` in XWiki's JIRA or OpenProject, `{ url }` elsewhere. */
export async function projectIn(pom, find = keyOfProject) {
  const text = pom.replace(/<!--[\s\S]*?-->/g, "");
  const key = /<xwiki\.issueManagement\.jira\.id>\s*([A-Z][A-Z0-9]*)\s*</.exec(text)?.[1];
  if (key) return { key };
  const url = (/<xwiki\.issueManagement\.url>([^<]+)</.exec(text)
    ?? /<issueManagement>[\s\S]*?<url>([^<]+)<\/url>/.exec(text))?.[1].trim();
  const inJira = /^https?:\/\/jira\.xwiki\.org\/(?:browse|projects)\/([A-Z][A-Z0-9]*)\/?$/.exec(url ?? "")?.[1];
  const name = /^https?:\/\/op\.xwiki\.org\/projects\/([\w-]+)\/?$/.exec(url ?? "")?.[1];
  const found = inJira ?? (name && await find(name));
  return found ? { key: found } : { url };
}

/** The pom.xml at the root of a repository, on its main branch. */
export async function readPom(repository, runner = run) {
  const { content } = await gh([`repos/${repository}/contents/pom.xml`], {}, runner);
  return Buffer.from(content, "base64").toString();
}

/** The repositories whose root pom.xml names `project`, among the public ones of XWiki that are not archived. */
export async function searchRepositories(project, runner = run, find = undefined) {
  // An address in OpenProject has a name of the project that is not its key.
  const words = trackerOf(project).name === "OpenProject" ? '"op.xwiki.org/projects"' : project;
  const query = `${words} issueManagement filename:pom.xml org:xwiki-contrib org:xwiki`;
  const { items } = await gh(["-X", "GET", "search/code", "-f", `q=${query}`, "-f", "per_page=100"], {}, runner)
    .catch((error) => {
      throw /rate limit/.test(error.message)
        ? new Error("GitHub limits how often its code can be searched: try again in a minute") : error;
    });
  // The operator can also see private ones, such as those of the fixes of vulnerabilities.
  const names = items.filter(({ path, repository }) => path === "pom.xml" && !repository.private)
    .map(({ repository }) => repository.full_name);
  // The word can be anywhere in the file, so there can be a hundred to read. A few at a time: GitHub can refuse
  // every request for a while after too many at once.
  const fits = [];
  while (fits.length < names.length) {
    fits.push(...await Promise.all(names.slice(fits.length, fits.length + AT_ONCE).map(async (name) => {
      const { key } = await projectIn(await readPom(name, runner), find);
      return key === project && !(await gh([`repos/${name}`], {}, runner)).archived;
    })));
  }
  return names.filter((_, i) => fits[i]);
}

/** The repositories found so far, by project, kept in `root`. */
export const foundRepositories = async (root) =>
  JSON.parse(await readFile(join(root, "projects.json"), "utf8").catch(() => "{}"));

/**
 * The public repositories of XWiki that are not archived, as `{ name, about }`, read once a day and kept in `root`.
 * Those of the last time are used when GitHub does not answer.
 */
export async function listRepositories(root, { now = Date.now, runner = run } = {}) {
  const file = join(root, "repositories.json");
  const kept = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
  if (now() - Date.parse(kept.at) < DAY_MS) return kept.all;
  try {
    const pages = await Promise.all(OWNERS.map((owner) =>
      gh([`orgs/${owner}/repos?type=public&per_page=100`, "--paginate", "--slurp"], {}, runner)));
    const all = pages.flat(2).filter((one) => !one.archived && !one.private)
      .map((one) => ({ name: one.full_name, about: oneLine(one.description ?? "", 160) }));
    await mkdir(root, { recursive: true });
    await writeFile(`${file}.new`, JSON.stringify({ at: new Date(now()).toISOString(), all }));
    await rename(`${file}.new`, file);
    return all;
  } catch (error) {
    if (kept.all) return kept.all;
    throw error;
  }
}

/**
 * What the operator names: a repository, by its name or its address on GitHub, or a project, by its key or that of an
 * issue. Resolves to the `repository`, and to the `key` of its project, empty when XWiki has no tracker for it.
 */
export async function findTarget(text, { config, root, find = findRepository, list = listRepositories, runner = run }) {
  const words = String(text ?? "").trim();
  if (/^[A-Z][A-Z0-9]*(-\d+)?$/.test(words)) {
    return { key: words.split("-")[0], repository: await find(words, config, root) };
  }
  const path = words.replace(/^(https?:\/\/)?(www\.)?github\.com\//, "").replace(/(\.git)?\/?$/, "");
  let name = /^[\w.-]+\/[\w.-]+/.exec(path)?.[0];
  if (!name) {
    const all = (await list(root)).map((one) => one.name);
    const fits = all.filter((one) => one.split("/")[1].toLowerCase() === path.toLowerCase());
    if (fits.length > 1) throw new Error(`Which one: ${fits.join(" or ")}?`);
    [name] = fits;
  }
  if (!name) {
    throw new Error(`XWiki has no public repository named "${oneLine(words, 80)}". Give its address on GitHub.`);
  }
  const found = await gh([`repos/${name}`], {}, runner).catch((error) => {
    throw /404/.test(error.message) ? new Error(`GitHub has no repository ${name}.`) : error;
  });
  // Its sessions can read the web: nothing private may be near them.
  if (found.private) throw new Error(`${name} is private: the factory only reads public code.`);
  const repository = found.full_name;
  const known = Object.entries({ ...await foundRepositories(root), ...config.repositories })
    .find(([, one]) => one === repository)?.[0];
  if (known || !OWNERS.includes(repository.split("/")[0])) return { repository, key: known ?? "" };
  const pom = await readPom(repository, runner).catch((error) => {
    if (/404/.test(error.message)) return "";
    throw error;
  });
  return { repository, key: (await projectIn(pom)).key ?? "" };
}

/** One search at a time: GitHub limits them, and each one adds to the same file. */
let last = Promise.resolve();

/**
 * The repository of the project of `key`: the one that the configuration gives in `repositories`, or the one that names
 * this project in its pom.xml, which is searched once.
 */
export function findRepository(key, config, root, search = searchRepositories) {
  const next = last.catch(() => {}).then(() => find(key, config, root, search));
  last = next;
  return next;
}

async function find(key, { repositories }, root, search) {
  const [project] = key.split("-");
  const known = repositories[project] ?? (await foundRepositories(root))[project];
  if (known) return known;
  const found = await search(project);
  if (found.length !== 1) {
    throw new Error(`${found.length === 0 ? `No repository of xwiki or xwiki-contrib names the project ${project} in `
      + "its pom.xml" : `Several repositories name the project ${project}: ${found.join(", ")}`}. `
      + `Give its own in "repositories" in factory/config.json.`);
  }
  const file = join(root, "projects.json");
  const all = { ...await foundRepositories(root), [project]: found[0] };
  await writeFile(`${file}.new`, `${JSON.stringify(all, null, 2)}\n`);
  await rename(`${file}.new`, file);
  return found[0];
}
