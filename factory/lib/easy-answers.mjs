// What goes out on an open pull request without asking the operator: the answer to a comment that needs no decision,
// and the small correction that it asks for. Everything else waits for them, with the reason.
import { codeIn, keepsChecks } from "./one-decision.mjs";
import { isReleased } from "./paths.mjs";
import { needsNothing } from "./respond.mjs";

/**
 * Whether the round can go on without the operator, as far as the comments tell: each is from someone who can commit,
 * without the words of anyone who cannot, and the session that read them all sees nothing to decide.
 */
export const isEasy = ({ oneDecision }, items) => Boolean(oneDecision?.correctionLines) && items.length > 0
  && items.every((item) => !item.outsider && (needsNothing(item) || (item.kind === "comment"
    && (item.decision === "fix" || (item.decision === "decline" && Boolean(item.reply?.trim())))
    && item.needsYou?.trim() === "")));

const warnings = ({ stages }) => {
  const { watchOut = [], notChecked = [] } = stages.sum?.result?.answer ?? {};
  return watchOut.length + notChecked.length;
};

/** What the operator had agreed to when the comments came, before the fix goes back. */
export const agreedTo = (data) => ({ look: data.look ?? [], warnings: warnings(data) });

/** The files that a patch changes, with the lines that it adds and removes. */
export const filesOf = (patch) => patch.split(/^diff --git /m).slice(1).map((part) => {
  const [head, ...hunks] = part.split(/^@@ .*$/m);
  const lines = hunks.join("\n").split("\n");
  const of = (sign) => lines.filter((line) => line.startsWith(sign)).map((line) => line.slice(1));
  const name = /^\+\+\+ "?b\/(.*?)"?\t?$/m.exec(head) ?? /^--- "?a\/(.*?)"?\t?$/m.exec(head)
    ?? /^"?a\/.* "?b\/(.*?)"?$/m.exec(head);
  return { path: name?.[1] ?? "", added: of("+"), removed: of("-"), binary: hunks.length === 0 };
});

const withoutNumbers = (text) => text.replace(/\d+/g, "");

/** What in `patch`, a correction, asks for a person to read it. */
export function whyReadPatch({ oneDecision }, patch) {
  const files = filesOf(patch);
  const lines = files.filter(({ path }) => isReleased(path))
    .reduce((sum, { path, added, removed }) => sum + codeIn(path, [...added, ...removed]), 0);
  return [
    ...lines > (oneDecision?.correctionLines ?? 0)
      ? [`The correction changes ${lines} lines of code outside the tests.`] : [],
    ...files.some(({ binary }) => binary) ? ["The correction changes a file that is not text."] : [],
    ...files.some((file) => !isReleased(file.path) && !keepsChecks(file))
      ? ["The correction changes or removes what a test checks."] : [],
  ];
}

/**
 * Why the operator must see a correction before it goes out; empty when nothing asks for it. `patch` is what it changes
 * in the fix that they agreed to, `look` why the whole fix is not a usual one now, and `agreed` is agreedTo(), with the
 * `round` of the review that the correction started. `advice` is what the last reader would do.
 */
export function whyAsk(config, data, { patch, look, agreed, advice }) {
  if (patch.trim() === "") return ["A comment asks for a correction, and Claude changed nothing."];
  const known = agreed.look.map(withoutNumbers);
  return [
    ...look.filter((why) => !known.includes(withoutNumbers(why))),
    ...whyReadPatch(config, patch),
    ...advice && advice.decision !== "merge"
      ? [`Claude, who read the correction last, would not merge it yet. ${advice.why}`] : [],
    ...warnings(data) > agreed.warnings ? ["The summary of the correction warns of something new."] : [],
    ...data.review.round !== agreed.round
      ? ["The correction changed again after its reply was written: check that the reply is still true."] : [],
    ...data.review.comments?.trim() ? ["You wrote comments that are not sent yet."] : [],
  ];
}
