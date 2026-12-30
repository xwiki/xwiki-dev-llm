// What the past reviews say of the reasons that ask for a full one. Once a reason never led the operator to change a
// fix, they can stop being asked for it alone. It comes back by itself after the first fix that it should have stopped.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeJson } from "./record.mjs";

/** How many merged fixes in a row, reviewed in full for a reason, changed nothing before it can be left out. */
const ENOUGH = 10;
/**
 * The reasons of whyLook() that can be left out. Any other one says that something is wrong, was not checked, or makes
 * a check weaker, and always asks. `most` is how far over its limit a fix can be, for the one that has a number.
 */
const REASONS = {
  size: { is: /^It changes (\d+) lines of code outside the tests\.$/, most: 2,
    says: (lines) => `It changes ${lines + 1} to ${2 * lines} lines of code outside the tests` },
  kept: { is: /^It changes an existing test, .*, and keeps all its checks\.$/,
    says: () => "It changes an existing test, and keeps all its checks" },
  beyond: { is: /^It changes something that the (?:issue does not ask for|pull request does not tell)\.$/,
    says: () => "It changes something that nobody asked for" },
};

/** The name of the reason `why` among those that can be left out, if it is one. */
function reasonOf(why, { codeLines }) {
  const [name] = Object.entries(REASONS).find(([, { is, most }]) => {
    const found = is.exec(why);
    return found && (!most || Number(found[1]) <= most * codeLines);
  }) ?? [];
  return name;
}

const fileOf = (root) => join(root, "usual.json");
/** The reasons that the operator left out, each with since when. */
export const leftOut = (root) => readFile(fileOf(root), "utf8").then(JSON.parse).catch(() => ({}));

/** The reasons `look` in two: what still asks for a full review, and what the operator does not want to be `spared`. */
export function sort(look, { oneDecision }, out) {
  const spared = look.filter((why) => out[reasonOf(why, oneDecision)]);
  return { look: look.filter((why) => !spared.includes(why)), spared };
}

/**
 * What came of the full reviews of the merged fixes in `lines`, those of report(), by reason: how many there were,
 * those that `changed` something or that went wrong after the merge, and how many changed nothing since. A fix that was
 * `spared` the reason had no such review: it only counts when it shows that one was needed. What became of a fix may
 * not be known now: it then says nothing.
 */
export async function reviewsBy(root, lines, { oneDecision }) {
  const out = await leftOut(root);
  const merged = lines.filter(({ state, fate, asked, redAfter }) => state === "merged" && (fate || asked || redAfter))
    .sort((one, other) => Date.parse(other.started) - Date.parse(one.started));
  return Object.entries(REASONS).map(([id, { says }]) => {
    const isBad = ({ asked, fate, redAfter }) => asked || redAfter || Boolean(fate?.reopened || fate?.reverted);
    const has = (reasons = []) => reasons.some((why) => reasonOf(why, oneDecision) === id);
    const of = merged.filter((one) => has(one.reasons) && (!has(one.spared) || isBad(one)));
    const last = of.findIndex(isBad);
    return { id, says: says(oneDecision.codeLines), reviews: of.length, changed: of.filter(isBad).map(({ key }) => key),
      inRow: last < 0 ? of.length : last, enough: ENOUGH, since: out[id],
      back: Boolean(out[id]) && of.some((one) => isBad(one) && Date.parse(one.started) > Date.parse(out[id])) };
  });
}

/** Leaves the reason `id` out from `now` on, or asks for it again without `now`. Resolves to why it cannot be. */
export async function leaveOut(root, id, reviews, now) {
  const found = reviews.find((one) => one.id === id);
  if (!found) return "There is no such reason.";
  if (now && found.inRow < ENOUGH) {
    return `Only ${found.inRow} reviews in a row changed nothing, of the ${ENOUGH} needed.`;
  }
  const { [id]: _, ...others } = await leftOut(root);
  await writeJson(fileOf(root), now ? { ...others, [id]: new Date(now).toISOString() } : others);
  return undefined;
}

/** Asks again for each reason that a fix, started since it was left out, shows to be needed. Resolves to these. */
export async function takeBack(root, reviews) {
  const back = reviews.filter((one) => one.back);
  for (const { id } of back) await leaveOut(root, id, reviews);
  return back;
}
