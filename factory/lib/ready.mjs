// Whether the factory can take the issues of a repository, and how well it can work on them.
import { buildSummaries, jobUrl } from "../../xwiki/scripts/jenkins.mjs";
import { JENKINS_FOLDERS } from "./after-merge.mjs";
import { projectIn, readPom } from "./projects.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { describeNeeds } from "./setup.mjs";
import { testsOf } from "./template.mjs";
import { trackerOf, trackers } from "./trackers.mjs";

const plural = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;

const world = { ...trackers, buildSummaries,
  pom: readPom,
  paths: async (repository, runner = run) => {
    const { tree, truncated } = await gh([`repos/${repository}/git/trees/HEAD?recursive=1`], {}, runner);
    if (truncated) throw new Error("GitHub does not list all its files");
    return tree.map(({ path }) => path);
  },
  branch: async (repository, runner = run) => (await gh([`repos/${repository}`], {}, runner)).default_branch,
};

/** The lines to print for what checkReady() resolves to. */
export const describeReady = ({ needs, ready, found }) => [found, "", ...describeNeeds(needs), "", ready
  ? "The factory can take its issues. The first one that you accept prepares its sandboxes, which takes minutes."
  : "The factory cannot take its issues."];

/**
 * What the factory needs of `repository`, each as checkSetup() gives it, and whether it is `ready`: nothing needed is
 * missing.
 */
export async function checkReady(repository, { types }, outside = world) {
  const [owner, name] = repository.split("/");
  if (!name || !Object.hasOwn(JENKINS_FOLDERS, owner)) {
    throw new Error(`${repository} is not a repository of ${Object.keys(JENKINS_FOLDERS).join(" or ")}`);
  }
  const [pom, paths, branch] = await Promise.all([outside.pom(repository), outside.paths(repository),
    outside.branch(repository)]);
  const { key, url } = await projectIn(pom);
  const tracker = key ? trackerOf(key).name : "JIRA or OpenProject";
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
    { name: `Issues in ${tracker}`, ok: Boolean(project), detail: key
      ? `${tracker} has no project ${key} that everyone can read`
      : `its pom.xml gives ${url ?? "no tracker"}, and the factory only knows jira.xwiki.org and op.xwiki.org`,
    todo: ["The factory cannot take its issues yet"] },
    { name: "Bugs that nobody has", ok: open?.length > 0, optional: true,
      detail: open ? "none is open" : `${tracker} did not say`, todo: ["There may be nothing to do in it"] },
    { name: "Builds on CI", ok: Boolean(last), optional: true, detail: "ci.xwiki.org has none of its main branch",
      todo: ["The factory cannot tell how a fix does after its merge"] },
    { name: "Green on CI", ok: !last || last.result === "SUCCESS", optional: true,
      detail: `its last build is ${last?.result}`, todo: ["A fix is hard to judge on a red branch: repair it first"] },
    { name: "Unit tests", ok: tests.unit > 0, optional: true, detail: "it has none",
      todo: ["Each fix needs the first test of its module, so expect longer runs"] },
    { name: "Functional tests", ok: tests.functional.length > 0, optional: true, detail: "it has none",
      todo: ["What only a browser shows is proved by the screenshots and the manual test alone"] },
  ];
  return { needs, ready: needs.every(({ ok, optional }) => ok || optional),
    found: `${open ? `${plural(open.length, "open bug")} that nobody has, ` : ""}${
      plural(tests.unit, "unit test")} and ${plural(tests.functional.length, "functional test")}, counted by class` };
}
