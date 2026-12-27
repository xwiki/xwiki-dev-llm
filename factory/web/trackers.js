// Where the issues are: the keys of the projects of OpenProject come from the factory, all others are in JIRA.
let inOpenProject = [];

/** Asks the factory which projects are in OpenProject. */
export async function loadTrackers() {
  inOpenProject = await fetch("trackers").then((response) => response.json()).catch(() => []);
}

/** How the issues of a project are written, `key` being empty when XWiki has no tracker for them. */
export const syntaxOf = (key) => key ? trackerOf(key).syntax : "Markdown";

/** The tracker of an issue or of a project, by its key: its name, and how it writes the texts. */
export const trackerOf = (key) => inOpenProject.includes(key.split("-")[0])
  ? { name: "OpenProject", syntax: "Markdown", issues: "https://op.xwiki.org/work_packages/" }
  : { name: "JIRA", syntax: "JIRA's syntax", issues: "https://jira.xwiki.org/browse/" };
