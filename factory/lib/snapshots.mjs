/** The modules that XWiki's CI publishes, as a module built alone takes the others from there. */

import { join } from "node:path/posix";
import { moduleOf } from "./modules.mjs";
import { git } from "./sandbox.mjs";
import { execIn, run } from "./sbx.mjs";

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

// Replaces what each folder has with what the CI published last, under the two names that Maven gives to a snapshot. A
// folder is only replaced whole: a file that cannot be had leaves Maven to download the module again.
const REFRESH = `set -euo pipefail
  cd "$HOME/.m2/repository"
  new="$(mktemp -d)"
  [ ! -d org/xwiki ] || find org/xwiki -path '*-SNAPSHOT/maven-metadata-xwiki-snapshots.xml' > "$new/list"
  [ -s "$new/list" ] || { echo 0; exit; }
  # One that stalls is given up, and one that is cut leaves no file.
  get() {
    curl -s --fail --connect-timeout 10 --speed-limit 1000 --speed-time 20 --retry 1 --remove-on-error --create-dirs \\
      --parallel --parallel-max 20 -K "$1" || true
  }
  value() { sed -n "s|.*<$1>\\([0-9.]*\\)</$1>.*|\\1|p" "$2" | head -n 1; }
  while read -r file; do
    printf 'url = "%s/%s/maven-metadata.xml"\noutput = "%s/%s"\n' "$1" "$(dirname "$file")" "$new" "$file"
  done < "$new/list" > "$new/asked"
  # The first one tells whether the site answers, whatever it says of this module.
  answer=0
  curl -s --connect-timeout 10 --max-time 20 -o "$new/answer" "$(sed -n '1s/^url = "\\(.*\\)"$/\\1/p' "$new/asked")" \\
    || answer=$?
  case "$answer" in 5 | 6 | 7 | 28 | 35 | 56) echo 0; exit ;; esac
  get "$new/asked"
  while read -r file; do
    if [ -s "$new/$file" ] && [ "$(value lastUpdated "$file")" != "$(value lastUpdated "$new/$file")" ]; then
      echo "$file"
    fi
  done < "$new/list" > "$new/old"
  while read -r file; do
    folder="$(dirname "$file")"
    published="$(value timestamp "$new/$file")-$(value buildNumber "$new/$file")"
    for own in "$folder"/*-SNAPSHOT*.*; do
      case "$own" in *.sha1 | *.md5 | *.lastUpdated | *\\**) continue ;; esac
      name="$(basename "$own")"
      printf 'url = "%s/%s/%s"\noutput = "%s/%s"\n' "$1" "$folder" "$(echo "$name" | sed "s/SNAPSHOT/$published/")" \
        "$new" "$own"
      echo "$own $(echo "$name" | sed "s/SNAPSHOT/$published/")" >> "$new/names"
    done
  done < "$new/old" > "$new/wanted"
  get "$new/wanted"
  while read -r file; do rm -rf "$(dirname "$file")"; done < "$new/old"
  [ ! -e "$new/names" ] || while read -r own name; do
    folder="$(dirname "$own")"
    if [ -s "$new/$own" ]; then
      ln "$new/$own" "$new/$folder/$name"
    else
      touch "$new/$folder/incomplete"
    fi
  done < "$new/names"
  while read -r file; do
    folder="$(dirname "$file")"
    if [ ! -e "$new/$folder/incomplete" ]; then mv "$new/$folder" "$folder"; fi
  done < "$new/old"
  wc -l < "$new/old"
  rm -rf "$new"`;

/**
 * Replaces in the sandbox `name` the snapshots that the CI published again since its template was made. Maven would
 * keep them for the rest of the day, next to newer ones of the modules that the template does not have, and an XWiki
 * made of both may not work. Without an answer they stay. Resolves to how many it replaced.
 */
export async function refreshSnapshots(name, { runner = run, from = SNAPSHOTS } = {}) {
  const { code, stdout, stderr } = await execIn(name, REFRESH, { args: [from], timeout: 900_000 }, runner);
  if (code !== 0) throw new Error(`The snapshots of ${name} could not be refreshed: ${stderr.trim()}`);
  return Number(stdout.toString());
}

/** What to say of them beside a check that fails; empty without any. */
export const unpublishedText = (modules) => modules.length === 0 ? ""
  : `\n\nThe main branch changed these modules, and XWiki's CI has not published them since: ${modules.join(", ")}. `
    + "The build took their older version. If the failure comes from that and not from the fix, change nothing: say "
    + "that it cannot be checked until the CI has published them.";
