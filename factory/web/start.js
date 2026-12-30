// What the operator wants to start: they write an issue, a pull request, a topic of the forum or an idea in one field.

const TRACKERS = /^https:\/\/(?:jira\.xwiki\.org\/browse|op\.xwiki\.org\/(?:\S*\/)?work_packages)\//;
const ISSUE = /^([A-Z][A-Z0-9]*-[1-9]\d*)(?:[/?#]\S*)?$/i;
const PULL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#]\S*)?$/;
const TOPIC = /^https:\/\/forum\.xwiki\.org\/t\/(?:[^/\s]*[^/\s\d][^/\s]*\/)?(\d+)(?:[/?#]\S*)?$/;
/** Fewer words than that say too little for Claude to start with. */
const ENOUGH = 3;

/**
 * What `text` names, as `{ kind, says }`: an "issue" with its `key`, a "pull" or a "topic" with its `id`, or an
 * "idea". `says` is what the operator reads before they start. Without a `kind`, it says what is missing.
 */
export function whatIs(text) {
  const said = text.trim();
  if (!said) return { says: "" };
  const key = ISSUE.exec(said.replace(TRACKERS, ""))?.[1].toUpperCase();
  if (key) {
    return { kind: "issue", key, says: `The issue ${key}: the factory reads it, then asks you whether to take it.` };
  }
  const [, repository, number] = PULL.exec(said) ?? [];
  if (number) {
    return { kind: "pull", id: `gh:${repository}#${number}`,
      says: "A pull request: the factory finishes it when it is yours and its title has an issue. Otherwise you work "
        + "on it with Claude." };
  }
  const topic = TOPIC.exec(said)?.[1];
  if (topic) return { kind: "topic", id: `forum:${topic}`, says: "A topic of the forum: you work on it with Claude." };
  if (/^\S+:\/\/\S+$/.test(said)) {
    return { says: "The factory knows the addresses of issues, of pull requests on GitHub and of forum topics." };
  }
  if (said.split(/\s+/).length < ENOUGH) return { says: "Say a little more: what do you want, and for whom?" };
  return { kind: "idea", says: "An idea: Claude reads the code, asks you what only you can decide, then writes the "
    + "issues. It creates none before you say so." };
}
