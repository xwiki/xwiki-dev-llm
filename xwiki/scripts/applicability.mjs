// Which files a KB topic or a skill applies to — the one reader of `applies-to:` globs, `applies-when:`
// regexes and the skill map, `_meta/skills.json` of the KB. Two consumers, two thresholds:
//
//   - the KB pointer hooks (kb-hooks.mjs) advise a topic or skill on any match, ranking a content
//     match first, then the most specific glob;
//   - the commit skill gate (skill-gate.mjs) refuses a commit only for a skill whose entry has `gate`,
//     and, when that is `{ "file-contains": "<regex>" }`, only if the committed file matches it too
//     (a XAR page holds an `<xwikidoc>`; the pointer hooks see edits, not files, and skip that test).
//
// A skill map entry:
//   `{ "applies-to": [globs], "applies-when": [regexes], "gate": true | { "file-contains": "<regex>" } }`.
// Globs (`**`, `*`, `?`) match the `/`-separated repo-relative path. Regexes are JavaScript, compiled
// with the `m` flag only; one match in the added text is enough, and one that does not compile is ignored.
// A rule with `applies-when` matches only when added text is known and matches; with no `applies-to`
// it matches any path.
import { readFileSync } from "node:fs";

/** Where the skill map lives, relative to the KB root. */
export const SKILL_MAP = "_meta/skills.json";

/** A glob (`**`, `*`, `?`) as an anchored regex over a `/`-separated repo-relative path. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        i++;
        re += "(?:.*/)?";
      } else {
        re += ".*";
      }
    } else if (c === "*") {
      re += "[^/]*";
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

/**
 * How specific a glob is: the literal characters of its file-name part first, then those of its
 * directory part — a name pattern (`*ScriptService.java`) says more about a file's topic than a
 * directory one (`src/main/java/**`). `**\/src/main/java/**\/*.java` → 5 × 1000 + 14.
 */
export function globSpecificity(glob) {
  const literal = (s) => s.replace(/\*\*\/|\*|\?/g, "").length;
  const slash = glob.lastIndexOf("/");
  return literal(glob.slice(slash + 1)) * 1000 + literal(glob.slice(0, slash + 1));
}

const regexCache = new Map();
/** A regex source compiled once with the `m` flag; null when it does not compile. */
function regex(source) {
  if (!regexCache.has(source)) {
    let re = null;
    try {
      re = new RegExp(source, "m");
    } catch { /* an invalid regex is ignored, never an error */ }
    regexCache.set(source, re);
  }
  return regexCache.get(source);
}

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/**
 * The skill map: `{ <skill>: { appliesTo, appliesWhen, gate } }`, `gate` being null (pointer only) or
 * `{ fileContains }` (a regex source, or null). A missing or unreadable map is empty.
 */
export function readSkillMap(file) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) || {};
  } catch {
    return {};
  }
  return Object.fromEntries(Object.entries(raw).map(([name, e]) => {
    const g = e?.gate;
    return [name, {
      appliesTo: asList(e?.["applies-to"]).map(String),
      appliesWhen: asList(e?.["applies-when"]).map(String),
      gate: g
        ? { fileContains: typeof g === "object" && g["file-contains"] ? String(g["file-contains"]) : null }
        : null,
    }];
  }));
}

/**
 * How strongly a rule (`{ appliesTo, appliesWhen, fileContains? }`) applies to a file: null when it
 * does not, else `{ specificity, content, matched }` — the most specific matching glob (0 without
 * `applies-to`), whether added text matched (`applies-when`), and the added lines that did.
 * `added` is the text the change adds (null when unknown); `read()` returns the file's content, asked
 * for only when the rule has `fileContains`.
 */
export function applies(rule, path, { added = null, read = () => "" } = {}) {
  const globs = rule.appliesTo ?? [];
  const when = rule.appliesWhen ?? [];
  if (!globs.length && !when.length) return null;
  const specificity = globs.length
    ? Math.max(-1, ...globs.filter((g) => globToRegExp(g).test(path)).map(globSpecificity))
    : 0;
  if (specificity < 0) return null;
  let matched = "";
  if (when.length) {
    if (!added) return null;
    matched = added.split("\n").filter((l) => when.some((src) => regex(src)?.test(l))).join("\n");
    if (!matched && !when.some((src) => regex(src)?.test(added))) return null;
  }
  const contains = rule.fileContains && regex(rule.fileContains);
  if (contains && !contains.test(read() || "")) return null;
  return { specificity, content: when.length > 0, matched };
}

/**
 * The gated skills of a skill map, each as a rule `applies` takes:
 * `[{ skill, appliesTo, appliesWhen, fileContains }]`.
 */
export function gateRules(map) {
  return Object.entries(map).filter(([, e]) => e.gate)
    .map(([skill, e]) => ({
      skill, appliesTo: e.appliesTo, appliesWhen: e.appliesWhen, fileContains: e.gate.fileContains,
    }));
}
