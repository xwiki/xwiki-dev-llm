/**
 * What a daily-close run takes from the last one instead of reading it again: an issue or a forum topic that nothing
 * touched since. Pull requests are always read, as a build result or a conflict changes without a trace in their date.
 *
 * The last runs are the files that daily-close.mjs keeps in `<work root>/daily-close/runs/`; this module only decides,
 * so that the rules can be tested without the network.
 */

const DAY = 864e5;
// The most results that GitHub gives for a search: past it, some are missing.
export const MOST_FOUND = 1000;

/**
 * The newest of `runs`, given in that order, that has the category `name` of the same developer; undefined without
 * one. An older version did not say when it collected: what changed since is then unknown.
 */
export const lastRunWith = (runs, name, me) =>
  runs.find((run) => run.collectedAt && run.identities[name] === me && !run.errors[name]);

/** From which day to look for what changed since the run: one more, as GitHub's search can be late. */
export const sinceDay = ({ collectedAt }) => new Date(Date.parse(collectedAt) - DAY).toISOString().slice(0, 10);

/** The issue keys in `texts`. */
export const keysIn = (texts) => new Set(texts.flatMap((text) => text.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []));

/**
 * The item `before` of the last run when it still holds for `issue`; undefined otherwise. `touched` has the keys that a
 * commit or a pull request named since, or is undefined when nobody knows. One that is ready to close is read again:
 * the versions it goes in change with each release.
 */
export function reusableIssue(before, issue, touched) {
  if (!before || before.asked || !touched || touched.has(issue.key)) return undefined;
  if (!["close", "not-close"].includes(before.cls)) return undefined;
  return before.lastActivity === issue.lastActivity ? { ...before, ...issue } : undefined;
}

/** What the last run read of the topic `item`, when it has no post since; undefined otherwise. */
export function reusableTopic(before, item) {
  return before?.posts && before.lastActivity === item.lastActivity && before.postsCount === item.postsCount
    ? { links: before.links, posts: before.posts } : undefined;
}
