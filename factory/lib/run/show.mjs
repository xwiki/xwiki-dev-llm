// The fix in a running XWiki: its pictures, and the session that tries it as a user.
import { existsSync } from "node:fs";
import { readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expectedOf } from "../expected.mjs";
import { isLarge, modulesOf, packagesFor, readModules, runningWith } from "../modules.mjs";
import { changesOnlyWords, isSilent } from "../patches.mjs";
import { isTest } from "../paths.mjs";
import { poms } from "../proof.mjs";
import { hash, sendBack } from "../review.mjs";
import { READ_TOOLS } from "../session.mjs";
import {
  NOTHING_TO_SHOW, SHOW_ANSWER, describeSites, allPicturesOf, keepPictures, mayShow, mayTry, problemWithViews,
  showPrompt, shown, videosOf,
} from "../show.mjs";
import { stageSession } from "../stage.mjs";
import { oneLine } from "../text.mjs";
import { TRY_ANSWER, picturesTried, problemWithTry, tryPrompt } from "../try.mjs";
import { releasedContent } from "../verify.mjs";
import { SHOWN, finishStage, inSandbox } from "./common.mjs";

/**
 * Starts the XWiki without the fix and the one with it in the sandbox `name`, and resolves to their version. What was
 * built is kept in the run until the released code of the fix changes, or what it is based on: building Platform takes
 * most of the time.
 */
export async function startBoth(name, { record, config, folder, patch }, outside) {
  const { repository } = record.data;
  const changes = await outside.readChanges(folder, "HEAD", patch);
  const file = `built-${hash(await outside.commitOf(folder) + releasedContent(changes)).slice(0, 12)}.tar`;
  const kept = (await readdir(record.folder)).filter((one) => /^built-.*\.tar$/.test(one));
  if (kept.includes(file)) return outside.startSites(name, patch, repository, { built: record.path(file) });
  const version = await outside.startSites(name, patch, repository, {
    large: isLarge(config, repository) ? await sitesModules(folder, changes) : undefined });
  await dropBuilt(record);
  // Without it, the next one builds again.
  await outside.keepBuilt(name, record.path("built.new"))
    .then(() => rename(record.path("built.new"), record.path(file))).catch(() => {});
  return version;
}

/** Removes what startBoth() kept in a run. */
export async function dropBuilt({ folder }) {
  const kept = (await readdir(folder)).filter((file) => /^built[.-].*(tar|new)$/.test(file));
  await Promise.all(kept.map((file) => rm(join(folder, file), { force: true })));
}

/** What to build for the XWiki of a large repository, for startSites(). */
async function sitesModules(folder, changes) {
  const released = changes.filter(({ path }) => !isTest(path));
  const known = await readModules(folder);
  const modules = runningWith(modulesOf(released, poms(folder, changes), true), known);
  return { modules, packages: packagesFor(modules, known) };
}

/**
 * The Screenshots stage: the same page without the fix and with it. What goes wrong here never stops the run: the
 * operator is told, and decides without pictures.
 */
async function show({ term, record, config, of, visible }, outside) {
  const { data } = record;
  const folder = record.path("checkout");
  const url = await outside.checkout(data.repository, folder);
  const patch = await readFile(record.path("fix.patch"));
  const issue = JSON.parse(await readFile(record.path("issue.json"), "utf8"));
  const fixed = data.stages.fix.result.answer;
  const label = visible ? "Screenshots" : "Manual test";
  term.step(`${data.key}  ${oneLine(data.title)}\n${label}: preparing the sandbox…`);
  const name = `factory-${data.key.toLowerCase()}-show`;
  let result;
  try {
    result = await inSandbox(name, { record, config, folder, url }, async () => {
      term.step(`${label}: building and starting XWiki without the fix, and with it…`);
      const version = await startBoth(name, { record, config, folder, patch }, outside);
      // Those of the builds.
      await outside.takeRefusals(name);
      if (visible) await outside.giveRecorder(name);
      const looked = !visible ? { answer: NOTHING_TO_SHOW } : await stageSession({
        term, record, config, id: "show", label: "Screenshots", name, schema: SHOW_ANSWER, tools: READ_TOOLS,
        prompt: await showPrompt({ issue, fix: fixed, version, ...data.pictured }),
        check: async (answer) => {
          if (answer.outcome === "blocked") return undefined;
          const pictures = answer.outcome === "done"
            ? await outside.takePictures(name, [...allPicturesOf(answer.views), ...videosOf(answer.views)]) : {};
          const problem = problemWithViews(answer, pictures);
          if (problem) return { problem };
          await keepPictures(record.path("shots"), pictures);
          return undefined;
        },
      }, outside);
      // What goes back changes the fix: it is tried once it looks right.
      const back = looked.answer?.wrong?.some(({ cause }) => cause === "fix") && mayGoBack(data, config);
      if (!looked.stopped && config.stages.try) {
        if (back) putOff(data, { of, fix: hash(patch) });
        else {
          await tryFix({ term, record, config, name, of, fix: hash(patch), issue, sites: describeSites(version) },
            outside);
        }
      }
      return looked;
    }, outside);
  } catch (error) {
    result = { stopped: error.message };
  }
  if (!result.stopped) {
    await writeFile(record.path(SHOWN), patch);
    return { ...result, of };
  }
  // A site that the operator did not answer about is not asked again.
  data.stages.show.pending = [];
  const failed = oneLine(result.stopped, 500);
  if (visible) return { failed, of: hash(patch) };
  data.stages.try = { attempts: 1, refusals: [], result: { failed, of, fix: hash(patch) } };
  return { answer: NOTHING_TO_SHOW, of };
}

const mayGoBack = ({ pictured }, { stages }) => (pictured?.rounds ?? 0) < stages.show.rounds;

/** Says that a fix was not tried, as what looks wrong in its pictures may change it. */
function putOff(data, { of, fix }) {
  const { attempts = 0, result: { answer, last = answer } = {} } = data.stages.try ?? {};
  data.stages.try = { attempts, refusals: [], result: { isPutOff: true, of, fix, last,
    failed: "It waits until nothing looks wrong in the screenshots." } };
}

/**
 * The Manual test stage, in the sandbox `name` where the two XWikis run. As for the pictures, what goes wrong here
 * never stops the run.
 */
async function tryFix({ term, record, config, name, of, fix, issue, sites }, outside) {
  const { data } = record;
  const { answer, last = answer } = data.stages.try?.result ?? {};
  const state = data.stages.try = { attempts: (data.stages.try?.attempts ?? 0) + 1, refusals: [] };
  const { told = [], replies = [] } = data.pictured ?? {};
  const earlier = last && { tried: last.checks, sawWrong: told, authorSays: replies };
  term.step(`${data.key}  ${oneLine(data.title)}\nManual test: preparing…`);
  let result;
  try {
    await outside.hideCode(name);
    result = await stageSession({
      term, record, config, id: "try", label: "Manual test", name, schema: TRY_ANSWER, tools: READ_TOOLS,
      prompt: await tryPrompt({ issue, fix: data.stages.fix.result.answer, expected: expectedOf(data), sites,
        earlier }),
      check: async (answer) => {
        const pictures = await outside.takePictures(name, picturesTried(answer));
        const problem = problemWithTry(answer, pictures, expectedOf(data));
        if (problem) return { problem };
        await keepPictures(record.path("tried"), pictures);
        return undefined;
      },
    }, outside);
  } catch (error) {
    result = { stopped: error.message };
  }
  term.goesOn?.();
  state.result = result.stopped ? { failed: oneLine(result.stopped, 500), of, fix } : { ...result, of };
  await record.save();
}

/**
 * Takes the pictures of the fix, when users may see it and there are none yet, and sends the fix back with what looks
 * wrong in them because of it. Resolves as reviewAlone() does.
 */
export async function showAlone({ term, record, config }, outside) {
  const { data } = record;
  if (!await takeShots({ term, record, config }, outside)) return "stopped";
  const { wrong } = shown(data) ?? { wrong: [] };
  const { result } = data.stages.show ?? {};
  const pictured = data.pictured ??= { rounds: 0, told: [] };
  // One that is `sent` already is for a fix whose released files did not change since: its author says why.
  if (wrong.length === 0 || result.sent || !mayGoBack(data, config)) return "ready";
  term.step("Screenshots: something looks wrong with the fix, so it goes back…");
  for (const one of wrong) term.item(one);
  pictured.rounds += 1;
  pictured.told = wrong;
  delete pictured.replies;
  result.sent = true;
  data.review ??= { round: 1, comments: "" };
  await sendBack(record, await readFile(record.path("fix.patch")), { seen: wrong });
  return "sent";
}

/** Has what was seen of the fix hold for `of`, its released files now, when only comments changed in them since. */
async function keepIfSame({ record: { data, path }, of, patch }, outside) {
  const { show: { result: seen } = {}, try: { result: tried } = {} } = data.stages;
  if (!seen || seen.failed || seen.of === of || tried?.failed || !existsSync(path(SHOWN))) return;
  const since = await outside.comparePatches(path("checkout"), "HEAD", await readFile(path(SHOWN)), patch,
    { whole: true }).catch(() => "");
  if (!since || !changesOnlyWords(since)) return;
  seen.of = of;
  if (tried) tried.of = of;
}

/** Takes the pictures of the fix, when users may see it and there are none yet. Resolves to false to go on later. */
async function takeShots({ term, record, config }, outside) {
  const { data } = record;
  const patch = await readFile(record.path("fix.patch"));
  const changes = await outside.readChanges(record.path("checkout"), "HEAD", patch);
  // Another test in the fix changes nothing in what users see.
  const of = hash(releasedContent(changes));
  await keepIfSame({ record, of, patch }, outside);
  const { of: last, failed, answer } = data.stages.show?.result ?? {};
  // What failed is tried again for any new fix. An answer without `wrong` comes from an older version of the factory.
  const { failed: untried, isPutOff, fix } = data.stages.try?.result ?? {};
  // The author of the fix can answer about its pictures without a change: it was still not tried.
  if (isPutOff ? failed : !untried || fix === hash(patch)) {
    if (failed ? last === hash(patch) : last === of && answer.wrong) return true;
  }
  if (data.stages.show) delete data.stages.show.result;
  // The same program would be used twice.
  const silent = await isSilent(record.path("checkout"), patch, outside.comparePatches);
  const visible = !silent && mayShow(changes, data.stages.fix.result.answer);
  if (!visible && !(config.stages.try && mayTry(changes) && !silent)) {
    delete data.stages.show;
    delete data.stages.try;
    await record.save();
    return true;
  }
  return finishStage({ term, record, config, id: "show", label: visible ? "Screenshots" : "Manual test",
    run: (given, world) => show({ ...given, of, visible }, world) }, outside);
}
