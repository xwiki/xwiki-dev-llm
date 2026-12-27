/** What XWiki's CI has not published yet of the main branch, as a module built alone takes the others from there. */

import { join } from "node:path/posix";
import { moduleOf } from "./modules.mjs";
import { git } from "./sandbox.mjs";
import { run } from "./sbx.mjs";

const SNAPSHOTS = "https://nexus-snapshots.xwiki.org/repository/snapshots";
const MAIN = "refs/remotes/origin/HEAD";

/** When the CI last published this module, in milliseconds; undefined when it never did or when nobody answers. */
async function readPublished({ group, id, version }) {
  const url = `${SNAPSHOTS}/${group.replaceAll(".", "/")}/${id}/${version}/maven-metadata.xml`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    const at = response.ok && /<lastUpdated>(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)</.exec(await response.text());
    return at ? Date.parse(`${at.slice(1, 4).join("-")}T${at.slice(4).join(":")}Z`) : undefined;
  } catch {
    return undefined;
  }
}

/** When each module last changed, from the output of `git log --format=@%ct --name-only`. */
function lastChanges(log, exists) {
  const last = new Map();
  let at;
  for (const line of log.split("\n").filter(Boolean)) {
    if (line.startsWith("@")) at = Number(line.slice(1)) * 1000;
    else if (/(^|\/)(src\/main\/.*|pom\.xml)$/.test(line)) {
      const module = moduleOf(line, exists);
      if (!last.has(module)) last.set(module, at);
    }
  }
  return last;
}

/** How Maven names the module of this `pom.xml`, whose group and version can come from its parent. */
function coordinates(pom) {
  const own = pom.replace(/<parent>[\s\S]*?<\/parent>/, "")
    .replace(/<(properties|dependenc|build|profiles)[\s\S]*/, "");
  const read = (tag, text) => new RegExp(`<${tag}>([^<]+)</`).exec(text)?.[1].trim();
  return { group: read("groupId", own) ?? read("groupId", pom), id: read("artifactId", own),
    version: read("version", own) ?? read("version", pom) };
}

/**
 * The modules that the main branch changed in the last day and that the CI did not publish since, by their names. Its
 * build takes hours and publishes them one by one: until its end, they may not work together.
 */
export async function unpublished(folder, { runner = run, published = readPublished } = {}) {
  const read = async (...args) => (await git(folder, ["-c", "core.quotePath=false", ...args], {}, runner)).toString();
  // What a merge brings counts from the merge, however old its commits are.
  const log = await read("log", "--first-parent", "-m", "--since=1.day", "--format=@%ct", "--name-only", MAIN);
  const files = new Set((await read("ls-tree", "-r", "--name-only", MAIN)).split("\n"));
  const publishedAt = async (module) => {
    const { group, id, version } = coordinates(await read("show", `${MAIN}:${join(module, "pom.xml")}`));
    return { id, when: group && id && version && await published({ group, id, version }) };
  };
  const changed = [...lastChanges(log, (path) => files.has(path))];
  if (changed.length === 0) return [];
  // The root comes first in a build: what a build that started before a change publishes after it does not have it.
  const { when: started } = await publishedAt(".");
  const late = await Promise.all(changed.map(async ([module, at]) => {
    const { id, when } = await publishedAt(module);
    return when && Math.min(when, started ?? when) < at ? id : undefined;
  }));
  return late.filter(Boolean).sort();
}

/** What to say of them beside a check that fails; empty without any. */
export const unpublishedText = (modules) => modules.length === 0 ? ""
  : `\n\nThe main branch changed these modules, and XWiki's CI has not published them since: ${modules.join(", ")}. `
    + "The build took their older version. If the failure comes from that and not from the fix, change nothing: say "
    + "that it cannot be checked until the CI has published them.";
