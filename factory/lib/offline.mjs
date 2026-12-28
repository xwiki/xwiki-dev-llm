// What a functional test needs and does not find in a sandbox. It runs offline, or it would ask Docker Hub for its
// images, which is closed: XWiki and its extensions are then only looked for in Maven's local repository.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadNewVersions } from "./images.mjs";
import { factoryRoot } from "./record.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn } from "./sbx.mjs";

const JOB_LOGS = `find "${CHECKOUT}" -path "*/data/jobs/status/*" -name log.xml -exec cat {} +`;

/** Has what looks for an artifact offline accept it whatever the repository that it comes from. */
export const FORGET_ORIGINS = 'find "$HOME/.m2" -name _remote.repositories -delete';

/** Downloads each artifact, written as `group:artifact:version:type[:classifier]`, that is not there already. */
const DOWNLOAD = `
  . "$HOME/env.sh"
  for one in "$@"; do
    IFS=: read -r group artifact version type classifier <<< "$one"
    file="$artifact-$version\${classifier:+-$classifier}.$type"
    [ -e "$HOME/.m2/repository/$(echo "$group" | tr . /)/$artifact/$version/$file" ] || echo "$one"
  done \\
    | xargs -P 4 -I '{}' mvn -B -ntp -q dependency:get '-Dartifact={}' -Dtransitive=false || true`;

/** Downloads the latest version of the library `$1:$2` in the range `$3`, then lists as local those there are. */
const LIST_VERSIONS = `
  . "$HOME/env.sh"
  folder="$HOME/.m2/repository/$(echo "$1" | tr . /)/$2"
  mkdir -p "$folder"
  cd "$folder"
  mvn -B -ntp -q dependency:get "-Dartifact=$1:$2:$3" || true
  {
    echo "<metadata><groupId>$1</groupId><artifactId>$2</artifactId><versioning><versions>"
    find . -name '*.pom' | cut -d / -f 2 | sort -V | sed 's|.*|<version>&</version>|'
    echo "</versions></versioning></metadata>"
  } > maven-metadata-local.xml`;

/**
 * Downloads what a functional test misses: artifacts as `group:artifact:version:type[:classifier]`, and ranges of
 * versions as `group:artifact:range`. What is there is then found offline, whatever the repository it came from.
 */
const GET = `
  get() {${DOWNLOAD}
  }
  list() (${LIST_VERSIONS}
  )
  artifacts=()
  for wanted in "$@"; do
    case "$wanted" in
      *:[[\\(]*) IFS=: read -r group artifact range <<< "$wanted"; list "$group" "$artifact" "$range" ;;
      *) artifacts+=("$wanted") ;;
    esac
  done
  if [ "\${#artifacts[@]}" -gt 0 ]; then get "\${artifacts[@]}"; fi
  ${FORGET_ORIGINS}`;

/** An artifact as Maven writes it in its messages, written as `dependency:get` wants it. */
function toGet(name) {
  const [group, artifact, type, ...rest] = name.split(":");
  // A classifier comes before the version.
  return [group, artifact, rest.at(-1), type, ...rest.slice(0, -1)].join(":");
}

/**
 * The artifacts that a functional test did not find, from its output and from the logs of the jobs of XWiki, whose
 * extension manager and Maven do not always pick the same version of a library.
 */
export const missingArtifacts = (output, logs = "") => [...new Set([
  ...[...output.matchAll(/artifacts could not be resolved: (.+?): Cannot access .+? in offline mode/g)]
    .flatMap(([, names]) => names.match(/[\w.-]+(?::[\w.-]+){3,4}/g) ?? []),
  ...[...output.matchAll(/ in offline mode and the artifact ([\w.-]+(?::[\w.-]+){3,4}) has not been downloaded/g)]
    .map(([, name]) => name),
  ...[...logs.matchAll(/Could not (?:transfer|find) artifact ([\w.-]+(?::[\w.-]+){3,4}) (?:from|in)\b/g)]
    .map(([, name]) => name),
].map(toGet))];

/**
 * The libraries, as `group:artifact:range`, that a range of versions asks for and that the test framework of XWiki
 * does not find offline: it then only knows the versions that Maven lists as local, not those that it downloaded.
 */
export const missingRanges = (output) => [...new Set(
  [...output.matchAll(
    /No versions available for ([\w.-]+:[\w.-]+):(?:[\w-]+:)+([[(][^\])\s]*[\])])/g)]
    .map(([, name, range]) => `${name}:${range}`))];

/** The most that is kept of what tests missed: the main branch moves on, and the oldest are of no use. */
const MOST_KEPT = 200;
/** What the functional tests of earlier sandboxes missed, as missingArtifacts() and missingRanges() write it. */
const earlier = {
  read: async () => JSON.parse(await readFile(join(factoryRoot(), "artifacts.json"), "utf8").catch(() => "[]")),
  add: async (names) => {
    const all = [...new Set([...names, ...await earlier.read()])].slice(0, MOST_KEPT);
    // Several runs can write it: the last one wins, and what is lost is missed again.
    const file = join(factoryRoot(), "artifacts.json");
    const own = `${file}.${randomUUID()}`;
    await mkdir(factoryRoot(), { recursive: true });
    await writeFile(own, `${JSON.stringify(all, null, 2)}\n`);
    await rename(own, file);
  },
};

/**
 * Has the session of the sandbox `name` run functional tests: it gets what earlier ones missed, and `~/get.sh` to
 * download what its own test misses, as stages/browser.md says.
 */
export async function giveDownloads(name, { kept = earlier } = {}, runner) {
  const { code, stderr } = await execIn(name, 'printf "%s\\n" "$1" > "$HOME/get.sh"\nshift\nbash "$HOME/get.sh" "$@"',
    { args: [GET, ...await kept.read()], timeout: 1_800_000 }, runner);
  if (code !== 0) throw new Error(`What functional tests need could not be downloaded: ${stderr.trim()}`);
}

/**
 * Has `build` run a functional test in the sandbox `name`, again as long as it shows something more that it needs,
 * which is downloaded, `load` being for a new version of a Docker image. `also` adds something else that it needs, from
 * the result of the build, and tells if it did. A test that stops at the first thing it misses would need a run for
 * each: what `kept` tests of other sandboxes missed is downloaded with it. Resolves to the last result.
 */
export async function withDownloads({ name, build, say, also = async () => false, load = loadNewVersions,
  kept = earlier }, runner) {
  const inside = async (script, args = []) => {
    const { code, stdout, stderr } = await execIn(name, script, { args, timeout: 1_800_000 }, runner);
    if (code !== 0) throw new Error(`What a functional test needs could not be downloaded: ${stderr.trim()}`);
    return stdout.toString();
  };
  for (const tried = []; ;) {
    await inside(FORGET_ORIGINS);
    const result = await build();
    if (result.code === 0) return result;
    if (await also(result)) continue;
    const images = await load(name, result.output, runner);
    if (images.some((image) => !tried.includes(image))) {
      tried.push(...images);
      say(`Its new Docker images were loaded, running it again: ${images.join(", ")}…`);
      continue;
    }
    const isNew = (artifact) => !tried.includes(artifact);
    const ranges = missingRanges(result.output).filter(isNew);
    const missing = missingArtifacts(result.output, await inside(JOB_LOGS)).filter(isNew);
    if (ranges.length + missing.length === 0) return result;
    const found = [...ranges, ...missing];
    const others = (await kept.read()).filter((one) => isNew(one) && !found.includes(one));
    const all = [...found, ...others];
    say(`Downloading what XWiki did not find: ${found.slice(0, 5).join(", ")}${
      found.length > 5 ? ` and ${found.length - 5} more` : ""}${
      others.length > 0 ? `, with ${others.length} that earlier tests missed` : ""}…`);
    await inside(GET, all);
    await kept.add(found);
    tried.push(...all);
  }
}
