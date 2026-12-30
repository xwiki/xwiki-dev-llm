// The way out of a private fix: a draft security advisory on GitHub, its temporary private fork, and the pull request
// there. Only the administrators of the repository and the security team can read them.
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { isPrivateFork } from "./secret.mjs";
import { securityPlugin } from "./session.mjs";
import { NEEDS_ACCESS, list, object, text, upTo } from "./schema.mjs";
import { oneLine } from "./text.mjs";
import { asData, brief, stageRules } from "./writing.mjs";

const POLICY = "https://dev.xwiki.org/xwiki/rest/wikis/dev/spaces/Community/spaces/SecurityPolicy/pages/WebHome";
/** GitHub says that a fork can take five minutes. */
const FORK_MS = 5 * 60_000;
const EVERY_MS = 5_000;

export const ADVISORY_ANSWER = object({
  outcome: { type: "string", enum: ["done", "blocked"] },
  problem: brief,
  commit: text,
  title: upTo(1000),
  description: upTo(60_000),
  cvss: upTo(200),
  cwe: upTo(20),
  products: list(object({ name: upTo(200), vulnerable: upTo(100), fixed: upTo(50) }), 40),
  needsAccess: NEEDS_ACCESS,
});

/** The security policy of XWiki as it is now: the values of the scores and the template of an advisory are there. */
export async function readPolicy(request = fetch) {
  // Without a name, the site answers 403.
  const response = await request(POLICY, { signal: AbortSignal.timeout(30_000),
    headers: { Accept: "application/json", "User-Agent": "xwiki-software-factory" } });
  if (!response.ok) throw new Error(`dev.xwiki.org answered ${response.status} for the security policy`);
  return (await response.json()).content;
}

export const advisoryPrompt = async (facts) =>
  `${await stageRules("advisory", { alone: true })}\n${asData(facts)}`;

/** The affected versions as the operator reads and edits them, a line each, and back. */
export const productLines = (products) => products.map(({ name, vulnerable, fixed }) =>
  [name, vulnerable, fixed].map((one) => oneLine(one)).join(" | ")).join("\n");
export const productsOf = (lines) => lines.split("\n").filter((line) => line.trim()).map((line) => {
  const [name = "", vulnerable = "", fixed = "", ...more] = line.split("|").map((part) => part.trim());
  return { name, vulnerable, fixed: more.length > 0 ? undefined : fixed };
});

const BOUND = String.raw`(?:>=|<=|<|=) [\w.-]+`;
const RANGE = new RegExp(`^${BOUND}(?:, ${BOUND})?$`);

/** Why the texts of an advisory cannot go to GitHub as they are; undefined when they can. */
export function problemWithAdvisory({ title, description, cvss, cwe, products }) {
  if (!title.trim() || !description.trim()) return "An advisory needs a title and a description.";
  if (!/^CVSS:4\.0(\/[A-Z]{1,3}:[A-Z])+$/.test(cvss.trim())) {
    return "The score must be a vector such as CVSS:4.0/AV:N/….";
  }
  if (!/^CWE-\d+$/.test(cwe.trim())) return "The weakness must be one such as CWE-862.";
  if (products.length === 0) return "An advisory needs an affected product.";
  const wrong = products.find(({ name, vulnerable, fixed }) => !/^[\w.-]+:[\w.-]+$/.test(name)
    || !RANGE.test(vulnerable) || fixed === undefined || !/^[\w.-]*$/.test(fixed));
  return wrong && `This affected product is not as GitHub takes it: "${wrong.name} | ${wrong.vulnerable} | ${
    wrong.fixed ?? ""}". Write it as "group:artifact | >= 1.0, < 2.0 | 2.0".`;
}

/**
 * Why the message of the commit cannot be used; undefined when it can. It is `start` and what the commit does when
 * `hidden`, the title of an issue that nobody else can read, is given, and only `start` otherwise.
 */
export function problemWithNeutral(commit, { start, hidden }) {
  const first = commit.trimStart().split("\n")[0].trimEnd();
  if (!hidden) return first === start ? undefined : `The first line of the commit message must be "${start}".`;
  if (!first.startsWith(start) || !first.slice(start.length).trim()) {
    return `The first line of the commit message must be "${start}" and what the commit does.`;
  }
  return commit.toLowerCase().includes(oneLine(hidden).toLowerCase())
    ? "The commit message has the title of the confidential issue, and becomes public with the merge." : undefined;
}

const TELLS = new RegExp("\\b(vulnerab\\w*|exploit\\w*|malicious|attack\\w*|security|CVE|CVSS|GHSA|XSS|CSRF|SSRF|RCE"
  + "|injection|bypass\\w*|privilege\\w*)\\b", "i");

/** The word that would tell of a vulnerability in the message of the commit, after a first line that is `isPublic`. */
export const tellingWord = (commit, isPublic) =>
  TELLS.exec(isPublic ? commit.trimStart().split("\n").slice(1).join("\n") : commit)?.[0];

const SECURITY_REPOSITORY = "xwiki/xwiki-dev-security-llm";
const REPORT = "Report the vulnerability to security@xwiki.org instead.";

/**
 * Why the operator may not work on a vulnerability of `repository`; undefined when they may. Only its committers who
 * can read the private repository of the security plugin do, whatever is installed here. What cannot be checked is
 * refused.
 */
export async function whyNoSecurity(repository, runner = run) {
  const read = async (name) => {
    try {
      return await gh([`repos/${name}`], {}, runner);
    } catch (error) {
      if (/HTTP 40[34]/.test(error.message)) return undefined;
      throw new Error(`GitHub did not say whether you may work on a vulnerability: ${oneLine(error.message)}`);
    }
  };
  const [own, plugin] = await Promise.all([read(repository), read(SECURITY_REPOSITORY)]);
  if (!own?.permissions?.push) return `Only a committer of ${repository} can work on its vulnerabilities. ${REPORT}`;
  if (!plugin) return `Only who can read the private repository ${SECURITY_REPOSITORY} can work on one. ${REPORT}`;
  return await securityPlugin(runner) ? undefined
    : `It needs the plugin \`xwiki-security\` of ${SECURITY_REPOSITORY}, which is not installed here.`;
}

/** Whether the operator administers `repository`: others can create its advisories only as its security managers. */
export const isAdmin = async (repository, runner = run) =>
  Boolean((await gh([`repos/${repository}`], {}, runner)).permissions?.admin);

const parts = ({ ghsa_id: id, html_url: url, private_fork: fork }) => ({ id, url, fork: fork?.full_name });

/** The advisory that names one of the issues `keys` and is not published nor closed; undefined when there is none. */
export async function findAdvisory({ repository, keys }, runner = run) {
  const all = (await gh([`repos/${repository}/security-advisories?per_page=100`, "--paginate", "--slurp"], {}, runner))
    .flat();
  const found = all.find(({ state, summary, description }) => ["draft", "triage"].includes(state)
    && keys.some((key) => new RegExp(`\\b${key}\\b`).test(`${summary}\n${description}`)));
  return found && parts(found);
}

/** Creates the draft advisory, which the security team can read too. `untold` says why they cannot. */
export async function createAdvisory({ repository, title, description, cvss, cwe, products }, runner = run) {
  const send = (path, method, body) => gh([path, "--method", method, "--input", "-"],
    { input: JSON.stringify(body) }, runner);
  const created = parts(await send(`repos/${repository}/security-advisories`, "POST", {
    summary: oneLine(title), description: description.trim(), cvss_vector_string: cvss.trim(), cwe_ids: [cwe.trim()],
    vulnerabilities: products.map(({ name, vulnerable, fixed }) => ({ package: { ecosystem: "maven", name },
      vulnerable_version_range: vulnerable, patched_versions: fixed || null })) }));
  try {
    // It is refused in the first request.
    await send(`repos/${repository}/security-advisories/${created.id}`, "PATCH", { collaborating_teams: ["security"] });
    return created;
  } catch (error) {
    return { ...created, untold: oneLine(error.message) };
  }
}

/** The private fork of an advisory, created if it has none. Resolves to its name once it can be used. */
export async function openFork({ repository, id, base }, runner = run,
  { now = Date.now, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) } = {}) {
  const path = `repos/${repository}/security-advisories/${id}`;
  const fork = parts(await gh([path], {}, runner)).fork
    ?? (await gh([`${path}/forks`, "--method", "POST"], {}, runner)).full_name;
  if (!isPrivateFork(fork, repository)) {
    throw new Error(`GitHub gave ${fork} as the private fork, which does not look like one`);
  }
  const until = now() + FORK_MS;
  for (;;) {
    try {
      const { private: isPrivate } = await gh([`repos/${fork}`], {}, runner);
      if (isPrivate === false) throw new Error("PUBLIC");
      await gh([`repos/${fork}/branches/${encodeURIComponent(base)}`], {}, runner);
      return fork;
    } catch (error) {
      if (error.message === "PUBLIC") throw new Error(`${fork} is not private: nothing was sent there`);
      if (now() > until) throw new Error(`The private fork is not ready yet: ${oneLine(error.message)}`);
      await wait(EVERY_MS);
    }
  }
}
