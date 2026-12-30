// After the merge: where the fix landed, how it does on CI there, what is left to fill in the issue, and what had to be
// corrected on the way.
import { diagnose } from "../../xwiki/skills/xwiki-ci-check/tools/lib/logs.mjs";
import { buildRevision, buildSummaries, jobUrl, outcomes, testResults } from "../../xwiki/scripts/jenkins.mjs";
import { JENKINS_FOLDERS, readBreaks } from "./ci-facts.mjs";
import { browserClassOf, inBrowser, withBrowserTests } from "./modules.mjs";
import { inScript } from "./script-tests.mjs";
import { latestBranches } from "./publish.mjs";
import { gh } from "./pull-request.mjs";
import { run } from "./sbx.mjs";
import { oneLine, plain } from "./text.mjs";
import { asData, stageRules } from "./writing.mjs";

const MAX_TESTS = 20;
/** Builds without a verdict on the code: a later one has it. */
const NO_VERDICT = ["ABORTED", "NOT_BUILT"];
/** How long a build with the fix is waited for on a branch. */
export const BUILD_WAIT_MS = 48 * 3_600_000;

/** The version that the root pom.xml of a branch builds, as JIRA names it; undefined when it is not a SNAPSHOT. */
export function versionOf(pom) {
  const own = pom.replace(/<!--[\s\S]*?-->/g, "").replace(/<parent>[\s\S]*?<\/parent>/, "")
    .split(/<(?:dependencies|dependencyManagement|build)>/)[0];
  return /<version>([^<]+)-SNAPSHOT<\/version>/.exec(own)?.[1];
}

/**
 * Where a merged pull request, or a commit without a `number`, is now: the files it changed, and the branches that
 * have it, each with its commit, the version of its pom.xml, the issues fixed there since the last release,
 * `unreleased`, and `at`, when it got there. A backport is recognized by its title, which begins with `start`.
 * `without` are the latest maintenance branches that do not have it.
 */
export async function readLanding({ repository, number, start, merge }, runner = run) {
  const get = (path, ...more) => gh([`repos/${repository}/${path}`, ...more], {}, runner);
  const all = async (path) => (await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100`, "--paginate",
    "--slurp")).flat();
  const [files, branches] = await Promise.all([number ? all(`pulls/${number}/files`)
    : get(`commits/${merge.commit}`).then((commit) => commit.files), all("branches")]);
  const others = branches.map(({ name }) => name)
    .filter((name) => name !== merge.base && /^(?:master|main|stable-.+)$/.test(name));
  const backports = await Promise.all(others.map(async (name) => {
    const since = await all(`commits?sha=${encodeURIComponent(name)}&since=${merge.at}`);
    // The newest is first: a build has the whole fix once it has that one.
    // A backport's pull request is named after its branch, and GitHub can give that name to the commit.
    const found = since.find(({ commit: { message } }) =>
      message.replace(`[${name}] `, "").startsWith(start));
    return { name, commit: found?.sha, at: found?.commit.committer?.date };
  }));
  const landed = [{ name: merge.base, commit: merge.commit, at: merge.correctedAt ?? merge.at },
    ...backports.filter(({ commit }) => commit)];
  return {
    files: files.map(({ filename }) => filename),
    without: latestBranches(backports.filter(({ commit }) => !commit).map(({ name }) => name)),
    branches: await Promise.all(landed.map(async ({ name, commit, at }) => {
      const [{ content }, log] = await Promise.all([get(`contents/pom.xml?ref=${commit}`),
        get(`commits?sha=${commit}&per_page=100`)]);
      const titles = log.map((one) => one.commit.message);
      const release = titles.findIndex((title) => title.startsWith("[maven-release-plugin]"));
      const keys = titles.slice(0, release < 0 ? undefined : release)
        .flatMap((title) => /^([A-Z][A-Z0-9]*-\d+):/.exec(title)?.[1] ?? []);
      return { name, commit, at, version: versionOf(Buffer.from(content, "base64").toString()),
        unreleased: [...new Set(keys)] };
    })),
  };
}

/**
 * The tests that must have run: those of the bug, by method, and the functional ones, by class: CI adds the types of
 * its parameters to the name of a method. Those in JavaScript are not looked for.
 */
export const expectedTests = ({ reproduce, fix }) => [
  ...reproduce.result.answer.tests.filter((test) => !inBrowser(test) && !inScript(test))
    .map(({ class: name, method }) => `${name}#${method}`),
  ...withBrowserTests(fix.result.answer.functionalTests, reproduce.result.answer.tests)
    .map(({ select }) => select.split("#")[0]),
];
/** Jenkins names a parameterized test "method{String, String}[2]", and `id` still has what is between the braces. */
const isTest = (id, expected) => expected.includes("#") ? id.replace(/\{[^}]*\}$/, "") === expected
  : browserClassOf(id.split("#")[0]) === browserClassOf(expected);

const jenkins = { buildSummaries, buildRevision, outcomes, testResults, diagnose, readBreaks };

/** Whether `commit` is in the history of `other`. */
async function contains(repository, commit, other, runner) {
  if (commit === other) return true;
  const { status } = await gh([`repos/${repository}/compare/${commit}...${other}?per_page=1`], {}, runner);
  return ["ahead", "identical"].includes(status);
}

/**
 * How the first complete build of a branch that has the fix ended, leaving out those up to the number `after`.
 * `state` is "pending" without one, "green" or "red". `missing` are the expected tests that it did not run, and
 * `ours` those that failed. `summary` is what the build says of what broke it, when it is not only failing tests.
 */
export async function checkBranch({ repository, branch, commit, since, expected, after = 0 },
  { reader = jenkins, runner = run } = {}) {
  const [owner, name] = repository.split("/");
  const job = jobUrl(JENKINS_FOLDERS[owner], name, branch);
  const builds = await reader.buildSummaries(job, 30);
  const ended = builds.filter(({ building, result }) => !building && result && !NO_VERDICT.includes(result));
  let found;
  // A build started before the merge cannot have it.
  for (const build of ended.filter(({ number, timestamp }) => number > after && timestamp >= since).reverse()) {
    const revision = await reader.buildRevision(`${job}/${build.number}`, name);
    if (revision && await contains(repository, commit, revision, runner)) {
      found = build;
      break;
    }
  }
  if (!found) return { state: "pending" };
  const url = `${job}/${found.number}`;
  const verdict = { build: found.number, url: `${url}/` };
  const ids = [...(await reader.outcomes(url)).ran];
  const missing = expected.filter((test) => !ids.some((id) => isTest(id, test)));
  if (found.result === "SUCCESS") return { ...verdict, state: "green", missing };
  const failed = [...(await reader.testResults(url)).values()].filter((test) => test.failed.size > 0);
  const before = await Promise.all(ended.filter(({ timestamp, totalCount }) => timestamp < since && totalCount !== null)
    .slice(0, 3).map(({ number }) => reader.outcomes(`${job}/${number}`)));
  // A build where only tests fail is unstable: something else broke this one too, which no test tells.
  const [cause, breaks] = failed.length > 0 && found.result === "UNSTABLE" ? []
    : await Promise.all([reader.diagnose(url), reader.readBreaks(url)]);
  return { ...verdict, state: "red", missing,
    ours: expected.filter((test) => failed.some(({ id }) => isTest(id, test))),
    failing: failed.length,
    tests: failed.slice(0, MAX_TESTS).map(({ id, detail }) => ({ test: id, message: plain(detail, 300),
      before: before.some((outcome) => outcome.failed.has(id)) })),
    summary: cause ? plain([cause.kind, cause.stage, ...breaks.length > 0 ? breaks : cause.evidence]
      .filter(Boolean).join("\n"), 5000) : "" };
}

/** What a branch's verdict means, in a sentence. */
export function describeBranch({ name, verdict, other, unrun }) {
  const { state, build, missing = [], ours = [], tests = [], failing, summary, cause } =
    verdict ?? { state: "pending" };
  if (state === "reverted") return `${name}: the fix was taken out again.`;
  if (state === "none") return `${name}: no build had the fix within 48 hours of the merge.`;
  if (state === "pending" && unrun) {
    return `${name}: build ${unrun.verdict.build} passes, but it did not run ${unrun.verdict.missing.join(", ")}. `
      + "The factory waits for a build that does, for 48 hours at most.";
  }
  if (state === "pending") {
    if (!other) return `${name}: waiting for a complete build that has the fix.`;
    const whose = other.ours ? "because of the fix, and it is corrected since" : "but not because of the fix";
    return `${name}: build ${other.build} is red, ${whose}. ${other.why} The factory waits for the next build.`;
  }
  if (state === "others") {
    return `${name}: the tests of the fix pass in build ${build}. It is red, but not because of the fix. ${cause.why}`;
  }
  if (state === "green") {
    return missing.length === 0 ? `${name}: build ${build} passes, and the tests of the fix ran.`
      : `${name}: build ${build} passes, but it did not run ${missing.join(", ")}.`;
  }
  if (cause) {
    return `${name}: build ${build} is red, ${cause.by === "fix" ? "because of the fix"
      : "and it is not clear whether the fix is the cause"}. ${cause.why}`;
  }
  if (ours.length > 0) return `${name}: build ${build} is red, and a test of the fix fails: ${ours.join(", ")}.`;
  if (failing === 0) return `${name}: build ${build} is red, without a failing test. ${oneLine(summary)}`.trim();
  const known = !summary && tests.length === failing && tests.every(({ before }) => before);
  return `${name}: build ${build} is red. ${known ? "Its failing tests already failed before the merge"
    : "The tests of the fix do not fail"}: ${tests.map(({ test }) => test).join(", ")}.`;
}

/**
 * What a person, the reviewer or a check had to correct in the run: where a lesson can come from. Anyone can comment on
 * a pull request, so `respond.corrected` holds no comment of those who cannot commit.
 */
export function lessonsOf({ plan, review, reviewer, respond, after }) {
  const said = (source, texts) => texts.filter((text) => text?.trim()).map((text) => ({ source, text: text.trim() }));
  return [
    ...said("The operator sent the plan back", plan?.asked ?? []),
    ...(review?.asked ?? []).flatMap(({ comments, edits, more }) => said("The operator sent the fix back",
      [comments, more, edits && `Changed in the code:\n${edits}`])),
    ...said("The reviewer sent the fix back", (reviewer?.findings ?? [])
      .filter(({ severity }) => severity === "important").map(({ title, detail }) => `${title}. ${detail}`)),
    ...(respond?.corrected ?? []).map(({ kind, title, body, url }) => ({ url,
      source: kind === "check" ? "A check of the pull request was red" : "A committer asked for a correction",
      text: body ?? title })),
    ...after?.others ? said("Someone else changed the branch of the pull request", [after.others]) : [],
    ...(after?.failures ?? []).map(({ url, text }) => ({ source: "CI was red after the merge", text, url })),
  ];
}

/** What the session of the Close stage is asked. */
export async function closePrompt(facts) {
  return `${await stageRules("close")}\n${asData(facts)}`;
}

export const lessonsPage = (key, lessons) => `# ${key}: what had to be corrected\n\n${lessons.length === 0
  ? "Nothing.\n" : lessons.map(({ source, text, url }) => `## ${source}\n\n${url ? `${url}\n\n` : ""}${
    plain(text, 5000)}\n`).join("\n")}`;
