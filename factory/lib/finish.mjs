// Claude finishes the code of a pull request that is open. Its change comes on the tip of the branch that the pull
// request goes into, passes the checks of a fix, and goes out as one commit when the operator sends it.
import { readFile, writeFile } from "node:fs/promises";
import { stillMarked } from "./conflict.mjs";
import { hasPom, isLarge, modulesOf } from "./modules.mjs";
import { diffTrees, withIndex } from "./patches.mjs";
import { proveNewTests, poms, verifyChange } from "./proof.mjs";
import { wouldNotify } from "./publish.mjs";
import { inTurn } from "./queue.mjs";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { list, object, upTo } from "./schema.mjs";
import { DISK_GB } from "./setup.mjs";
import { addedTests, newBrowserTests, problemWithUnnamed, runsByItself, toLookAt, weakened } from "./verify.mjs";

export const CODE = object({ commit: upTo(4_000),
  functionalTests: list(object({ module: upTo(300), select: upTo(300) }), 20),
  guards: list(object({ test: upTo(300), why: upTo(600) }), 40) });

/** The files of its change, in the folder of the work: all that the pull request then has, and what Claude adds. */
const WHOLE = "pull.patch";
export const OWN = "own.patch";

/** The pull request whose code can change here: not a private one, nor one whose branch the operator cannot change. */
export const toFinish = (entries) => entries.find(({ kind, canPush, state, private: secret }) =>
  kind === "pull request" && canPush && state === "open" && !secret);

/** The change that is still to be sent, unless the pull request got other commits since. */
export const keptCode = ({ code }, pull) => code && !code.sent && code.on === pull?.id && code.head === pull.head
  ? code : undefined;

/** Puts in `checkout` the tip of the branch `base`, or the commit `onto`, and resolves to its id. */
export async function openBase({ checkout, base, onto }, runner = run) {
  await git(checkout, ["checkout", "--quiet", "--detach", onto ?? `refs/remotes/origin/${base}`], {}, runner);
  return (await git(checkout, ["rev-parse", "HEAD"], {}, runner)).toString().trim();
}

/**
 * What `patch`, all the changes of a pull request on the commit `onto`, has that its last commit `head` had not once
 * merged there: `{ own, from, gone }`, the patch, the tree it applies to, and the files that it no longer changes.
 */
export async function ownChange({ checkout, onto, head, patch }, runner = run) {
  const text = async (args) => (await git(checkout, args, {}, runner)).toString();
  // Any pull request of the repository can be read there, that of a fork too.
  await git(checkout, ["fetch", "--quiet", "--no-tags", "origin", head], { timeout: 600_000 }, runner);
  const { code, stdout, stderr } = await runner("git", ["merge-tree", "--write-tree", "--name-only", onto, head],
    { cwd: checkout });
  if (code > 1) throw new Error(`git could not merge the pull request: ${stderr.toString().trim()}`);
  const [from] = stdout.toString().split("\n");
  const to = await withIndex(checkout, async (index) => {
    await index.put(onto, patch);
    return index.tree();
  }, runner);
  const files = async (tree) => (await text(["diff-tree", "-r", "-z", "--no-renames", "--name-only", onto, tree]))
    .split("\0").filter(Boolean);
  const kept = await files(to);
  return { own: await diffTrees(checkout, from, to, runner), from,
    gone: (await files(from)).filter((path) => !kept.includes(path)) };
}

/** What a session left in the files before it passed the checks. */
const DRAFT = "draft.patch";

/** Puts the change that is still to be sent, or the `draft` of one, in the sandbox `name`. */
export const sendKept = async (name, { path, draft }, outside) =>
  outside.sendPatch(name, await readFile(path(draft ? DRAFT : WHOLE)));

/**
 * Keeps the files of the sandbox `name` as a draft. Resolves to whether there is anything in it that the change `kept`
 * does not have.
 */
export async function keepDraft(name, { path, checkout, onto, kept }, outside) {
  const { patch, changes } = await outside.takePatch(name, onto, checkout);
  if (kept && String(patch) === await readFile(path(WHOLE), "utf8")) return false;
  await writeFile(path(DRAFT), patch);
  return changes.length > 0;
}

/**
 * Takes the change that Claude made in the sandbox `name` to the pull request `pull`, and checks it as a fix is: the
 * new tests fail without it, and all passes with it. `code` is what Claude says of it, and `kept` its last change.
 * Resolves to its `problem`, or to the `code` to keep.
 */
export async function checkCode({ root, config, path, key, name, url, checkout, onto, pull, repository, code, kept,
  say, round }, outside) {
  const { patch, changes } = await outside.takePatch(name, onto, checkout);
  if (changes.length === 0) return { problem: "`code.commit` is there, and the files are those of the main branch." };
  const marked = stillMarked(changes);
  if (marked) return { problem: `A conflict is still marked in ${marked}. Solve it, then remove its markers.` };
  const notified = wouldNotify(code.commit.split("\n").slice(1).join("\n"));
  if (notified) return { problem: notified };
  const { own, from, gone } = await outside.ownChange({ checkout, onto, head: pull.head, patch });
  if (own.length === 0) {
    return { problem: "The files are those of the pull request as it is: leave `code.commit` empty, or change them." };
  }
  const ours = await outside.readChanges(checkout, from, own);
  const { functionalTests, guards } = code;
  const problem = runsByItself(ours) ?? problemWithUnnamed(ours, functionalTests)
    ?? await outside.problemWithNames({ checkout, base: onto, functionalTests, changes });
  if (problem) return { problem };
  const found = { ...code, on: pull.id, onto, head: pull.head };
  const before = kept && await readFile(path(WHOLE)).catch(() => undefined);
  const tests = JSON.stringify([functionalTests, guards]);
  // Only its message changed.
  if (before?.equals(patch) && tests === JSON.stringify([kept.functionalTests, kept.guards])) {
    return { code: { ...found, unbuilt: kept.unbuilt, checks: kept.checks } };
  }
  const record = { data: { key, repository, stages: {} }, path };
  const term = { step: say };
  const context = { term, record, config, folder: checkout, url, patch, changes };
  say("The change is ready: its checks wait for their turn…");
  const unbuilt = !await hasPom(checkout);
  const checked = unbuilt ? { checks: ["To look at: this repository has no pom.xml, and the factory only builds with "
    + "Maven. It ran nothing: Claude says above what it ran."] } : await inTurn(root, "respond", async () => {
    const free = await outside.freeGigabytes();
    if (free < DISK_GB) throw new Error(`${free} GB are free on the disk, and the checks need ${DISK_GB}.`);
    await outside.readyTemplate(repository, { say });
    say("Checking that the new tests fail without the change…");
    const without = await proveNewTests({ ...context, base: onto, round, proven: [], guards,
      what: "the change" }, outside);
    if (without.problem) return without;
    say("Building it, with its tests…");
    const result = await verifyChange({ ...context, logName: `follow-check-${round}.log`, proofTests: [],
      mayBeSilent: addedTests(ours, []).length === 0, functionalTests,
      modules: modulesOf(changes, poms(checkout, changes), isLarge(config, repository)) }, outside);
    return { ...result, checks: [without.check, ...result.checks ?? []].filter(Boolean) };
  });
  if (checked.stop) throw new Error(checked.stop);
  if (checked.problem) return { problem: checked.problem };
  await writeFile(path(WHOLE), patch);
  await writeFile(path(OWN), own);
  const inBrowser = newBrowserTests(ours);
  const weaker = ours.map((change) => weakened(change)).find(Boolean);
  return { code: { ...found, unbuilt, checks: [
    gone.length > 0 && `To look at: the pull request no longer changes ${gone.join(", ")}.`,
    weaker && `To look at, as it makes a check weaker: ${weaker}`,
    inBrowser.length > 0 && "To look at, as they were not run without the change: the new tests of "
      + `${inBrowser.join(", ")}.`,
    ...toLookAt(ours, ["legacy", "migration"]),
    ...guards.map(({ test, why }) => `${test} passes without the change: ${why}`),
    ...checked.checks].filter(Boolean) } };
}

/**
 * Sends the change as one commit on the branch of the pull request, only if nobody pushed there since. When the branch
 * it goes into changed too, the commit is also their merge. Resolves to its address.
 */
export async function sendCode({ code, path, pull, repository, checkout }, outside) {
  await outside.openBase({ checkout, onto: code.onto });
  const commit = await outside.makeCommit({ checkout, fix: await readFile(path(WHOLE)), parent: code.head,
    message: `${code.commit.trim()}\n\nCo-Authored-By: ${code.model} <noreply@anthropic.com>\n` });
  await outside.pushCommit({ checkout, branch: pull.branch, commit, previous: code.head,
    ...pull.from !== repository && { remote: `https://github.com/${pull.from}.git` } });
  return `${pull.url}/commits/${commit}`;
}
