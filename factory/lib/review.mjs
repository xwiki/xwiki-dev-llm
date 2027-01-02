// The operator's review of a fix: a copy of the whole code with the fix applied, shown in the browser or in the
// operator's own editor, and what they wrote there.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { diffTrees, withIndex } from "./patches.mjs";
import { isReleased } from "./paths.mjs";
import { placeName } from "./prepared.mjs";
import { countTime, factoryRoot } from "./record.mjs";
import { itemsPrompt } from "./respond.mjs";
import { describeFinding, findingsText, openFindings } from "./reviewer.mjs";
import { applyPatch, git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";
import { PREPARE_SECRET_ISSUE, isSecret, secretKey } from "./secret.mjs";
import { adviceOf, checkThem, isLookedAt, issuesFor, olderProblems, toldOf } from "./sum.mjs";
import { plain } from "./text.mjs";
import { goOnDoing, toldToDo } from "./told.mjs";
import { trackerOf } from "./trackers.mjs";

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
export const readEdits = (folder, fix, runner = run) =>
  // Whatever the operator's editor did to the copy's index does not count.
  withIndex(folder, async (index) => {
    await index.put("HEAD", fix.length > 0 ? fix : undefined);
    const fixed = await index.tree();
    await index.git(["add", "--all", "--", ".", ...NOT_REVIEWED.map((path) => `:(exclude,glob)${path}`)]);
    const now = await index.tree();
    return { patch: await diffTrees(folder, "HEAD", now, runner), edits: await diffTrees(folder, fixed, now, runner) };
  }, runner);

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
  // The viewer does not start with a line that cannot exist. The page of the run shows such a finding.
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
          try {
            say(`The fix is open in your browser: ${url}\n`
              + "Comment on its lines, then close the page. Ctrl+C in the terminal does the same.");
          } catch (error) {
            // The operator stopped the run meanwhile.
            child.kill();
            reject(error);
          }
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

/** The button that creates the issue that the discussion prepared. `stages/discuss.md` tells Claude to name it. */
export const CREATE_ISSUE = "create the new issue, after you check its text";

export const hash = (content) => createHash("sha256").update(content).digest("hex");

/**
 * Sends a fix back to the Fix stage, which then has no result any more: nobody approved the next one. `patch` is what
 * it starts from, and `sent` what is asked. With `asNew`, the reviewer and the screenshots can send the next fix back
 * as often as the first one: when the factory did not ask for it by itself.
 */
export async function sendBack(record, patch, sent, { asNew = false } = {}) {
  const { stages, review, reviewer, talk } = record.data;
  delete review.approved;
  delete review.reviewed;
  // It is about this fix, not about the next one. What the operator agreed to waits until they send it.
  if (talk) talk.proposed = [];
  if (asNew) {
    delete review.advised;
    if (reviewer) reviewer.rounds = 0;
    delete stages.uses?.rounds;
    delete stages.uses?.sent;
    // What its author answered about it still holds when only the tests change.
    if (record.data.pictured) record.data.pictured.rounds = 0;
    // The operator saw it, and asks for something else. When the factory changes the fix by itself, it stays.
    delete record.data.talk?.unanswered;
  }
  review.sentPatch = `review-${review.round}.patch`;
  await writeFile(record.path(review.sentPatch), patch);
  review.sent = sent;
  review.round += 1;
  review.previous = stages.fix.result.answer;
  delete stages.fix.result;
  delete stages.review?.result;
  delete stages.sum;
  await record.save();
}

/** What the operator asked in the earlier reviews of the run: the next stages must not undo it. */
export const askedBefore = (review) => (review?.asked ?? []).map(({ comments, more, edits }) =>
  [comments, more, edits].filter(Boolean).join("\n\n"));

/**
 * Asks the operator about the fix until they decide. Resolves to "approved", "later", "again" when what failed in a
 * running XWiki has to be done again, or "sent": the Fix stage then has no result any more, and
 * `record.data.review.sent` says what the operator wants. With the `texts` of the pull request, approving sends them,
 * and they can let the factory merge a fix that is `usual`, or that someone else approves. One that is `asItWas` is a
 * pull request in which the factory changed nothing: it has no texts to send. `discuss` has what they say
 * answered, and keeps in `record.data.talk` what they agree on. `create` creates an issue that came out of it, and
 * `prepared` sends what else it prepared: `edit()` the first message once the operator read it, `take()` the issues
 * that the fix solves too, and `all()` everything. `choose` resolves to the person whose approval the merge then waits
 * for, which `record.data.asked` keeps with whether the factory does that `merge`, or to undefined when they ask
 * nobody.
 */
export async function reviewFix({ term, record, texts, asItWas, usual, discuss, create, prepared, choose }, outside) {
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

  const view = async () => {
    const since = outside.now();
    try {
      review.comments = await outside.showDiff(folder, {
        fresh: !review.shown, say: term.step, findings: openFindings(data.reviewer?.findings) });
      review.shown = true;
      countTime(data, outside.now() - since, MAX_VIEW_MS);
      await record.save();
      if (!review.comments) term.say("\nNo comment.");
    } catch (error) {
      term.say(error.message);
    }
  };
  const edit = async () => {
    if (builds.length > 0) {
      term.say("\nThe fix changes files that your editor may run when it opens the project:");
      for (const path of builds) term.item(path);
      if (await term.ask("Open it outside a sandbox?", { o: "open", b: "back" },
        { why: "So far the fix only ran in a sandbox. In your editor, these files can run on your machine with your "
          + "rights: read their changes first." }) !== "o") return;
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
    decided("correct");
    await sendBack(record, patch, { ...sent, open: openFindings(data.reviewer?.findings) }, { asNew: true });
    return true;
  };

  const { show, try: tried } = data.stages;
  const advice = adviceOf(data);
  /** Keeps what the operator decided beside what they were advised. */
  const decided = (did) => {
    const { round } = review;
    // They can come back to it from the texts.
    if (advice) data.advice = [...(data.advice ?? []).filter((one) => one.round !== round),
      { said: advice.decision, did, round }];
  };
  for (;;) {
    let message;
    const { proposed = [], toApply = [], posts = [], also = [] } = data.talk ?? {};
    const code = proposed.length + toApply.length > 0;
    const others = also.map(({ key }) => key).join(" and ");
    // What Claude prepared comes first, with one button for all of it.
    const several = [posts.length > 0, also.length > 0, code].filter(Boolean).length > 1 || posts.length > 1;
    const first = several && "w" || posts.length > 0 && "p" || also.length > 0 && "k" || code && "y" || undefined;
    const left = data.stages.sum?.result && !isLookedAt(data) ? toldOf(data).notChecked : [];
    const older = olderProblems(data);
    // Someone else has to approve it all the same.
    const canMerge = texts && (usual || data.asked?.merge);
    const approved = data.asked ? `${data.asked.login} approves it and ` : "";
    const capital = (text) => text[0].toUpperCase() + text.slice(1);
    const goesOut = data.publish?.url || data.taken ? "send what changed to the pull request" : "open the pull request";
    const merged = `merge it once ${approved}its checks pass`;
    const answersTo = (what) => canMerge ? `${what}, then ${merged}` : what;
    const ready = [posts.length > 0 && `post ${posts.length > 1 ? `these ${posts.length} messages`
      : placeName(posts[0].on)}`,
      also.length > 0 && `solve ${others} with this fix too`, code && "change the fix"].filter(Boolean)
      .join(", then ");
    const doAll = ready && `${capital(ready)}?`;
    const agreed = asItWas ? canMerge ? merged : "keep the pull request as it is" : answersTo(goesOut);
    const secret = isSecret(data);
    const unreported = secret && !secretKey(data) && trackerOf(data.key).hasConfidential
      && !(data.talk?.issues?.length > 0);
    // What Claude is asked by a button alone.
    const asks = { ...left.length > 0 ? { n: checkThem(left) } : {},
      ...older.length > 0 && data.talk?.older !== hash(older.join("\n")) ? { o: issuesFor(older) } : {},
      ...unreported ? { x: PREPARE_SECRET_ISSUE } : {} };
    const choice = toldToDo(data.talk) ?? await term.ask(`${data.key}: review the fix`,
      { ...several ? { w: "do all of this" } : {},
        ...advice?.decision === "correct" ? { c: "have it corrected" } : {},
        ...canMerge ? { m: merged } : {},
        v: "see the full code and comment",
        e: "open it in your editor",
        ...secret ? { a: data.publish?.url ? "send what changed to its private fork" : "send it to a private fork" }
          : { a: !texts ? "approve" : canMerge ? "leave the merge to me" : `${agreed}, I merge it`,
          r: `ask someone ${data.asked ? "else " : ""}to review it too` },
        s: "send back",
        d: "discuss", ...posts.length > 0 ? { p: "read the message again, then post it" } : {},
        ...also.length > 0 ? { k: `solve ${others} with this fix too` } : {},
        ...proposed.length > 0 ? { y: several ? "only change the fix" : "do what Claude proposes" }
          : code ? { y: several ? "only change the fix" : "apply what we agreed" } : {},
        ...data.talk?.issues?.length > 0 ? { i: CREATE_ISSUE } : {},
        ...asks.n ? { n: "have Claude check this" } : {},
        ...asks.o ? { o: "have Claude prepare the issues" } : {},
        ...asks.x ? { x: "have Claude prepare its confidential issue" } : {},
        ...[show, tried].some((stage) => stage?.result?.failed) ? { t: "try it in XWiki again" } : {},
        q: "decide later" },
      { view: "decision", why: first ? undefined : secret
        ? [advice?.text, unreported && "It has no confidential issue yet: with one, the advisory can name it."]
          .filter(Boolean).join(" ") : advice?.decision === "ask"
        ? `${advice.text} If the fix is right as it is, choose one of the answers. If not, say what you want.`
        : advice?.text, main: first
        ?? { correct: "c", ask: "" }[advice?.decision] ?? (unreported ? "x" : !secret && canMerge ? "m" : "a"),
        texts: asItWas ? undefined : texts,
        proposal: { w: doAll, p: doAll, y: "Have Claude change the fix?",
          k: `Solve ${others} with this fix too?` }[first]
          ?? { correct: "Have it corrected first?", ask: "What do you decide?" }[advice?.decision]
          ?? (secret ? "Is this fix right? It then goes to a private fork." : !texts ? "Approve this fix?"
            : `${capital(agreed)}?`),
        what: { c: "Claude corrects what it says above, then you review it again.",
          w: [posts.length > 1 ? "Their texts are at the end of the Discussion."
            : `${posts.length > 0 ? "The text to post" : "The whole of it"} is at the end of the Discussion.`,
          posts.length > 0 && `${posts.length > 1 ? "They go" : "It goes"} out under your name.`,
          also.length > 0 && `${others} ${also.length > 1 ? "are" : "is"} linked to this one, and closed after `
            + "the merge.",
          code ? "Claude then changes the fix, and you review it again." : "You then decide about the fix itself."]
            .filter(Boolean).join(" "),
          p: "It is at the end of the Discussion. You can change its text before it goes out under your name.",
          k: "It is assigned to you when nobody has it, linked to this one, and closed after the merge.",
          y: "Claude makes the changes listed at the end of the Discussion, then you review the fix again.",
          x: "Claude writes who can do what, on which versions, and its score. You read it before it is created.",
          m: `${asItWas ? "The factory changed nothing in it." : "It goes out now, with the texts shown here."
          } Nothing more to do unless a check or someone objects.`,
          a: secret ? "Claude writes the security advisory, and a commit message that does not tell of it. You read "
            + "both before anything goes to GitHub."
            : texts ? `${asItWas ? "The factory changed nothing in it." : "It goes out now, with the texts shown here."
          } You merge it when you want, here or on GitHub.`
            : "Claude then writes the texts of the pull request, which you check before they go out.",
          r: "You choose who. GitHub tells them, and it is merged once they approve it and its checks pass.",
          s: "Claude corrects the fix with your comments, then you review it again.",
          d: "You ask or suggest something. The fix does not change before you agree." },
        places: { beside: ["v", "e"], unchecked: ["n"], older: ["o"] },
        write: { choice: "d", take: (text) => {
          message = text;
        } } });
    if (choice === "v") await view();
    else if (choice === "e") await edit();
    else if (choice === "d" || asks[choice]) {
      if (asks[choice]) message = asks[choice];
      message ??= await term.line("\nWhat do you want to ask or suggest? ", { cancel: true });
      const { edits } = await outside.readEdits(folder, fix);
      const answered = message && await discuss({ message, comments: review.comments, edits: edits.toString(),
        by: asks[choice] ? "factory" : "operator", check: choice === "n" });
      // The button stays for what Claude had no time for.
      if (asks[choice] && answered === "answered") {
        if (choice === "n") data.talk.looked = { at: data.talk.said.length - 1, round: review.round };
        else if (choice === "o") data.talk.older = hash(older.join("\n"));
        await record.save();
        // What is told of the fix, and published, is written again from the answer.
        if (choice === "n") return "again";
      }
    } else if (choice === "i") {
      if (await create() === "later") return "later";
      goOnDoing(data.talk);
    } else if (choice === "p") {
      if (await prepared.edit() === "later") return "later";
      goOnDoing(data.talk);
    } else if (choice === "k") {
      await prepared.take();
    } else if (choice === "w" && (!await prepared.all() || !code)) {
      // What could not be sent is told, and is still there.
      continue;
    } else if (choice === "t") {
      delete data.stages.show;
      delete data.stages.try;
      await record.save();
      return "again";
    } else if (choice === "y" || choice === "w") {
      if (proposed.length > 0) {
        term.say("\nWhat Claude proposes:");
        for (const one of proposed) term.item(one);
      }
      const { agreed, ...more } = await wishes();
      if (await send({ ...more, agreed: [...agreed, ...proposed], any: true }, { asking: false })) return "sent";
    } else if (choice === "c") {
      const { agreed, ...more } = await wishes();
      if (await send({ ...more, agreed: [...agreed, advice.why], any: true }, { asking: false })) return "sent";
    } else if (choice === "s") {
      const wanted = await wishes();
      // The page already shows the comments, and says that they are sent.
      if (await send(wanted, { asking: !review.comments })) return "sent";
    } else if (["a", "m", "r"].includes(choice)) {
      if (posts.length + also.length > 0
        && await term.ask("What Claude prepared is not done. Approve the fix without it?",
          { b: "back", a: "approve without it" },
          { why: [posts.length > 0 && "A message is not posted.", also.length > 0 && `${others} is not taken.`]
            .filter(Boolean).join(" "),
          what: { b: "You can still send it, then approve.",
            a: "It is not offered again, unless the fix comes back to you." } }) !== "a") continue;
      const wanted = await wishes();
      const answer = wanted.any ? await term.ask("Your comments and changes are not in the fix. What now?",
        { s: "send them back", a: "approve the fix without them", b: "back" },
        { what: { s: "Claude corrects the fix with them, then you review it again.",
          a: "The fix stays as Claude wrote it, and they do not go out." } }) : "a";
      if (answer === "s" && await send(wanted)) return "sent";
      if (answer === "a") {
        if (choice === "r") {
          const login = await choose();
          if (!login) continue;
          data.asked = { login, merge: true };
        } else if (texts && data.asked) {
          data.asked.merge = choice === "m";
        }
        review.approved = { at: new Date(outside.now()).toISOString(), fix: hash(fix),
          ...texts ? choice === "a" ? { send: true } : { merge: true } : {} };
        decided("merge");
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
 * reviewer, `seen` from the sessions that used the fix in XWiki, `last` from checkLeft(), `advised` from the summary,
 * `broken` from the functional tests of other features, and `open` are the findings that the operator has read.
 * `before` is what the operator asked in earlier reviews, and `items` what came up on the pull request.
 */
export function reviewPrompt({ comments, edits, more, findings = [], seen = [], last = [], advised = [], broken = [],
  open = [], before = [], items = [] }) {
  const parts = [];
  if (before.length > 0) {
    parts.push(`The operator asked this earlier, and it is done. Do not undo it:\n\n${before.join("\n\n")}`);
  }
  if (findings.length > 0) parts.push(`The reviewer's findings. Take care of each:\n\n${findingsText(findings)}`);
  if (seen.length > 0) {
    parts.push("What looks wrong with the fix in a running XWiki, according to the sessions that took the screenshots "
      + "and tried it. The pictures are in `~/shots`, unless there was nothing to show. Their `~/show` and its logs "
      + "are not here: what matters of them is in the text. Take care of each, and answer "
      + `each in \`replies\`:\n\n${seen.map((one) => `- ${plain(one, 3000).replace(/\n/g, "\n  ")}`).join("\n")}`);
  }
  if (last.length > 0) {
    parts.push("What nobody had checked was then checked in a running XWiki, and the fix is wrong there. Correct it "
      + `as follows, or in a better way that you find:\n\n${last.map((one) => `- ${one}`).join("\n")}`);
  }
  if (advised.length > 0) {
    parts.push("A last reader compared the fix with the issue, the code and all that was found, before the operator "
      + "sees it. This must be corrected first, as follows or in a better way that you find. Say so in `replies` when "
      + `it is wrong:\n\n${advised.map((one) => `- ${one}`).join("\n")}`);
  }
  if (broken.length > 0) {
    parts.push("Functional tests of other features pass without the fix, and fail with it. Take care of each, and "
      + "answer each in `replies`. A test that expects what the fix rightly changes is corrected with it, as "
      + `\`changedTests\` says:\n\n${broken.join("\n\n")}`);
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
