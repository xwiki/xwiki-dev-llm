// What must be true once an issue is done: written at Triage, before any code, then looked at by sessions that did not
// write the fix. The operator reads it first.
import { list, object, upTo } from "./schema.mjs";

const HOW = ["ran", "read", "notChecked"];
/** One line for each thing expected. */
export const EXPECTED = list(upTo(160), 5);
/** What a session found of each, in the same order. */
export const FOUND = list(object({
  holds: { type: "boolean" }, how: { type: "string", enum: HOW }, why: upTo(300) }), 5);

/** What is expected of the issue of a run; nothing in one that is older than this. */
export const expectedOf = ({ stages }) => stages.triage?.result?.answer?.expected ?? [];

/** What is missing in `found`; undefined when it says something of each thing that is `expected`. */
export function problemWithFound(expected, found = []) {
  if (found.length !== expected.length) {
    return `\`expected\` has ${found.length} answers for the ${expected.length} things expected: give one for each, in `
      + "the same order.";
  }
  const empty = found.findIndex(({ why }) => !why.trim());
  return empty === -1 ? undefined : `\`expected\` does not say what you saw for this one: ${expected[empty]}`;
}

/**
 * Each thing expected, with whether it holds: what the tester who `tried` the fix saw in XWiki, or else what the
 * reviewer found. `mark` is "right", "wrong" or "unknown".
 */
export function expectations(data, tried) {
  return expectedOf(data).map((what, i) => {
    const [seen, said] = [tried?.expected?.[i], data.reviewer?.expected?.[i]];
    const found = [seen, said].find((one) => one && one.how !== "notChecked");
    if (!found) return { what, mark: "unknown", how: "Not checked", why: (seen ?? said)?.why };
    const how = found === seen ? "Seen in XWiki" : { ran: "By running it", read: "By reading the code" }[found.how];
    return { what, mark: found.holds ? "right" : "wrong", how, why: found.why };
  });
}
