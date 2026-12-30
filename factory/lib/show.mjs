// The Screenshots stage: the same page of XWiki without the fix and with it, for the operator, the pull request and
// the issue.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isReleased, isUi } from "./paths.mjs";
import { CHECKOUT, sendPatch } from "./sandbox.mjs";
import { execIn, run, sbx } from "./sbx.mjs";
import { NEEDS_ACCESS, object } from "./schema.mjs";
import { oneLine } from "./text.mjs";
import { describeWrong } from "./try.mjs";
import { asData, brief, stageRules } from "./writing.mjs";

const short = { type: "string", maxLength: 80 };
/** A file's name alone, which can be neither a path nor an option. */
export const PICTURE = /^[a-z0-9][a-z0-9-]{0,40}\.png$/;
export const VIDEO = /^[a-z0-9][a-z0-9-]{0,40}\.webm$/;
const picture = { type: "string", pattern: PICTURE.source };
const video = { type: "string", pattern: VIDEO.source };

export const SHOW_ANSWER = object({
  outcome: { type: "string", enum: ["done", "nothing", "blocked"] },
  problem: brief,
  views: { type: "array", maxItems: 3, items: object({
    title: short, look: brief, before: picture, after: picture, foundBefore: brief, foundAfter: brief,
    // How users get there, when it takes several steps: the last one is the view itself.
    steps: { type: "array", maxItems: 5, items: object({ does: short, before: picture, after: picture }) },
    // Only for a movement, which no picture shows.
    video: { type: "array", maxItems: 1, items: object({ before: video, after: video }) } }) },
  wrong: { type: "array", maxItems: 5, items: object({
    cause: { type: "string", enum: ["fix", "before"] }, what: brief }) },
  notThere: { type: "array", maxItems: 5, items: brief },
  needsAccess: NEEDS_ACCESS,
});

const PORTS = { before: 8080, after: 8081 };

/** Where the two XWikis are, for a session. */
export const describeSites = (version) => `The two XWikis, in version ${version}:\n\n${Object.entries(PORTS)
  .map(([state, port]) => `- \`${state}\`: http://localhost:${port}/xwiki/`).join("\n")}

They have English only. To see another language, set \`multilingual\` to 1 and \`languages\` to \`en,fr\` in the \
object of \`XWiki.XWikiPreferences\` in both, then add \`?language=fr\` to an address.`;

/**
 * What the session is asked, from the issue and what the Fix stage said. `told` is what an earlier session saw wrong,
 * and sent back to the Fix stage, and `replies` what its author answered then.
 */
export async function showPrompt({ issue, fix, version, told = [], replies = [] }) {
  const { background, change, effect, watchOut, otherDefects } = fix;
  const earlier = told.length > 0 ? { sawWrong: told, authorSays: replies } : undefined;
  return `${await stageRules("show")}\n${describeSites(version)}\n\n${
    asData({ issue, fix: { background, change, effect, watchOut, otherDefects }, earlier })}`;
}

/** Whether users may see the fix: it changes a page or a style, or needs a test in a browser. */
export const mayShow = (changes, { functionalTests }) =>
  functionalTests.length > 0 || changes.some(({ path }) => isUi(path));

/** Whether there is something to try in XWiki: code that an XWiki runs changed, even when no page did. */
export const mayTry = (changes) => changes.some(({ path }) =>
  isReleased(path) && /(^|\/)src\/main\//.test(path));

/** What the Screenshots stage would say of a fix that no page shows. */
export const NOTHING_TO_SHOW = { outcome: "nothing", problem: "The fix changes no page and no style.", views: [],
  wrong: [], notThere: [], needsAccess: [] };

const SITES = new URL("../show/sites.sh", import.meta.url);

/** Has the sandbox `name` hold `~/get-ffmpeg.sh`, for a session that wants to make a video. */
export async function giveRecorder(name, runner = run) {
  const { code, stderr } = await execIn(name, 'cat > "$HOME/get-ffmpeg.sh"',
    { input: await readFile(new URL("../show/get-ffmpeg.sh", import.meta.url)) }, runner);
  if (code !== 0) throw new Error(`The sandbox ${name} did not get what makes videos: ${oneLine(stderr, 300)}`);
}

const BUILT = "/home/agent/built.tar";

/** Copies what startSites() built in the sandbox `name` to `file`, for the next sandbox that needs it. */
export async function keepBuilt(name, file, runner = run) {
  const { code, stderr } = await execIn(name, 'tar cf "$1" -C "$HOME" built', { args: [BUILT] }, runner);
  if (code !== 0) throw new Error(`What was built could not be kept: ${oneLine(stderr, 300)}`);
  await sbx(["cp", `${name}:${BUILT}`, file], { timeout: 300_000 }, runner);
}

/**
 * Starts the two XWikis in the sandbox `name`, which has the code of `repository` without the fix, and leaves the fix
 * in it. Resolves to their version. They run until the sandbox is removed. Without a `patch`, there is only the first
 * one. Of a large repository, only the `modules` of `large` are built, and first the JavaScript `packages` they need.
 * With `built`, a file of keepBuilt() for the same fix, nothing is built.
 */
export async function startSites(name, patch, repository, { large, built } = {}, runner = run) {
  const input = await readFile(SITES);
  const step = async (what, ...args) => {
    const { code, stdout, stderr } = await execIn(name, 'exec bash -s "$@"',
      { args, input, timeout: 1_200_000 }, runner);
    if (code === 0) return stdout.toString().trim();
    const errors = stdout.toString().split("\n").filter((line) => line.startsWith("[ERROR]"));
    throw new Error(`${what} failed. ${oneLine([...errors, stderr.trim()].join(" "), 300)}`);
  };
  const version = await step("Reading the version of XWiki", "version", CHECKOUT);
  if (!/^\d+(\.\d+)+[\w.-]*$/.test(version)) throw new Error(`Not a version of XWiki: ${oneLine(version, 80)}`);
  const only = large ? [large.modules.join(","), large.packages.join(",")] : [];
  const builds = async () => {
    if (built) {
      await sbx(["cp", built, `${name}:${BUILT}`], { timeout: 300_000 }, runner);
      await step("Taking what was built before", "take", BUILT);
    } else await step("The build without the fix", "build", CHECKOUT, "before", ...only);
    if (!patch) return;
    await sendPatch(name, patch, runner);
    if (!built) await step("The build with the fix", "build", CHECKOUT, "after", ...only);
  };
  await Promise.all([builds(), step("Getting XWiki", "xwiki", version)]);
  const ports = Object.entries(PORTS).slice(0, patch ? 2 : 1);
  // What is a part of XWiki cannot be installed as an extension.
  const isPart = repository.startsWith("xwiki/");
  for (const [state] of isPart ? ports : []) {
    if (Number(await step("Putting the build in XWiki", "replace", state)) === 0) {
      throw new Error("XWiki has none of the modules that were built");
    }
  }
  // It ends with the sandbox, so how it ends says nothing.
  execIn(name, 'exec bash -s "$@"', { args: ["serve", ...ports.map(([, port]) => String(port))], input,
    timeout: 14_400_000 }, runner).catch(() => {});
  await Promise.all(ports.map(([state, port]) =>
    step(`Installing the extension ${state === "before" ? "without" : "with"} the fix`, "install", state,
      String(port), ...isPart ? ["part"] : [])));
  return version;
}

/**
 * Lets the browsers of this machine, and nothing else, reach the two XWikis of the sandbox `name`. Resolves to their
 * addresses, `{ before, after }`, which log in as the administrator. Each has a name of its own: a browser gives the
 * cookies of `127.0.0.1` to all its ports, so to what the fix runs, and mixes up the two sessions.
 */
export async function openSites(name, runner) {
  const opened = JSON.parse(await sbx(["port", "publish", name, ...Object.values(PORTS).map(String), "--json"], {},
    runner));
  const login = "/xwiki/bin/loginsubmit/XWiki/XWikiLogin?j_username=Admin&j_password=admin&xredirect="
    + encodeURIComponent("/xwiki/bin/view/Main/");
  return Object.fromEntries(Object.entries(PORTS).map(([state, port]) => {
    const { host_ip: ip, host_port: at } = opened.find((one) => one.sandbox_port === port) ?? {};
    if (ip !== "127.0.0.1") throw new Error(`The port ${port} is not open to this machine alone`);
    return [state, `http://${state}-the-fix.localhost:${at}${login}`];
  }));
}

const MAX_PICTURE = 3 * 1024 * 1024;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

/** Whether it is a PNG image: a session made it, and it is shown to the operator, then published. */
const isPng = (content) => content.length > 24 && content.subarray(0, 8).equals(PNG)
  && content.toString("latin1", 12, 16) === "IHDR";
const isWebm = (content) => content.length > 4 && content.readUInt32BE(0) === 0x1a45dfa3;

/** The names of the pictures of the views, each once: those that are published. */
export const picturesOf = (views) => [...new Set(views.flatMap(({ before, after }) => [before, after]))];
/** With those of the steps that lead to them. */
export const allPicturesOf = (views) => picturesOf([...views, ...views.flatMap(({ steps = [] }) => steps)]);

/** The names of the videos of the views, which only the operator sees. */
export const videosOf = (views) => views.flatMap(({ video: [one] = [] }) => one ? [one.before, one.after] : []);

/** The pictures and videos `files`, by name, from the sandbox `name`. One that is missing or is neither is left out. */
export async function takePictures(name, files, runner) {
  const found = {};
  for (const file of files) {
    const { code, stdout } = await execIn(name, `
      cd "$HOME/shots"
      [ -f "$1" ] && [ ! -L "$1" ] && head -c "$2" "$1"`, { args: [file, String(MAX_PICTURE + 1)] }, runner);
    if (code === 0 && stdout.length <= MAX_PICTURE
      && (VIDEO.test(file) ? isWebm : isPng)(stdout)) found[file] = stdout;
  }
  return found;
}

/** What is wrong with the views, as said and as taken; undefined when they show the fix. */
export function problemWithViews({ outcome, problem, views }, pictures) {
  if (outcome === "nothing") return problem.trim() ? undefined : "Say in `problem` why there is nothing to show.";
  if (views.length === 0) return "There is no view.";
  const steps = views.flatMap((view) => view.steps ?? []);
  if (allPicturesOf(views).length !== (views.length + steps.length) * 2) return "Each picture needs its own file name.";
  // Those are of the Manual test stage, in the same folder.
  if (allPicturesOf(views).some((file) => file.startsWith("tried-"))) {
    return "No name of a picture starts with `tried-`.";
  }
  const missing = allPicturesOf(views).find((file) => !pictures[file]);
  if (missing) return `There is no PNG picture of less than 3 MB in \`~/shots/${missing}\`.`;
  const videos = videosOf(views);
  if (new Set(videos).size !== videos.length) return "Each video needs its own file name.";
  const lost = videos.find((file) => !pictures[file]);
  if (lost) return `There is no WebM video of less than 3 MB in \`~/shots/${lost}\`.`;
  for (const { title, before, after, foundBefore, foundAfter, video: [moves] = [] } of views) {
    if (pictures[before].equals(pictures[after])) return `The two pictures of "${oneLine(title)}" are the same.`;
    if (moves && pictures[moves.before].equals(pictures[moves.after])) {
      return `The two videos of "${oneLine(title)}" are the same.`;
    }
    if (foundBefore.trim() === foundAfter.trim()) {
      return `You read the same thing in both XWikis for "${oneLine(title)}", so they do not show the fix.`;
    }
  }
  return undefined;
}

/** Keeps the pictures in `folder`, instead of those of an earlier fix. */
export async function keepPictures(folder, pictures) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const [file, content] of Object.entries(pictures)) await writeFile(join(folder, file), content);
}

/** Puts the pictures kept in `folder` in `~/shots` of the sandbox `name`, for the session that corrects the fix. */
export async function sendPictures(name, folder, files, runner) {
  for (const file of files) {
    const { code, stderr } = await execIn(name, 'mkdir -p "$HOME/shots" && cat > "$HOME/shots/$1"',
      { args: [file], input: await readFile(join(folder, file)) }, runner);
    if (code !== 0) throw new Error(`A picture could not be sent to ${name}: ${stderr.trim()}`);
  }
}

/**
 * What was shown of the fix that `data` has; undefined when not tried. `wrong` is what looked wrong because of the
 * fix, `old` what did without it too, and `notThere` the defects that the author of the fix supposed, and that XWiki
 * does not show. `tried` is what the Manual test stage did with it, and what it found is in
 * `wrong` and `old` too: `looks` has only what the pictures show. What went back to the author of the fix and is still
 * there has their answer in `reply`.
 */
export function shown({ stages, pictured }) {
  const { answer, failed, of: fix } = stages?.show?.result ?? {};
  if (failed) return { views: [], wrong: [], old: [], failed };
  if (!answer) return undefined;
  const { outcome, problem, views, wrong = [], notThere = [] } = answer;
  const { result: test } = stages.try ?? {};
  const found = test?.of === fix ? test?.answer ?? test : undefined;
  const tried = found?.wrong ? { ...found, wrong: found.wrong.map((one) =>
    ({ ...one, reply: replyTo(one.title, pictured) })) } : found;
  const of = (list, origin) => list.filter(({ cause }) => cause === origin);
  const looks = (origin) => of(wrong, origin).map(({ what }) => what);
  const all = (origin) => [...looks(origin), ...of(tried?.wrong ?? [], origin).map(describeWrong)];
  return { views: outcome === "done" ? views : [], wrong: all("fix"), old: all("before"), notThere,
    looks: { wrong: looks("fix"), old: looks("before") },
    nothing: outcome === "nothing" ? problem : undefined, ...tried && { tried } };
}

const wordsOf = (said) => `${said.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/**
 * What the author of a fix answered about `title`, if it was `told` to them. They were asked with more words, and may
 * name it with fewer.
 */
function replyTo(title, { told = [], replies = [] } = {}) {
  if (!told.some((one) => one.startsWith(title))) return undefined;
  const wanted = wordsOf(title);
  const named = replies.map(({ comment, reply }) => ({ words: wordsOf(comment), reply }))
    .filter(({ words }) => words.trim());
  return (named.find(({ words }) => words === wanted)
    ?? named.find(({ words }) => words.startsWith(wanted) || wanted.startsWith(words)))?.reply;
}
