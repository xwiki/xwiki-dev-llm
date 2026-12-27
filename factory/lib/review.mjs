// The operator's review of a fix: a copy of the whole code with the fix applied, shown in the browser or in the
// operator's own editor, and what they wrote there.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isReleased } from "./paths.mjs";
import { countTime, factoryRoot } from "./record.mjs";
import { itemsPrompt } from "./respond.mjs";
import { describeFinding, findingsText, openFindings } from "./reviewer.mjs";
import { applyPatch, git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { plain } from "./terminal.mjs";

/** The most that counts as reading when the viewer is left open. */
const MAX_VIEW_MS = 15 * 60_000;
const VIEWER = fileURLToPath(new URL("../review/", import.meta.url));

/** What editors and builds write in a project, which is not part of a review. */
const NOT_REVIEWED = [".idea", ".vscode", ".settings", "target", "node_modules"].map((name) => `**/${name}/**`)
  .concat("**/*.iml", "**/.classpath", "**/.project", "**/.DS_Store");

/**
 * The difference between the fix and the files of the copy, once the operator worked on it. Resolves to `{ patch,
 * edits }`: from the base commit to the copy, and from the fix to the copy, which is empty when nothing changed.
 */
export async function readEdits(folder, fix, runner = run) {
  const temporary = await mkdtemp(join(tmpdir(), "factory-review-"));
  try {
    // An index of its own: whatever the operator's editor did to the copy's index does not count.
    const env = { GIT_INDEX_FILE: join(temporary, "index") };
    const tree = async () => (await git(folder, ["write-tree"], { env }, runner)).toString().trim();
    const diff = (from, to) => git(folder, ["diff-tree", "-r", "--patch", "--binary", "--no-renames", "--no-ext-diff",
      "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", from, to], {}, runner);
    await git(folder, ["read-tree", "HEAD"], { env }, runner);
    if (fix.length > 0) {
      await git(folder, ["apply", "--cached", "--whitespace=nowarn", "-"], { env, input: fix }, runner);
    }
    const fixed = await tree();
    await git(folder, ["add", "--all", "--", ".", ...NOT_REVIEWED.map((path) => `:(exclude,glob)${path}`)],
      { env }, runner);
    const now = await tree();
    return { patch: await diff("HEAD", now), edits: await diff(fixed, now) };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * Makes `folder` a copy of the code of `checkout` with `fix` applied. One that is already there is used again, so
 * that an editor can stay open on it. When the operator changed it since `sent`, the patch the last review gave, that
 * work is kept in the file `unsent` first. Resolves to whether it was.
 */
export async function openCopy({ checkout, folder, fix, sent, unsent }, runner = run) {
  let kept = false;
  if (existsSync(folder)) {
    const { patch } = await readEdits(folder, Buffer.alloc(0), runner);
    kept = patch.length > 0 && !(sent && patch.equals(sent));
    if (kept) await writeFile(unsent, patch);
    // The checkout moves when the fix is merged with a newer main branch.
    const head = (await git(checkout, ["rev-parse", "HEAD"], {}, runner)).toString().trim();
    await git(folder, ["reset", "--quiet", "--hard", head], {}, runner);
    await git(folder, ["clean", "-fdq", ...NOT_REVIEWED.flatMap((path) => ["-e", path])], {}, runner);
  } else {
    // The folder of a run set aside is no longer where git put it.
    await git(checkout, ["worktree", "prune"], {}, runner);
    await git(checkout, ["worktree", "add", "--quiet", "--detach", folder, "HEAD"], {}, runner);
  }
  await applyPatch(folder, fix, runner);
  return kept;
}

/**
 * The files of a change that an editor may run when it opens the project, or that a build of it reads: the operator
 * must know before opening them outside a sandbox.
 */
export const buildFiles = (changes) => changes.map(({ path }) => path)
  .filter((path) => /(^|\/)(pom\.xml|package\.json|[\w.-]+\.gradle(\.kts)?|gradlew?|mvnw|\.npmrc)$/.test(path));

/** Installs the viewer, exactly as locked: it runs on this machine. Resolves to its program. */
async function installViewer(root, say, runner) {
  const lock = await readFile(join(VIEWER, "package-lock.json"));
  const folder = join(root, "tools", `difit-${createHash("sha256").update(lock).digest("hex").slice(0, 12)}`);
  if (!existsSync(folder)) {
    say("Installing the diff viewer, once…");
    const partial = `${folder}.new`;
    await rm(partial, { recursive: true, force: true });
    await mkdir(partial, { recursive: true });
    for (const file of ["package.json", "package-lock.json"]) await cp(join(VIEWER, file), join(partial, file));
    const { code, stderr } = await runner("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"],
      { cwd: partial, timeout: 600_000 });
    if (code !== 0) throw new Error(`The diff viewer could not be installed: ${stderr.trim()}`);
    await rename(partial, folder);
  }
  return join(folder, "node_modules", "difit", "dist", "cli", "index.js");
}

/** A finding as a comment of the viewer: what it takes, and what it prints when nobody answered it. */
function note(finding) {
  // What the viewer would read as the end of the comment, or as a suggested change.
  const detail = plain(finding.detail).replace(/^=+$/gm, "").replaceAll("```", "'''").trim();
  const body = [`Reviewer, ${describeFinding(finding)}`, detail,
    "(Not done. Reply here to ask for it, or ignore it.)"].join("\n\n");
  return {
    argument: JSON.stringify({ type: "thread", filePath: finding.path, position: { side: "new", line: finding.line },
      body }),
    printed: `${finding.path}:L${finding.line}\n${body}`,
  };
}

/**
 * The operator's comments in what the viewer prints when it ends; empty when there is none. A finding of the reviewer
 * is left out, unless they answered it.
 */
export function readComments(output, notes = []) {
  const [, comments = ""] = /Comments from review session:\n=+\n([\s\S]*)\n=+\nTotal comments: \d+/.exec(output) ?? [];
  return comments.split("\n=====\n").map((comment) => comment.trim())
    .filter((comment) => !notes.some(({ printed }) => printed.trim() === comment)).join("\n=====\n");
}

/**
 * Shows the fix in the browser until the operator closes the page, or presses Ctrl+C, and resolves to their
 * comments as text. `fresh` forgets those of an earlier review, which the browser keeps. The reviewer's `findings` are
 * shown on their lines.
 */
export async function showDiff(folder, { fresh, findings = [], say, root = factoryRoot(), options = [], program }) {
  const viewer = program ?? await installViewer(root, say, run);
  // The viewer does not start with a line that cannot exist. Such a finding is shown in the terminal only.
  const notes = findings.filter(({ path, line }) => path && line >= 1).map(note);
  // Ctrl+C reaches the viewer too, which then prints the comments: the run must outlive it to read them.
  const ignore = () => {};
  process.on("SIGINT", ignore);
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [viewer, ".", ...fresh ? ["--clean"] : [],
        ...notes.flatMap(({ argument }) => ["--comment", argument]), ...options],
        { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let errors = "";
      let told = false;
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        output += chunk;
        const [, url] = /started on (http:\S+)/.exec(output) ?? [];
        if (url && !told) {
          told = true;
          say(`The fix is open in your browser: ${url}\n`
            + "Comment on its lines, then close the page. Ctrl+C in the terminal does the same.");
        }
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        errors = (errors + chunk).slice(-2000);
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve(readComments(output, notes));
        else reject(new Error(`The diff viewer failed (${code}): ${errors.trim()}`));
      });
    });
  } finally {
    process.off("SIGINT", ignore);
  }
}

/** Opens the copy with the operator's editor, a command such as `idea` or `code -n`, and does not wait for it. */
export function openEditor(command, folder) {
  const [program, ...args] = command.trim().split(/\s+/);
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...args, folder], { detached: true, stdio: "ignore" });
    child.on("error", (error) => reject(new Error(`"${command}" could not be started: ${error.message}`)));
    child.on("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** Whether the fix changed a test that proves the bug, which must then be proven again. */
export const proofChanged = (changes, proof) => proof.some(({ path, id }) =>
  !isReleased(path) && changes.find((change) => change.path === path)?.id !== id);

/** What changed between two patches of the commit `base`, as text. */
export async function comparePatches(checkout, base, before, after, runner = run) {
  const temporary = await mkdtemp(join(tmpdir(), "factory-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, "index") };
    const trees = [];
    for (const patch of [before, after]) {
      await git(checkout, ["read-tree", base], { env }, runner);
      await git(checkout, ["apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patch }, runner);
      trees.push((await git(checkout, ["write-tree"], { env }, runner)).toString().trim());
    }
    const options = ["-r", "--patch", "--no-ext-diff", "--no-textconv", "--no-color"];
    return (await git(checkout, ["diff-tree", ...options, ...trees], {}, runner)).toString();
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** The part of `patch` that concerns `paths`. */
export async function limitPatch(checkout, base, patch, paths, runner = run) {
  const temporary = await mkdtemp(join(tmpdir(), "factory-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, "index") };
    await git(checkout, ["read-tree", base], { env }, runner);
    await git(checkout, ["apply", "--cached", "--whitespace=nowarn", "-"], { env, input: patch }, runner);
    return await git(checkout, ["diff-index", "--cached", "--patch", "--binary", "--no-renames", "--no-ext-diff",
      "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", base, "--",
      ...paths.map((path) => `:(literal)${path}`)], { env }, runner);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** The button that creates the issue that the discussion prepared. `stages/discuss.md` tells Claude to name it. */
export const CREATE_ISSUE = "create the new issue, after you check its text";

export const hash = (content) => createHash("sha256").update(content).digest("hex");

/**
 * Sends a fix back to the Fix stage, which then has no result any more: nobody approved the next one. `patch` is what
 * it starts from, and `sent` what is asked. With `asNew`, the reviewer and the screenshots can send the next fix back
 * as often as the first one: when the factory did not ask for it by itself.
 */
export async function sendBack(record, patch, sent, { asNew = false } = {}) {
  const { stages, review, reviewer } = record.data;
  delete review.approved;
  if (asNew) {
    if (reviewer) reviewer.rounds = 0;
    delete record.data.pictured;
  }
  review.sentPatch = `review-${review.round}.patch`;
  await writeFile(record.path(review.sentPatch), patch);
  review.sent = sent;
  review.round += 1;
  review.previous = stages.fix.result.answer;
  delete stages.fix.result;
  delete stages.review?.result;
  await record.save();
}

/** What the operator asked in the earlier reviews of the run: the next stages must not undo it. */
export const askedBefore = (review) => (review?.asked ?? []).map(({ comments, more, edits }) =>
  [comments, more, edits].filter(Boolean).join("\n\n"));

/**
 * Asks the operator about the fix until they decide. Resolves to "approved", "later", or "sent": the Fix
 * stage then has no result any more, and `record.data.review.sent` says what the operator wants. With the `texts` of
 * the pull request, they can also let the factory do all that follows, up to the merge. `discuss` has what they say
 * answered, and keeps in `record.data.talk` what they agree on. `create` creates an issue that came out of it.
 */
export async function reviewFix({ term, record, texts, discuss, create }, outside) {
  const { data } = record;
  const review = data.review ??= { round: 1, comments: "" };
  const fix = await readFile(record.path("fix.patch"));
  const folder = record.path("review");
  if (review.copy !== hash(fix) || !existsSync(folder)) {
    const unsent = record.path(`review-${review.round}-unsent.patch`);
    // The copy is only shown to the operator: it is as they left it when they last answered.
    const last = review.operatorPatch ?? review.sentPatch;
    const sent = last && await readFile(record.path(last));
    if (await outside.openCopy({ checkout: record.path("checkout"), folder, fix, sent, unsent })) {
      term.say(`\nYou had changed the code since your last answer. That is kept in\n  ${unsent}`);
    }
    review.copy = hash(fix);
    review.shown = false;
    await record.save();
  }
  const builds = buildFiles(await outside.readChanges(folder, "HEAD", fix));
  term.say(`\n  The full code, with the fix: ${folder}\n`);

  const view = async () => {
    const since = outside.now();
    try {
      review.comments = await outside.showDiff(folder, {
        fresh: !review.shown, say: term.step, findings: openFindings(data.reviewer?.findings) });
      review.shown = true;
      countTime(data, outside.now() - since, MAX_VIEW_MS);
      await record.save();
      if (review.comments && term.page) return;
      term.say(review.comments ? "\nYour comments:" : "\nNo comment.");
      showLines(term, review.comments);
    } catch (error) {
      term.say(error.message);
    }
  };
  const edit = async () => {
    if (builds.length > 0) {
      term.say("\nThe fix changes files that your editor may run when it opens the project:");
      for (const path of builds) term.item(path);
      if (await term.ask("Open it outside a sandbox?", { o: "open", b: "back" }) !== "o") return;
    }
    const command = outside.editor();
    if (!command) {
      term.say("Set XWIKI_FACTORY_EDITOR to your editor's command, such as idea or code,\n"
        + "or open that folder yourself.");
      return;
    }
    try {
      await outside.openEditor(command, folder);
      term.say("To comment, write REVIEW: and your remark in a comment of the code. You can also correct the code.");
    } catch (error) {
      term.say(error.message);
    }
  };
  /** What the operator wrote, shown to them; `any` is false when they wrote nothing. */
  const wishes = async () => {
    const { patch, edits } = await outside.readEdits(folder, fix);
    // Refuses here what could not be sent, such as a symbolic link.
    if (edits.length > 0) await outside.readChanges(folder, "HEAD", patch);
    if (review.comments) {
      term.say("\nYour comments in the browser:");
      showLines(term, review.comments);
    }
    if (edits.length > 0) {
      term.say("\nWhat you wrote in the code:");
      showLines(term, edits.toString().split("\n").filter((line) => /^[+-]/.test(line)).slice(0, 40).join("\n"));
    }
    const agreed = data.talk?.toApply ?? [];
    if (agreed.length > 0) {
      term.say("\nWhat you agreed on in the discussion:");
      for (const one of agreed) term.item(one);
    }
    return { patch, edits, agreed, any: Boolean(review.comments) || edits.length > 0 || agreed.length > 0 };
  };
  const send = async ({ patch, edits, agreed, any }, { asking = true } = {}) => {
    const added = asking ? await term.line(any ? "\nAnything to add? (Enter for nothing) " : "\nWhat should change? ",
      { cancel: true }) : "";
    if (added === undefined || (!any && !added)) return false;
    const more = [...agreed.map((one) => `- ${one}`), added].filter(Boolean).join("\n");
    const sent = { comments: review.comments, edits: edits.toString(), more };
    if (data.talk) data.talk.toApply = [];
    review.asked = [...review.asked ?? [], sent];
    review.operatorPatch = `review-${review.round}.patch`;
    review.comments = "";
    await sendBack(record, patch, { ...sent, open: openFindings(data.reviewer?.findings) }, { asNew: true });
    return true;
  };

  if (texts && !term.page) {
    term.say("\n  What goes out with it\n");
    for (const text of Object.values(texts)) term.block(text);
  }
  for (;;) {
    let message;
    const choice = await term.ask(`${data.key}: review the fix`,
      { ...texts ? { m: "merge it once its checks pass" } : {}, v: "see the full code and comment",
        e: "open it in your editor", a: texts ? "approve, and ask me before each next step" : "approve", s: "send back",
        d: "discuss", ...data.talk?.toApply.length > 0 ? { y: "apply what we agreed" } : {},
        ...data.talk?.issues?.length > 0 ? { i: CREATE_ISSUE } : {},
        q: "decide later" },
      { view: "decision", main: texts ? "m" : "a", texts, write: { choice: "d", take: (text) => {
        message = text;
      } } });
    if (choice === "v") await view();
    else if (choice === "e") await edit();
    else if (choice === "d") {
      message ??= await term.line("\nWhat do you want to ask or suggest? ", { cancel: true });
      const { edits } = await outside.readEdits(folder, fix);
      if (message) await discuss({ message, comments: review.comments, edits: edits.toString() });
    } else if (choice === "i") {
      if (await create() === "later") return "later";
    } else if (choice === "y") {
      if (await send(await wishes(), { asking: false })) return "sent";
    } else if (choice === "s") {
      if (await send(await wishes())) return "sent";
    } else if (choice === "a" || choice === "m") {
      const wanted = await wishes();
      const answer = wanted.any ? await term.ask("Your comments and changes are not in the fix. What now?",
        { s: "send them back", a: "approve the fix without them", b: "back" }) : "a";
      if (answer === "s" && await send(wanted)) return "sent";
      if (answer === "a") {
        review.approved = { at: new Date(outside.now()).toISOString(), fix: hash(fix),
          ...choice === "m" ? { merge: true } : {} };
        await record.save();
        return "approved";
      }
      if (answer === undefined) return "later";
    } else return "later";
  }
}

function showLines(term, text) {
  for (const line of text.split("\n")) if (line && !/^=+$/.test(line)) term.block(line);
}

/**
 * What the Fix session is told about a review. The operator's words are instructions; `findings` come from the
 * reviewer, `seen` from the sessions that used the fix in XWiki, and `open` are the findings that the operator has
 * read. `before` is what the operator asked in earlier reviews, and `items` what came up on the pull request.
 */
export function reviewPrompt({ comments, edits, more, findings = [], seen = [], open = [], before = [],
  items = [] }) {
  const parts = [];
  if (before.length > 0) {
    parts.push(`The operator asked this earlier, and it is done. Do not undo it:\n\n${before.join("\n\n")}`);
  }
  if (findings.length > 0) parts.push(`The reviewer's findings. Take care of each:\n\n${findingsText(findings)}`);
  if (seen.length > 0) {
    parts.push("What looks wrong with the fix in a running XWiki, according to the sessions that took the screenshots "
      + "and tried it. The pictures are in `~/shots`, unless there was nothing to show. Take care of each, and answer "
      + `each in \`replies\`:\n\n${seen.map((one) => `- ${plain(one, 3000).replace(/\n/g, "\n  ")}`).join("\n")}`);
  }
  if (items.length > 0) parts.push(itemsPrompt(items));
  if (comments || more || edits) parts.push("The rest is from the operator.");
  if (comments) parts.push(`Comments on lines of the fix, separated by =====:\n\n${comments}`);
  if (more) parts.push(`In general:\n\n${more}`);
  if (edits) {
    parts.push("What the operator changed in the code. It is already in your files. Each REVIEW: is a comment to act "
      + `on and remove; the rest is a correction to keep:\n\n${edits}`);
  }
  if (open.length > 0) {
    parts.push("The reviewer's open findings, which the operator has read. Only act on those the operator mentions:\n\n"
      + findingsText(open));
  }
  return parts.join("\n\n");
}
