// The modules of a repository: which ones a change touches, which ones depend on them, and how Maven is told to build
// only those.
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isFunctional } from "./paths.mjs";
import { run } from "./sbx.mjs";

/** Whether a test drives a browser: only the functional tests of XWiki do, in modules of their own. */
export const inBrowser = ({ module, class: name }) => isFunctional(`${module}/`) && /IT$/.test(name);

/** The class that holds a browser test, without its package nor the suite that it can be nested in to run. */
export const browserClassOf = (name) => name.split(/[.$]/).at(-1).replace(/^Nested/, "");

/** The classes of the `tests` that drive a browser, as `{ module, select }`, which run whole. */
export function browserClasses(tests) {
  const found = new Map(tests.filter(inBrowser).map(({ module, class: name }) => {
    const select = name.split(".").at(-1);
    return [`${module} ${select}`, { module, select }];
  }));
  return [...found.values()];
}

/** Whether the functional test `{ module, select }` runs this whole class. */
const runs = (one, { module, select }) => one.module === module && one.select.split(".").at(-1) === select;

/** The functional tests to run with a fix: those `named` for it, and the classes of the `tests` of the bug. */
export const withBrowserTests = (named, tests) =>
  [...named, ...browserClasses(tests).filter((own) => !named.some((one) => runs(one, own)))];

/**
 * Whether the main branch in the checkout `folder` has a functional test that the factory can run: one of those
 * that start XWiki themselves.
 */
export async function hasBrowserTests(folder, runner = run) {
  const { code, stderr } = await runner("git", ["-c", "core.hooksPath=/dev/null", "grep", "-qE", "@UITest", "HEAD",
    "--", "*IT.java"], { cwd: folder });
  if (code > 1) throw new Error(`git grep failed (${code}): ${stderr.trim()}`);
  return code === 0;
}

/**
 * Whether the modules of `repository` are built alone: it is too big to build what they depend on each time, which
 * comes from the snapshots that XWiki's CI publishes.
 */
export const isLarge = ({ large }, repository) => Object.hasOwn(large ?? {}, repository);

/** Maven's options to build these modules: with those they depend on in the same repository, unless `alone`. */
export function only(modules, alone = false) {
  if (alone) return ["-pl", modules.join(",")];
  return modules[0] === "." ? [] : ["-pl", modules.join(","), "-am"];
}

/** The closest folder of a file that has a pom, `exists` telling where one is. */
export function moduleOf(path, exists) {
  const folder = dirname(path);
  return folder === "." || exists(`${folder}/pom.xml`) ? folder : moduleOf(folder, exists);
}

/** The modules of the functional tests that these files are in, such as those of the page objects. */
export const testModulesOf = (changes, exists) =>
  [...new Set(changes.filter(({ path }) => isFunctional(path)).map(({ path }) => moduleOf(path, exists)))].sort();

/**
 * The modules to build for these files. When one is the root, all of them are built, unless they are built `alone`.
 */
export function modulesOf(changes, exists, alone = false) {
  const modules = new Set(changes.filter(({ path }) => !isFunctional(path)).map(({ path }) => moduleOf(path, exists)));
  if (alone && modules.size > 1) modules.delete(".");
  return modules.has(".") ? ["."] : [...modules].sort();
}

const all = (text, pattern) => [...text.matchAll(pattern)].map(([, found]) => found.trim());

/** Whether Maven builds the code in `folder`, the only builds that the factory runs. */
export const hasPom = (folder) => access(join(folder, "pom.xml")).then(() => true, () => false);

/** What a pom.xml says of its module, for a build with the profile `legacy`. */
function readPom(text) {
  const pom = text.replace(/<!--[\s\S]*?-->/g, "");
  const profiles = all(pom, /<profile>([\s\S]*?)<\/profile>/g).filter((profile) => /<id>\s*legacy\s*</.test(profile));
  const own = pom.replace(/<profiles>[\s\S]*?<\/profiles>/g, "").replace(/<parent>[\s\S]*?<\/parent>/, "");
  const used = own.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, "")
    .replace(/<exclusions>[\s\S]*?<\/exclusions>/g, "");
  return {
    id: /<artifactId>([^<]+)</.exec(own)?.[1].trim(), packaging: /<packaging>([^<]+)</.exec(own)?.[1].trim() ?? "jar",
    modules: [own, ...profiles].flatMap((part) => all(part, /<module>([^<]+)</g)),
    uses: all(used, /<dependency>[\s\S]*?<artifactId>([^<]+)</g),
    // A legacy module puts deprecated API back in the classes of another one.
    weaves: all(used, /<weaveDependency>[\s\S]*?<artifactId>([^<]+)</g),
    // Its JavaScript packages are built from the sources of the others, which no Maven repository has.
    node: /<packaging>\s*webjar-node\s*<|<artifactId>\s*frontend-maven-plugin\s*</
      .test(own.replace(/<pluginManagement>[\s\S]*?<\/pluginManagement>/g, "")),
  };
}

/** The modules that a build of the checkout `folder` has with the profile `legacy`, by their folder. */
export async function readModules(folder) {
  const found = new Map();
  const visit = async (path) => {
    const text = await readFile(join(folder, path, "pom.xml"), "utf8").catch(() => undefined);
    if (text === undefined) return;
    const pom = readPom(text);
    found.set(path, pom);
    await Promise.all(pom.modules.map((module) => visit(path === "." ? module : `${path}/${module}`)));
  };
  await visit(".");
  return found;
}

/** The modules made with Node.js that are built from the JavaScript packages of `modules`. */
export const builtFrom = (modules, known) => [...known.keys()]
  .filter((path) => !modules.includes(path) && packagesFor([path], known).some((one) => modules.includes(one))).sort();

/** The legacy modules that hold the classes of `modules` in what XWiki runs. */
export function weaving(modules, known) {
  const ids = modules.map((path) => known.get(path)?.id);
  return [...known].filter(([, { weaves }]) => weaves.some((id) => ids.includes(id))).map(([path]) => path).sort();
}

/**
 * The modules that an XWiki needs to run what changed in `modules`: them, the legacy ones that hold their classes,
 * those that hold their JavaScript packages, and the pages of the same component that use them, as an extension that
 * does not come with XWiki is installed by these.
 * XWiki reads the `pom.xml` of an extension that it installs, thus those of its parents too.
 */
export function runningWith(modules, known) {
  const ids = modules.map((path) => known.get(path)?.id);
  const parents = modules.map(dirname).filter((parent) => parent !== ".");
  const pages = [...known].filter(([path, { packaging, uses }]) => packaging === "xar"
    && parents.includes(dirname(path)) && uses.some((id) => ids.includes(id))).map(([path]) => path).sort();
  const all = [...modules, ...weaving(modules, known), ...builtFrom(modules, known), ...pages];
  const above = (path) => path === "." ? [] : [...above(dirname(path)), dirname(path)];
  return [...new Set([...all.flatMap(above), ...all])];
}

/**
 * The modules with JavaScript packages that those of `modules` are built from, which must be built before, as they do
 * not come from the snapshots.
 */
export function packagesFor(modules, known) {
  const found = new Set();
  const visit = (path) => {
    const module = known.get(path);
    if (!module?.node) return;
    for (const [other, { id, node }] of known) {
      if (node && other !== path && !found.has(other) && module.uses.includes(id)) {
        found.add(other);
        visit(other);
      }
    }
  };
  modules.forEach(visit);
  return [...found].sort();
}

/**
 * What else a build of `modules` alone needs in the checkout `folder`, for those made with Node.js: the `packages` to
 * build first, and the modules that are `built` from theirs, as nothing else takes a change to where XWiki uses it.
 */
export async function scriptModules(folder, modules) {
  const known = await readModules(folder);
  const built = builtFrom(modules, known);
  const all = [...modules, ...built];
  return { built, packages: packagesFor(all, known), only: all.every((path) => known.get(path)?.node) };
}

/** The names of the Java classes that `changes` touch outside of the tests. */
const classesOf = (changes) => changes.map(({ path }) => /\/src\/main\/java\/.*?([^/]+)\.java$/.exec(path)?.[1])
  .filter(Boolean);

/**
 * The modules, not in `modules` themselves, that use one of them directly and whose build can show that the change
 * breaks them: those with unit tests, and the legacy ones. Resolves to `{ first, more }`: at most `most` of them, the
 * legacy ones and those that name a changed class first, and how many are left out.
 */
export async function dependentsOf({ folder, modules, changes, most }, runner = run) {
  const known = await readModules(folder);
  const ids = modules.map((path) => known.get(path)?.id).filter(Boolean);
  const legacy = weaving(modules, known);
  const users = [...known].filter(([path, { uses, packaging }]) => !modules.includes(path) && !legacy.includes(path)
    && packaging !== "webjar-node" && uses.some((id) => ids.includes(id))).map(([path]) => path).sort();
  const search = async (...args) => {
    const { code, stdout, stderr } = await runner("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: folder });
    // 1 is for nothing found.
    if (code > 1) throw new Error(`git ${args[0]} failed (${code}): ${stderr.trim()}`);
    return stdout.toString().split("\n").filter(Boolean);
  };
  if (users.length === 0) return { first: legacy.slice(0, most), more: Math.max(0, legacy.length - most) };
  const of = (paths) => users.filter((path) => paths.some((file) => file.startsWith(`${path}/src/`)));
  const tested = of((await search("ls-files", "--", ...users.map((path) => `:(literal)${path}/src/test/java`)))
    .filter((path) => /Tests?\.java$/.test(path)));
  const names = classesOf(changes);
  const naming = names.length === 0 || tested.length === 0 ? [] : of(await search("grep", "-lwE", names.join("|"),
    "--", ...tested.map((path) => `:(literal)${path}/src`)));
  const sorted = [...new Set([...legacy, ...tested.filter((path) => naming.includes(path)), ...tested])];
  return { first: sorted.slice(0, most), more: Math.max(0, sorted.length - most) };
}
