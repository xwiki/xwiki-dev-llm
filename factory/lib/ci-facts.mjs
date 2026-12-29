// What GitHub and ci.xwiki.org say of a red build: what broke it, and the commits that it has since the last good one.
import { MAIN_FOLDER, buildRevision, buildSummaries, grepLog, jobUrl } from "../../xwiki/scripts/jenkins.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";

/** The folder of ci.xwiki.org for the repositories of each GitHub organization. */
export const JENKINS_FOLDERS = { xwiki: MAIN_FOLDER, "xwiki-contrib": "XWiki Contrib" };
const MOST_COMMITS = 40;
const MOST_FILES = 40;
const MOST_PATCH = 40_000;
/** What tools write when they make a build fail. Most lines with [ERROR] are what the tests of a front end print. */
const BREAKS = [/Failed to execute goal/, /\[ERROR\]\s+\S+\.\w+:\[?\d+/, /\berror\s+TS\d+/, /\bFAIL\s+\S+\.\w+/,
  /Rule \d+: \S+ failed with message/, /Missing header in:/, /QUALITY GATE STATUS: FAILED/, /API problems found/];

/** The lines of the log of a build that say what broke it. The log can have 80 MB: only these are kept. */
export const readBreaks = (buildUrl, read = grepLog) =>
  read(`${buildUrl}/consoleText`, BREAKS, { max: 40, lineLength: 400, maxBytes: 300e6 });

const jenkins = { buildSummaries, buildRevision };

/** The commit that a build has, `revision`, and the last build before it that no error stopped, `good`. */
export async function branchBuilds({ repository, branch, build }, reader = jenkins) {
  const [owner, name] = repository.split("/");
  const job = jobUrl(JENKINS_FOLDERS[owner], name, branch);
  const last = (await reader.buildSummaries(job, 30))
    .find(({ number, building, result }) => number < build && !building && ["SUCCESS", "UNSTABLE"].includes(result));
  const [revision, good] = await Promise.all([build, last?.number].map((number) =>
    number && reader.buildRevision(`${job}/${number}`, name)));
  if (!revision) throw new Error(`ci.xwiki.org does not say which commit the build ${build} has`);
  return { revision, good: good ? { number: last.number, revision: good } : undefined };
}

const read = (repository, id, runner) => gh([`repos/${repository}/commits/${id}`], {}, runner);

/** What these commits change, the start of it when it is long. */
export async function changesOf(repository, ids, runner = run) {
  const commits = await Promise.all(ids.map((id) => read(repository, id, runner)));
  return commits.map(({ sha, files = [] }) => ({ id: sha, files: files.map(({ filename }) => filename),
    patch: files.map(({ filename, patch = "" }) => `${filename}\n${patch}`).join("\n").slice(0, MOST_PATCH) }));
}

/** The commits that `to` has and `from` does not, the newest last, and what each changes when `files` is set. */
export async function commitsBetween(repository, from, to, { files = false } = {}, runner = run) {
  const { commits } = await gh([`repos/${repository}/compare/${from}...${encodeURIComponent(to)}`], {}, runner);
  return Promise.all(commits.slice(-MOST_COMMITS).map(async ({ sha, commit: { message } }) => ({ id: sha,
    title: message.split("\n")[0],
    ...files && { files: ((await read(repository, sha, runner)).files ?? []).slice(0, MOST_FILES)
      .map(({ filename }) => filename) } })));
}
