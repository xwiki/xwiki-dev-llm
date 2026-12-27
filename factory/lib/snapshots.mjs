/** What XWiki's CI has not published yet of the main branch, as a module built alone takes the others from there. */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { moduleOf } from "./modules.mjs";
import { run } from "./sbx.mjs";
import { git } from "./sandbox.mjs";

const SNAPSHOTS = "https://nexus-snapshots.xwiki.org/repository/snapshots";

/** When the CI last published this module, as an ISO date; undefined when it never did or when nobody answers. */
async function readPublished({ group, id, version }) {
  const url = `${SNAPSHOTS}/${group.replaceAll(".", "/")}/${id}/${version}/maven-metadata.xml`;
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
  const at = response?.ok && /<lastUpdated>(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)</.exec(await response.text());
  return at ? `${at.slice(1, 4).join("-")}T${at.slice(4).join(":")}Z` : undefined;
}

/** The last change of each file of the main branch in the output of `git log --format=@%cI --name-only`, by module. */
function lastChanges(log, exists) {
  const last = new Map();
  let at;
  for (const line of log.split("\n").filter(Boolean)) {
    if (line.startsWith("@")) at = line.slice(1);
    else if (/(^|\/)(src\/main\/.*|pom\.xml)$/.test(line)) {
      const module = moduleOf(line, exists);
      if (!last.has(module)) last.set(module, at);
    }
  }
  return last;
}

/**
 * The modules that the main branch changed in the last day and that the CI did not publish since, by their names. Its
 * build takes hours and publishes them one by one: until its end, they may not work together.
 */
export async function unpublished(folder, { runner = run, published = readPublished } = {}) {
  const log = await git(folder, ["log", "--since=1.day", "--format=@%cI", "--name-only", "refs/remotes/origin/HEAD"],
    {}, runner);
  const changed = [...lastChanges(log.toString(), (path) => existsSync(join(folder, path)))];
  const late = await Promise.all(changed.map(async ([module, at]) => {
    const file = join(folder, module, "pom.xml");
    if (!existsSync(file)) return undefined;
    const pom = await readFile(file, "utf8");
    const own = pom.replace(/<parent>[\s\S]*?<\/parent>/, "");
    const [group, version] = ["groupId", "version"].map((tag) => new RegExp(`<${tag}>([^<]+)</`).exec(pom)?.[1].trim());
    const id = /<artifactId>([^<]+)</.exec(own)?.[1].trim();
    const when = group && id && version && await published({ group, id, version });
    return when && Date.parse(when) < Date.parse(at) ? id : undefined;
  }));
  return late.filter(Boolean).sort();
}

/** What to say of them beside a check that fails; empty without any. */
export const unpublishedText = (modules) => modules.length === 0 ? ""
  : `\n\nThe main branch changed these modules, and XWiki's CI has not published them since: ${modules.join(", ")}. `
    + "The build took their older version. If the failure comes from that and not from the fix, change nothing: say "
    + "that it cannot be checked until the CI has published them.";
