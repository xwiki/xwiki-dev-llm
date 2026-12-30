// What people write on the pull request of a backport, a correction or a revert: Claude answers it, and corrects the
// change when it must. What needs no decision goes out alone, as on the pull request of the fix.
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { judgeNews } from "../afterwards.mjs";
import { whyReadPatch } from "../easy-answers.mjs";
import { doubtsOf, headOf, nameOf } from "../follow-up.mjs";
import { answerComment } from "../publish.mjs";
import { numberOf } from "../pull-request.mjs";
import { askStrangers, isHandled, keepHandled } from "../respond.mjs";

/** How many times Claude answers alone on one pull request: people who go on after that expect the operator. */
const ALONE = 3;
/** The change as its pull request has it, and what an answer to the comments changes in it. */
const sentPatch = ({ number }) => `follow-${number}-sent.patch`;
export const sincePatch = ({ number }) => `follow-${number}-since.patch`;
const patchOf = ({ number }) => `follow-${number}.patch`;

/**
 * Reads the `comments` on the pull request of `of`. When one asks for something, `of` is prepared again with them, as
 * `remarks`. Resolves to false when the operator decides later whether Claude may read some of them.
 */
export async function hearComments({ term, record, config, repository, of, comments }, outside) {
  const { data } = record;
  const news = comments.filter((one) => !isHandled(one, of));
  const strange = news.filter(({ outsider }) => outsider);
  const strangers = await askStrangers({ term, key: data.key, repository, comments: of.muted ? [] : strange });
  if (!strangers) return false;
  if (strangers.mute) of.muted = true;
  const read = news.filter((one) => !strange.includes(one) || strangers.kept.includes(one));
  keepHandled(of, news.filter((one) => !read.includes(one)));
  if (read.length > 0) {
    const { clear, said } = await judgeNews(data, read, config.forum.read, outside);
    if (clear) {
      keepHandled(of, read);
      data.after.quiet = [...data.after.quiet ?? [], said];
    } else {
      await writeFile(record.path(sentPatch(of)), await readFile(record.path(patchOf(of))));
      Object.assign(of, { remarks: read.map((one, i) => ({ number: i + 1, ...one })), state: "todo",
        kept: { answer: of.answer, checks: of.checks } });
      delete of.asked;
    }
  }
  await record.save();
  return true;
}

/** What the session is told of the comments. */
export const toAnswer = ({ remarks }) => remarks?.map(({ number, author, body, path, line, code, answers }) =>
  ({ number, author, body, path, line, code, answers }));

/** What is wrong with the replies: each comment needs one, even if it is empty. */
export function problemWithReplies({ replies }, { remarks = [] }) {
  const [given, wanted] = [replies, remarks].map((list) => list.map(({ number }) => number).sort((a, b) => a - b)
    .join(", "));
  return given === wanted ? undefined
    : `\`replies\` must have one entry for each of \`comments\`: ${wanted || "none"}. It has: ${given || "none"}.`;
}

/** Keeps what the answer changes in what the pull request has. */
export async function keepSince({ record, of }, outside) {
  const [before, now] = await Promise.all([sentPatch(of), patchOf(of)].map((name) => readFile(record.path(name))));
  const since = before.equals(now) ? ""
    : await outside.comparePatches(record.path(`follow-${of.number}`), "HEAD", before, now);
  of.corrected = !before.equals(now);
  await writeFile(record.path(sincePatch(of)), since);
}

/** Why the operator reads the answer before it goes out; empty when nothing asks for it. */
export async function whyRead({ record, config, of }) {
  const { remarks, answer, checks, corrected, rounds = 0 } = of;
  const strangers = [...new Set(remarks.map(({ outsider }) => outsider).filter(Boolean))];
  const since = await readFile(record.path(sincePatch(of)), "utf8");
  return [
    ...answer.replies.map(({ needsYou }) => needsYou.trim()).filter(Boolean),
    ...strangers.map((name) => `${name} is not a committer.`),
    ...answer.watchOut.length > 0 ? ['Claude warns of something, under "Watch out" below.'] : [],
    ...corrected ? [...whyReadPatch(config, since), ...doubtsOf(checks)] : [],
    ...rounds >= ALONE ? [`Claude already answered ${rounds} times there.`] : [],
  ];
}

/** Forgets the comments. Without `isSent`, the change is again what the pull request has, and nobody gets a reply. */
export async function endComments({ record, of, isSent = false }) {
  keepHandled(of, of.remarks);
  if (isSent) {
    of.rounds = (of.rounds ?? 0) + 1;
    await rm(record.path(sentPatch(of)), { force: true });
  } else {
    await rename(record.path(sentPatch(of)), record.path(patchOf(of)));
    Object.assign(of, of.kept);
  }
  for (const name of ["remarks", "kept", "corrected", "asked", "next"]) delete of[name];
  of.state = "sent";
  await record.save();
}

/** Sends the correction, then the replies. A run that was stopped in the middle does the rest. */
export async function sendAnswer({ term, record, repository, of }, outside) {
  const { key } = record.data;
  const number = numberOf(of.url);
  term.step(`Follow: answering on the pull request of ${nameOf(of)}…`);
  if (of.corrected) {
    const checkout = record.path(`follow-${of.number}`);
    of.next ??= await outside.makeCommit({ checkout, fix: await readFile(record.path(patchOf(of))),
      message: of.answer.commit, parent: of.commit });
    await record.save();
    await outside.pushCommit({ checkout, branch: headOf(of, key), commit: of.next, previous: of.commit });
    Object.assign(of, { commit: of.next, corrected: false });
    delete of.next;
    await record.save();
  }
  for (const reply of of.answer.replies.filter((one) => one.reply.trim() && !one.isSent)) {
    // Its own words must not come back as a new comment.
    const id = await answerComment({ term, key, repository, number, text: reply.reply,
      comment: of.remarks.find((one) => one.number === reply.number), known: of.handled }, outside);
    if (id) of.handled = [...of.handled ?? [], id];
    reply.isSent = true;
    await record.save();
  }
  await endComments({ record, of, isSent: true });
}
