// The Publish stage: the commit and the pull request, made from the run record, and sent only as the operator
// approved them. No session runs here: what goes out is what the earlier stages said and the checks measured.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { oneLine, plain } from "./terminal.mjs";
import { named } from "./maven.mjs";

const CREDIT = "🤖 Generated with [Claude Code](https://claude.com/claude-code), "
  + "in a run of the XWiki software factory.";

/** GitHub notifies the owner of any `@name`, and links any `#123` to an unrelated pull request, unless in backticks. */
export const quiet = (text) => text.split(/(`[^`\n]*`)/).map((part, i) => i % 2 === 1 ? part
  : part.replace(/(?<![\w/`])(@[A-Za-z][\w-]*|#\d+\b)/g, "`$1`")).join("");

const line = (text) => quiet(oneLine(text, 1000));
const bullets = (texts) => texts.map((text) => `* ${line(text)}`).join("\n");

/** The name of the model that wrote the fix, such as "Claude Opus 5.6", from the log of its session. */
export function modelName(log) {
  const id = /"model":"claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=[-"[])/.exec(log);
  if (!id) return "Claude";
  const [, name, major, minor] = id;
  return `Claude ${name[0].toUpperCase()}${name.slice(1)} ${[major, minor].filter(Boolean).join(".")}`;
}

export const commitMessage = ({ key, title, change, model }) =>
  `${key}: ${oneLine(title)}\n\n* ${line(change)}\n\nCo-Authored-By: ${model} <noreply@anthropic.com>\n`;

/** The text of the pull request, with the headings of the template that xwiki-contrib's repositories share. */
export function pullRequestText({ key, fix, checks, proof, modules }) {
  const tests = [...fix.changedTests].map(({ path, why }) => `\`${path.split("/").at(-1)}\` changed: ${why}`);
  const clarifications = [...tests, ...fix.watchOut];
  const builds = [`mvn clean install -Plegacy,quality${modules[0] === "." ? "" : ` -pl ${modules.join(",")} -am`}`,
    ...fix.functionalTests.map(({ module, select }) =>
      `mvn clean install -Plegacy,docker,integration-tests -pl ${module} -am '-Dit.test=${select}'`)];
  return `# Jira URL

https://jira.xwiki.org/browse/${key}

# Changes

## Description

${bullets([fix.change, fix.effect])}

## Clarifications

${clarifications.length > 0 ? bullets(clarifications) : "None."}

# Screenshots & Video

None.

# Executed Tests

${bullets([`These tests fail without the change, on the assertion that shows the bug: ${
    proof.map((test) => `\`${named(test)}\``).join(", ")}`, ...checks])}

\`\`\`
${builds.join("\n")}
\`\`\`

# Expected merging strategy

* Prefers squash: Yes
* Backport on branches: None

${CREDIT}
`;
}

/**
 * Makes the commit of the fix, on top of the commit checked out in `checkout`, without touching its files. The author
 * is the operator, as git knows them. Resolves to its id.
 */
export async function makeCommit({ checkout, fix, message }, runner = run) {
  const temporary = await mkdtemp(join(tmpdir(), "factory-commit-"));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, "index") };
    const text = async (args, options = {}) => (await git(checkout, args, options, runner)).toString().trim();
    await git(checkout, ["read-tree", "HEAD"], { env }, runner);
    await git(checkout, ["apply", "--cached", "--whitespace=nowarn", "-"], { env, input: fix }, runner);
    const tree = await text(["write-tree"], { env });
    const signed = await text(["config", "--type=bool", "--default=false", "commit.gpgsign"]);
    return await text(["commit-tree", ...signed === "true" ? ["-S"] : [], "-p", "HEAD", "-F", "-", tree],
      { input: message });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * Whether the fix still merges into the main branch as it is now. Resolves to the problem, if any, and to the main
 * branch's name.
 */
export async function checkBase({ checkout, commit }, runner = run) {
  await git(checkout, ["fetch", "--quiet", "origin"], { timeout: 600_000 }, runner);
  const head = (await git(checkout, ["ls-remote", "--symref", "origin", "HEAD"], {}, runner)).toString();
  const base = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head)?.[1];
  if (!base) throw new Error("The main branch of the repository could not be read");
  const { code } = await runner("git", ["merge-tree", "--write-tree", `origin/${base}`, commit],
    { cwd: checkout });
  if (code > 1) throw new Error("git could not try the merge");
  const problem = `The fix no longer merges into ${base}, which changed since the run started.`;
  return { base, problem: code === 1 ? problem : "" };
}

/**
 * Pushes the commit to the new branch `branch`, and opens the pull request. Each half is skipped when it was already
 * done, so that a run stopped in between can go on. Resolves to the pull request's URL.
 */
export async function sendPullRequest({ checkout, repository, commit, branch, base, title, bodyFile }, runner = run) {
  const remote = (await git(checkout, ["ls-remote", "origin", `refs/heads/${branch}`], {}, runner)).toString();
  const there = remote.split(/\s/)[0];
  if (there && there !== commit) throw new Error(`The branch ${branch} already exists in ${repository}`);
  if (!there) {
    // The empty lease refuses the push if someone created the branch meanwhile.
    await git(checkout, ["push", "--quiet", `--force-with-lease=refs/heads/${branch}:`, "origin",
      `${commit}:refs/heads/${branch}`], { timeout: 300_000 }, runner);
  }
  const gh = async (...args) => {
    const { code, stdout, stderr } = await runner("gh", ["pr", ...args, "--repo", repository], {});
    if (code !== 0) throw new Error(`gh pr ${args[0]} failed: ${stderr.trim()}`);
    return stdout.toString().trim();
  };
  const [open] = JSON.parse(await gh("list", "--head", branch, "--state", "open", "--json", "url"));
  if (open) return open.url;
  const created = await gh("create", "--head", branch, "--base", base, "--title", title, "--body-file", bodyFile);
  return created.split("\n").at(-1);
}

const showText = (term, text) => {
  for (const one of text.trimEnd().split("\n")) term.say(`  │ ${plain(one)}`);
};

/**
 * Shows the operator what would go out, and sends it only when they say so. What is sent is what was shown: a text
 * edited since is shown again first. Resolves to "sent", "later", or "back" to the review.
 */
export async function askPublish({ term, record, repository }, outside) {
  const { data } = record;
  const { key } = data;
  const checkout = record.path("checkout");
  const fix = await readFile(record.path("fix.patch"));
  let shown;
  for (;;) {
    const texts = await readTexts(record);
    const what = `It creates the branch ${key} in ${repository}, and opens the pull request, under your name.`;
    if (term.page) shown = texts;
    if (texts.commit !== shown?.commit || texts.body !== shown?.body) {
      term.say(shown ? "\nThe texts changed. They are now:" : "");
      if (!shown) term.title(`${key}  Ready to publish`);
      term.say("\n  Commit message");
      showText(term, texts.commit);
      term.say("\n  Pull request");
      showText(term, texts.body);
      shown = texts;
    }
    if (!term.page) {
      term.say(`\n  ${what}`);
      term.say(`  To change a text, edit it, then answer c:\n  ${record.path("commit-message.txt")}`);
      term.say(`  ${record.path("pull-request.md")}\n`);
    }
    // In the page, the texts can be edited where they are shown: what it sends back is what the operator saw.
    const apply = async (values) => {
      const edited = {};
      for (const [name, file] of Object.entries(FILES)) {
        const text = typeof values[name] === "string" ? values[name].replace(/\r\n?/g, "\n") : shown[name];
        if (text !== shown[name]) await writeFile(record.path(file), text);
        edited[name] = text;
      }
      shown = edited;
    };
    const choice = await term.ask(`${key}: publish the fix?`, { p: "publish",
      ...term.page ? {} : { c: "check the texts again" }, b: "back to the review", q: "decide later" },
      { view: "publish", texts: { ...texts, what }, apply });
    if (choice === "b") return "back";
    if (choice === undefined || choice === "q") return "later";
    if (choice === "c") continue;
    const now = await readTexts(record);
    if (now.commit !== shown.commit || now.body !== shown.body) {
      if (term.page) term.say("The texts were changed outside this page. They are now as below.");
      continue;
    }
    if (!shown.commit.startsWith(`${key}: `)) {
      term.say(`\nThe commit message must start with "${key}: ".`);
      continue;
    }
    term.step("Publish: sending the commit and the pull request…");
    // Kept before it is sent, so that a run stopped in between finds the same commit.
    if (data.publish.message !== shown.commit) {
      data.publish.commit = await outside.makeCommit({ checkout, fix, message: shown.commit });
      data.publish.message = shown.commit;
      await record.save();
    }
    const { base, problem } = await outside.checkBase({ checkout, commit: data.publish.commit });
    if (problem) {
      term.say(`\n${problem} Start the run again with --restart.`);
      return "later";
    }
    data.publish.url = await outside.sendPullRequest({
      checkout, repository, commit: data.publish.commit, branch: key, base,
      title: shown.commit.split("\n")[0], bodyFile: record.path("pull-request.md"),
    });
    await record.save();
    return "sent";
  }
}

const FILES = { commit: "commit-message.txt", body: "pull-request.md" };

/** Writes the texts of the run, unless they are there for this fix already: the operator may have edited them. */
export async function writeTexts(record, texts, fixId) {
  const { data } = record;
  if (data.publish?.fix === fixId) return;
  for (const [name, file] of Object.entries(FILES)) await writeFile(record.path(file), texts[name]);
  data.publish = { fix: fixId };
  await record.save();
}

export const readTexts = async (record) => ({
  commit: await readFile(record.path(FILES.commit), "utf8"),
  body: await readFile(record.path(FILES.body), "utf8"),
});
