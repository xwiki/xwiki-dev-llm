// What a functional test needs and does not find in a sandbox. It runs offline, or it would ask Docker Hub for its
// images, which is closed: XWiki and its extensions are then only looked for in Maven's local repository.
import { loadNewVersions } from "./images.mjs";
import { CHECKOUT } from "./sandbox.mjs";
import { execIn } from "./sbx.mjs";

const JOB_LOGS = `find "${CHECKOUT}" -path "*/data/jobs/status/*" -name log.xml -exec cat {} +`;

/** Has what looks for an artifact offline accept it whatever the repository that it comes from. */
export const FORGET_ORIGINS = 'find "$HOME/.m2" -name _remote.repositories -delete';

const DOWNLOAD = `
  . "$HOME/env.sh"
  printf '%s\\n' "$@" \\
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

/**
 * Has `build` run a functional test in the sandbox `name`, again as long as it shows something more that it needs,
 * which is downloaded, `load` being for a new version of a Docker image. `also` adds something else that it needs, from
 * the result of the build, and tells if it did. Resolves to the last result.
 */
export async function withDownloads({ name, build, say, also = async () => false, load = loadNewVersions }, runner) {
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
    const all = [...ranges, ...missing];
    say(`Downloading what XWiki did not find: ${all.slice(0, 5).join(", ")}${
      all.length > 5 ? ` and ${all.length - 5} more` : ""}…`);
    for (const library of ranges) await inside(LIST_VERSIONS, library.split(":"));
    if (missing.length > 0) await inside(DOWNLOAD, missing);
    tried.push(...all);
  }
}
