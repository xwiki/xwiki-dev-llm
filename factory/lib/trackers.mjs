// Where the issues of each project are: in XWiki's JIRA, or in its OpenProject. The key of an issue tells which.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openTitles, titlesAbout } from "./care.mjs";
import { openIssues } from "./intake.mjs";
import { readLikely } from "./known-issues.mjs";
import {
  attachToIssue, correctIssue, createIssue, createVersion, linkAdvisory, readClosing, readProject, wasReopened, whoAmI,
} from "./issue-fields.mjs";
import * as openProject from "./openproject.mjs";
import { asOperator, readIssue, readReporter } from "./triage.mjs";
import { stageRules } from "./writing.mjs";

const JIRA = { name: "JIRA", token: "JIRA_API_TOKEN", userFile: "jira-user", syntax: "JIRA's syntax",
  linksPullRequests: true, hasConfidential: true,
  versions: (project) => `https://jira.xwiki.org/projects/${project}`, readIssue, readProject, readClosing,
  openIssues, openTitles, titlesAbout, createIssue, createVersion, linkAdvisory, attachToIssue, correctIssue, whoAmI,
  wasReopened,
  readLikely, readReporter };
const OPENPROJECT = { name: "OpenProject", token: "OPENPROJECT_API_TOKEN", userFile: "openproject-user",
  syntax: "Markdown", versions: () => "https://op.xwiki.org/projects", ...openProject };
/** The addresses of an issue, without its key. */
export const ISSUES = { JIRA: "https://jira.xwiki.org/browse/", OpenProject: "https://op.xwiki.org/work_packages/" };

let inOpenProject;

/** The keys of the projects of OpenProject, once loadTrackers() has read them. */
export const openProjects = () => inOpenProject ?? [];

/**
 * Learns which projects are in OpenProject. When it does not answer, those of the last time in `root` are used, or none
 * until the next call: the issues of JIRA must not wait for it.
 */
export async function loadTrackers(root, read = openProject.readKeys) {
  if (inOpenProject) return;
  const file = join(root, "openproject.json");
  try {
    const keys = await read();
    await mkdir(root, { recursive: true });
    await writeFile(file, `${JSON.stringify(keys)}\n`);
    inOpenProject = keys;
  } catch {
    const known = await readFile(file, "utf8").catch(() => undefined);
    inOpenProject = known && JSON.parse(known);
  }
}

/** The tracker of an issue, or of a project, from its key. */
export const trackerOf = (key) => openProjects().includes(key.split("-")[0]) ? OPENPROJECT : JIRA;

/** What a session is told first of the tracker of `key`: nothing for JIRA, which the other rules name. */
export const trackerRules = async (key) =>
  trackerOf(key) === OPENPROJECT ? `${await stageRules("openproject", { alone: true })}\n` : "";

/** The address of an issue. */
export const issueUrl = (key) => `${ISSUES[trackerOf(key).name]}${key}`;

/** The function `name` of the tracker of its first argument, a key. */
const inTracker = (name) => async (key, ...others) => trackerOf(key)[name](key, ...others);

/** OpenProject has nothing that only some people can read, and never gets the token of JIRA. */
const readPrivately = (key) => trackerOf(key) === JIRA ? readIssue(key, asOperator)
  : trackerOf(key).readIssue(key);

/** What the factory does in the tracker of an issue. */
export const trackers = {
  ...Object.fromEntries(["readIssue", "readProject", "readClosing", "createIssue", "createVersion", "attachToIssue",
    "linkAdvisory", "correctIssue", "openTitles", "titlesAbout", "wasReopened", "readReporter"]
    .map((name) => [name, inTracker(name)])),
  /** Reads an issue as the operator, who can read the confidential ones. */
  readPrivately,
  /** Whether only some people can read the issue. OpenProject has none of these. */
  isConfidential: async (key) => trackerOf(key).hasConfidential
    ? Boolean((await readPrivately(key))?.restricted) : false,
  whoAmI: (key) => trackerOf(key).whoAmI(),
  canCorrect: (key) => Boolean(process.env[trackerOf(key).token]),
  /** The open issues of all the `projects`, those of JIRA first. One that does not answer does not hide the other's. */
  openIssues: async ({ projects, ...search }) => {
    const asked = await Promise.allSettled([JIRA, OPENPROJECT].map((tracker) => [tracker,
      projects.filter((project) => trackerOf(project) === tracker)]).filter(([, own]) => own.length > 0)
      .map(([tracker, own]) => tracker.openIssues({ ...search, projects: own,
        known: search.known?.filter((key) => own.includes(key.split("-")[0])) })));
    const read = asked.filter(({ status }) => status === "fulfilled");
    if (asked.length > 0 && read.length === 0) throw asked[0].reason;
    return read.flatMap(({ value }) => value);
  },
};
