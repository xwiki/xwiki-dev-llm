// The repository of each project: the factory takes the issues of any of them in the organizations of XWiki.
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keyOfProject } from "./openproject.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { trackerOf } from "./trackers.mjs";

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
  // The word can be anywhere in the file.
  const fits = await Promise.all(names.map(async (name) => {
    const { key } = await projectIn(await readPom(name, runner), find);
    return key === project && !(await gh([`repos/${name}`], {}, runner)).archived;
  }));
  return names.filter((_, i) => fits[i]);
}

/** The repositories found so far, by project, kept in `root`. */
export const foundRepositories = async (root) =>
  JSON.parse(await readFile(join(root, "projects.json"), "utf8").catch(() => "{}"));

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

async function find(key, { repositories, notYet = {} }, root, search) {
  const [project] = key.split("-");
  if (notYet[project]) throw new Error(`The factory does not take the issues of ${project}: ${notYet[project]}`);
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
