// Whether the factory can take the issues of another repository, and what to add to its configuration for that.
import { buildSummaries, jobUrl } from "../../xwiki/scripts/jenkins.mjs";
import { JENKINS_FOLDERS } from "./after-merge.mjs";
import { openIssues } from "./intake.mjs";
import { readProject } from "./issue-fields.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { describeNeeds } from "./setup.mjs";

const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The project of the issues that a pom.xml gives, `{ key }` in XWiki's JIRA or `{ url }` elsewhere. */
export function trackerOf(pom) {
  const text = pom.replace(/<!--[\s\S]*?-->/g, "");
  const key = /<xwiki\.issueManagement\.jira\.id>\s*([A-Z][A-Z0-9]*)\s*</.exec(text)?.[1];
  if (key) return { key };
  const url = (/<xwiki\.issueManagement\.url>([^<]+)</.exec(text)
    ?? /<issueManagement>[\s\S]*?<url>([^<]+)<\/url>/.exec(text))?.[1].trim();
  const inJira = /^https?:\/\/jira\.xwiki\.org\/(?:browse|projects)\/([A-Z][A-Z0-9]*)\/?$/.exec(url ?? "")?.[1];
  return inJira ? { key: inJira } : { url };
}

/** The version of the parent that a pom.xml gives. */
const parentOf = (pom) => /<parent>[\s\S]*?<version>\s*([^<\s]+)[\s\S]*?<\/parent>/.exec(pom)?.[1];

/** The tests among the `paths` of a repository: how many unit tests, and the functional ones, `{ module, name }`. */
export function testsOf(paths) {
  const functional = paths.flatMap((path) => {
    const [, module, name] = /^(?:(.+)\/)?src\/test\/it\/.*?([^/]+IT)\.java$/.exec(path) ?? [];
    return name ? [{ module: module ?? ".", name }] : [];
  });
  return { unit: paths.filter((path) => /(?:^|\/)src\/test\/java\/.+Tests?\.java$/.test(path)).length, functional };
}

const world = { readProject, openIssues, buildSummaries,
  pom: async (repository, runner = run) => {
    const { content } = await gh([`repos/${repository}/contents/pom.xml`], {}, runner);
    return Buffer.from(content, "base64").toString();
  },
  paths: async (repository, runner = run) => {
    const { tree, truncated } = await gh([`repos/${repository}/git/trees/HEAD?recursive=1`], {}, runner);
    if (truncated) throw new Error("GitHub does not list all its files");
    return tree.map(({ path }) => path);
  },
  branch: async (repository, runner = run) => (await gh([`repos/${repository}`], {}, runner)).default_branch,
};

/** The lines to print for what checkReady() resolves to. */
export const describeReady = ({ needs, add, found }) => [found, "", ...describeNeeds(needs), "", ...add ? [
  "The factory can take its issues. Add this to factory/config.json, then run `node factory/factory.mjs template`,",
  "which proves that a sandbox can build and test it:", JSON.stringify(add, null, 2)]
  : ["The factory cannot take its issues."]];

/**
 * What the factory needs of `repository`, each as checkSetup() gives it, and `add`: the entries for its configuration,
 * once nothing needed is missing.
 */
export async function checkReady(repository, { types }, outside = world) {
  const [owner, name] = repository.split("/");
  if (!name || !Object.hasOwn(JENKINS_FOLDERS, owner)) {
    throw new Error(`${repository} is not a repository of ${Object.keys(JENKINS_FOLDERS).join(" or ")}`);
  }
  const [pom, paths, branch] = await Promise.all([outside.pom(repository), outside.paths(repository),
    outside.branch(repository)]);
  const { key, url } = trackerOf(pom);
  const tests = testsOf(paths);
  const [project, open, builds] = await Promise.all([
    // Only this answer says something of the project.
    key && outside.readProject(key).catch((error) => {
      if (/\b404\b/.test(error.message)) return undefined;
      throw error;
    }),
    key && outside.openIssues({ projects: [key], types }).catch(() => undefined),
    outside.buildSummaries(jobUrl(JENKINS_FOLDERS[owner], name, branch), 5).catch(() => []),
  ]);
  const last = builds.find(({ building, result }) => !building && result);
  const needs = [
    { name: "Issues in JIRA", ok: Boolean(project), detail: key ? `JIRA has no project ${key} that everyone can read`
      : `its pom.xml gives ${url ?? "no tracker"}, and the factory only knows jira.xwiki.org`,
    todo: ["The factory cannot take its issues yet"] },
    { name: "Parent that a sandbox can download", ok: !parentOf(pom)?.endsWith("-SNAPSHOT"),
      detail: `${parentOf(pom)} is only on nexus-snapshots.xwiki.org`,
      todo: ["Builds only reach nexus.xwiki.org and Maven Central: opening that site is for you to decide"] },
    { name: "Bugs that nobody has", ok: open?.length > 0, optional: true,
      detail: open ? "none is open" : "JIRA did not say", todo: ["It may not be worth its place in the template"] },
    { name: "Builds on CI", ok: Boolean(last), optional: true, detail: "ci.xwiki.org has none of its main branch",
      todo: ["The factory cannot tell how a fix does after its merge"] },
    { name: "Green on CI", ok: !last || last.result === "SUCCESS", optional: true,
      detail: `its last build is ${last?.result}`, todo: ["A fix is hard to judge on a red branch: repair it first"] },
    { name: "Unit tests", ok: tests.unit > 0, optional: true, detail: "it has none",
      todo: ["Each fix needs the first test of its module, so expect longer runs"] },
    { name: "Functional tests", ok: tests.functional.length > 0, optional: true, detail: "it has none",
      todo: ["What only a browser shows is proved by the screenshots and the manual test alone"] },
  ];
  // The one to download the XWiki that they all run on. A class of a suite is only found through it.
  const suite = tests.functional.find(({ name: test }) => test === "AllIT");
  const other = tests.functional.find(({ module, name: test }) => test !== "AllIT"
    && (!suite || suite.module === module));
  const select = suite && other ? `AllIT$Nested${other.name}` : other?.name;
  const add = needs.every(({ ok, optional }) => ok || optional) ? { repositories: { [key]: repository },
    ...select ? { templateTests: { [key]: { module: other.module, select } } } : {} } : undefined;
  return { needs, add, found: `${open ? `${plural(open.length, "open bug")} that nobody has, ` : ""}${
    plural(tests.unit, "unit test")} and ${plural(tests.functional.length, "functional test")}, counted by class` };
}
