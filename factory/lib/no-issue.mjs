// A change too small for an issue, `[Misc]` in its title: a pull request of the operator that the factory finishes, or
// what they agreed with Claude in an idea, `small` in the record. What the stages get as the issue is its text, and
// nothing is read nor written in a tracker.
import { oneLine } from "./text.mjs";

/** The project of the keys that the factory gives to these runs: XWiki has none of that name. */
const PROJECT = "MISC";
export const MISC = /^\[Misc\] /;
export const keyWithout = (number) => `${PROJECT}-${number}`;
/** Whether no tracker has this key. */
export const isOurs = (key) => key.startsWith(`${PROJECT}-`);

/** The change `{ repository, title, body }` that an idea describes, with a number that no pull request has. */
export const smallOf = ({ repository, title, description }, now) => ({ key: keyWithout(Math.floor(now / 1000)),
  small: { repository, title: `[Misc] ${oneLine(title).replace(MISC, "")}`, body: description } });

/** Whether the run is on a change without an issue. */
export const hasNoIssue = ({ taken, small }) => Boolean(taken?.noIssue || small);

/** What the operator reads in place of the key: the repository, then the number of the pull request, if any yet. */
export function placeOf(data) {
  if (!hasNoIssue(data)) return undefined;
  const { repository, number = data.publish?.url?.split("/").at(-1) } = data.small ?? data.taken;
  return [repository.split("/")[1], number].filter(Boolean).join(" ");
}

/** Where a change without an issue is, before it has a pull request of its own. */
export const sourceOf = ({ taken, small }) => taken?.url ?? (small && `https://github.com/${small.repository}`);

/**
 * The first line of the commits of a run, which is what git and GitHub show of them. That of a confidential issue does
 * not have its title.
 */
export function headline(data) {
  if (hasNoIssue(data)) return oneLine(data.title);
  return data.secret?.restricted && data.publish?.message ? data.publish.message.trim().split("\n")[0].trimEnd()
    : `${data.key}: ${oneLine(data.title)}`;
}

/** How the commits of a run start on any branch, whatever became of the title of its issue. */
export const startOf = (data) => hasNoIssue(data) ? headline(data) : `${data.key}: `;

/** The same `outside`, for which the text of the change of the run on `key` is its issue. */
export function asIssue({ key: own, taken, small }, outside) {
  const { title, body } = small ?? taken;
  const isOwn = (key) => key === own || key === own.split("-")[0];
  const unlessOwn = (name, value) => async (key, ...more) => isOwn(key) ? value : outside[name](key, ...more);
  return { ...outside,
    readIssue: unlessOwn("readIssue", { key: own, title, description: body, noIssue: true, type: "", status: "Open",
      affects: [], fixVersions: [], components: [], labels: [], comments: [], links: [] }),
    readProject: async (key) => {
      if (isOwn(key)) throw new Error("A change without an issue has no project");
      return outside.readProject(key);
    },
    openPullRequests: unlessOwn("openPullRequests", []),
    trackerUser: unlessOwn("trackerUser"),
    canCorrect: (key) => !isOwn(key) && outside.canCorrect(key),
    alreadyReported: unlessOwn("alreadyReported", undefined),
  };
}
