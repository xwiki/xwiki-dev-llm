#!/usr/bin/env node
// Metadata step of the KB pipeline: for each KB topic, a cheap model (Haiku, through headless Claude
// Code) writes the retrieval metadata kb-search indexes — per section and per file, questions phrased
// the way a developer would ask them while coding, and aliases — into the topic's sidecar
// `_meta/<topic path>.json` (see xwiki/scripts/kb-search.mjs). It also proposes the human-curated
// frontmatter fields `related:` and `applies-to:`, kept in the sidecar under `proposed` until
// `--apply-frontmatter` writes them, with `provenance` and `last-confirmed`, into topics that lack them.
//
//   node scripts/kb-pipeline/gen-metadata.mjs [--root DIR] [--only REL]... [--concurrency N] [--model M] [--force]
//   node scripts/kb-pipeline/gen-metadata.mjs --apply-frontmatter [--root DIR] [--provenance official]
//
// Resumable: a topic is skipped while its sidecar is current — `source_hash` matches its body and
// `file_hash` its title and summary (other frontmatter edits do not re-run the model). The model sees
// only the topic itself plus the list of KB paths and titles (to pick `related:` from) — never anything
// else.
//
// Stable: a regenerated topic keeps the metadata of each section whose heading and text are unchanged
// (`section_hashes`) and its file-level questions while its title and summary are (`file_hash`), and
// calls no model when nothing it would add to changed: a title or summary edit adds to the file part
// only, a body edit only to the changed sections. The model's wording varies from run to run, and each
// varied word moves search scores; `--force` regenerates everything. A current sidecar without these
// hashes gets them, with no model call.
//
// Added to, never rerolled: the questions and aliases are partly curated by hand, so the code keeps a
// changed part's previous ones, word for word and in their order, and takes from the model only what it
// adds (one differing only in case or punctuation is not new). A changed section whose old text git has
// (found by the recorded hash) and whose change adds no sentence — sentences removed or re-wrapped only —
// keeps its metadata with no model call for it. Any changed section that lost sentences gets a `note`
// line counting them, since a question they answered is now to drop by hand. One whose old text is not found (logged as a `note`) can't be shown to add nothing, so it goes to the
// model like a section with new sentences, which are listed to it and get a question. The previous
// questions a part ranks first for are marked; when all four of a section's are, the new question is
// its fifth, the only case the code lets a section have five. An addition past a part's maximum
// (SECTION_QUESTIONS, or the fifth; FILE_QUESTIONS; ALIASES) is not added, and nothing is dropped to
// make room: it is printed as a `CAP` line. A section whose heading is gone (renamed, merged, split)
// gets neither rule: its questions go to the model to place. Each previous question is then searched
// with the part's new metadata (a gone heading's: anywhere in the file); a part now ranking lower for
// one it ranked within RANK_WATCH is printed as a `RANK` line. A run printing either exits 2, the
// sidecar written — so a rerun finds it current and prints nothing: the CAP and RANK lines are the only
// record, whatever the exit code. Exit 1 is a failed model call, to rerun — after copying any CAP and
// RANK lines the same run printed.
//
// After a `CAP` line: replace a previous question by hand when the new one matters more, or leave it.
// After a `RANK` line or a tests/kb-hooks/ probe failure: a question a gone heading had, placed nowhere,
// is expected when the text no longer answers it; otherwise put the question back in the sidecar by hand (the validator checks hashes, not
// wording). Whatever is not fixed, the change lists verbatim in its PR (or run report) for a committer.
// Never regenerate to make it pass: that tunes the KB to the probes. Residual risk: kb-search counts a
// file's questions in every section of that file, so regenerating them can move other files' probes.

import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { invokedDirectly } from "../../xwiki/scripts/cli-entry.mjs";
import {
  bodyHash, buildIndex, defaultRoot, isCorpusFile, loadSidecar, parseFrontmatter, search, sidecarOf,
  splitSections,
} from "../../xwiki/scripts/kb-search.mjs";

const MODEL = "haiku";
const CONCURRENCY = 4;
// A previous question counts when its part ranked within RANK_WATCH hits; searched RANK_DEPTH deep.
const RANK_WATCH = 10;
const RANK_DEPTH = 30;
// How many commits back the old text of a changed section is looked for.
const HISTORY_DEPTH = 30;
// A section's questions: at most SECTION_QUESTIONS, one more only where `fifths` allows it.
const SECTION_QUESTIONS = 4;
// The file part's questions, and any part's aliases: the most the model is asked for.
const FILE_QUESTIONS = 5;
const ALIASES = 5;

const stringList = (min, max) => ({ type: "array", items: { type: "string" }, minItems: min, maxItems: max });

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["file", "sections", "related", "applies_to"],
  properties: {
    file: {
      type: "object",
      additionalProperties: false,
      required: ["questions", "aliases"],
      properties: { questions: stringList(2, 5), aliases: stringList(0, 5) },
    },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["heading", "questions", "aliases"],
        properties: { heading: { type: "string" }, questions: stringList(2, 5), aliases: stringList(0, 5) },
      },
    },
    related: stringList(0, 4),
    applies_to: stringList(0, 8),
  },
};

/** The KB's topics: Markdown files kb-search indexes, as `{ rel, text, title, headings }`. */
export function corpus(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".") || (dir === root && e.name === "_meta")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) out.push(relative(root, p).split(sep).join("/"));
    }
  };
  walk(root);
  return out.sort().filter(isCorpusFile).map((rel) => topicOf(rel, readFileSync(join(root, rel), "utf8")));
}

/** A topic's `{ rel, text, title, summary, sections, headings }` from its path and text. */
export function topicOf(rel, text) {
  const { data, body } = parseFrontmatter(text);
  const h1 = /^#\s+(.+)$/m.exec(body);
  const title = String(data.title || (h1 && h1[1]) || rel.replace(/\.md$/, ""));
  const sections = splitSections(body, title);
  return { rel, text, title, summary: data.summary ? String(data.summary) : "", sections,
    headings: sections.map((s) => s.heading) };
}

export function prompt(topic, all, previous = { file: null, sections: {} }) {
  const others = all.filter((t) => t.rel !== topic.rel).map((t) => `- ${t.rel} — ${t.title}`).join("\n");
  return `You write search metadata for one file of the XWiki developers' knowledge base. A search engine
matches developers' questions against it; nobody reads it but the engine.

For the whole file and for each of its sections, write:
- questions: how a developer would ask, in their own words, while coding, for what this file or section
  answers. Write them as that developer would — someone who may not know XWiki's name for the thing:
  use the everyday terms they would use, not just the section's own jargon. Vary the angle: the task
  they are doing, the problem they hit, the decision they face. File: 2–5. Each section: 2–4 (5 where
  said below).
- aliases: other names a developer might search for — synonyms, older or other names, abbreviations,
  the generic term for an XWiki-specific name and vice versa. 0–5; none rather than padding.

Also propose:
- related: 0–4 paths, from the list below, of the other files a reader of this one most likely needs
  next. Only paths from the list, exactly as written.
- applies_to: path globs of the files whose editing these rules govern (e.g. "**/*.vm",
  "**/src/main/resources/**/*.xml", "**/pom.xml", "**/src/test/**/*.java"). Empty when the file is not
  about editing code or files in a repository (a process, a server, a policy).

Return the sections in the order given, each with its heading copied exactly.
${previousBlock(previous)}
Sections, in order:
${topic.headings.map((h) => `- ${h}`).join("\n")}

Other files of the knowledge base:
${others}

The file (${topic.rel}):
<file>
${topic.text}
</file>`;
}

/** The prompt's list of the changed parts' previous metadata, or nothing. */
function previousBlock(previous) {
  const parts = [...(previous.file ? [["the whole file", previous.file, null]] : []),
    ...Object.entries(previous.sections).map(([h, m]) => [`section "${h}"`, m, h])];
  const line = (name, m) => `- ${name}: questions ${JSON.stringify(m.questions || [])}, aliases ${
    JSON.stringify(m.aliases || [])}`;
  const best = new Set(bestMatches(previous).map(([part, q]) => `${part}\n${q}`));
  const fifth = new Set(fifths(previous));
  const detail = (m, heading) => {
    const top = (m.questions || []).filter((q) => best.has(`${heading ?? "(file)"}\n${q}`));
    const added = (heading !== null && previous.added?.[heading]) || [];
    return (top.length ? `\n  its best search match for: ${JSON.stringify(top)}` : "")
      + (added.length ? `\n  new sentences:\n${added.map((l) => `    > ${l}`).join("\n")}` : "")
      + (fifth.has(heading) ? "\n  may have 5 questions: the one about its new sentences is a fifth" : "");
  };
  const gone = Object.entries(previous.gone || {});
  if (!parts.length && !gone.length) return "";
  const changed = parts.length ? `
These parts had metadata before their text changed. Their questions and aliases are kept as they are,
whatever you return: return only what you add to them — what the new text answers that they miss, and
at least one question asking for what its new sentences say, when listed. Don't reword theirs into new
ones: a reworded question is added as a duplicate. With nothing to add to a part, return two of its
questions as they are (a repeated one is ignored):
${parts.map(([name, m, heading]) => line(name, m) + detail(m, heading)).join("\n")}
` : "";
  const moved = gone.length ? `
These sections no longer exist under these headings (renamed, merged or split). Give each of their
questions and aliases, word for word, to the section that now holds what it asks about, if any, under
the same rules:
${gone.map(([h, m]) => line(`former section "${h}"`, m)).join("\n")}
` : "";
  return changed + moved;
}

const sha = (s) => createHash("sha256").update(s).digest("hex");

/** What a section's metadata is written from: its heading and text. */
export const sectionHash = (section) => sha(`${section.heading}\n${section.text}`);

/** What the file-level metadata is written from: the title and the summary. */
export const fileHash = (topic) => sha(`${topic.title}\n${topic.summary || ""}`);

/** The hashes a sidecar records for `topic`, so a later run knows what changed. */
export function hashes(topic) {
  return {
    file_hash: fileHash(topic),
    section_hashes: Object.fromEntries((topic.sections || []).map((s) => [s.heading, sectionHash(s)])),
  };
}

/**
 * Whether `topic`'s sidecar is current: its `source_hash` matches the body and its `file_hash` the title
 * and summary (a sidecar from before `file_hash` is not).
 */
export function sidecarCurrent(root, topic) {
  return Boolean(loadSidecar(root, topic.rel, topic.text)) && readRaw(root, topic.rel)?.file_hash === fileHash(topic);
}

/**
 * The previous sidecar's metadata kept for `topic`: `{ file, sections }`, each kept part only where its
 * recorded hash still matches (the file part on `file_hash`, a section on its `section_hashes` entry), and
 * `complete` when nothing is left for a model to write. A sidecar without hashes keeps nothing.
 */
export function reusable(topic, old) {
  const kept = { file: null, sections: {} };
  if (!old || typeof old !== "object") return { ...kept, complete: false };
  if (old.file && old.file_hash === fileHash(topic)) kept.file = old.file;
  // Keyed by heading: a heading used twice has one hash for two sections, so its sections are never kept.
  for (const s of topic.sections || []) {
    if (old.sections && Object.hasOwn(old.sections, s.heading) && old.section_hashes?.[s.heading] === sectionHash(s)) {
      kept.sections[s.heading] = old.sections[s.heading];
    }
  }
  return { ...kept, complete: kept.file !== null && Object.keys(kept.sections).length === (topic.sections || []).length };
}

/**
 * The previous metadata of the parts of `topic` that changed since `old`: `{ file, sections, gone }`,
 * `gone` holding the sections whose heading no longer exists.
 */
export function previousOf(topic, old) {
  const out = { file: null, sections: {}, gone: {} };
  if (!old || typeof old !== "object") return out;
  if (old.file && old.file_hash !== fileHash(topic)) out.file = old.file;
  for (const s of topic.sections || []) {
    if (old.sections && Object.hasOwn(old.sections, s.heading) && old.section_hashes?.[s.heading] !== sectionHash(s)) {
      out.sections[s.heading] = old.sections[s.heading];
    }
  }
  const now = new Set((topic.sections || []).map((s) => s.heading));
  for (const [h, m] of Object.entries(old.sections || {})) if (!now.has(h) && m?.questions?.length) out.gone[h] = m;
  return out;
}

/**
 * The text each changed section of `topic` had when `old` was written: `{ heading: text }`, found in the
 * topic file's last HISTORY_DEPTH commits by the hash `old` recorded for it. A section whose version is
 * not found (outside git, older, never committed) is left out.
 */
export function oldSectionTexts(root, topic, old) {
  const want = new Map(Object.entries(old?.section_hashes || {})
    .filter(([h, x]) => topic.sections.some((s) => s.heading === h && sectionHash(s) !== x)));
  const found = {};
  if (!want.size) return found;
  const abs = join(root, topic.rel);
  const git = (...args) => execFileSync("git", args,
    { cwd: dirname(abs), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let shas;
  try {
    shas = git("log", `-${HISTORY_DEPTH}`, "--format=%H", "--", basename(abs)).split("\n").filter(Boolean);
  } catch {
    return found;
  }
  for (const sha of shas) {
    let text;
    try {
      text = git("show", `${sha}:./${basename(abs)}`);
    } catch {
      continue;
    }
    for (const s of topicOf(topic.rel, text).sections) {
      if (want.get(s.heading) === sectionHash(s)) {
        found[s.heading] = s.text;
        want.delete(s.heading);
      }
    }
    if (!want.size) break;
  }
  return found;
}

/**
 * The sentences of a section's text, so that re-wrapping a paragraph changes none: wrapped lines joined
 * (a blank line, a list item, a table row, a heading or a fence starts a new block), split after `.!?`.
 */
export function sentences(text) {
  const blocks = [];
  let open = false;
  for (const line of text.split("\n").map((l) => l.trim())) {
    if (!line) open = false;
    else if (open && !/^([-*+]\s|\d+\.\s|\||#|```)/.test(line)) blocks[blocks.length - 1] += ` ${line}`;
    else {
      blocks.push(line);
      open = true;
    }
  }
  return blocks.flatMap((b) => b.split(/(?<=[.!?])\s+/)).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** The sentences of `now` that `before` does not have. */
export function addedSentences(before, now) {
  const had = new Set(sentences(before));
  return sentences(now).filter((s) => !had.has(s));
}

/** The previous questions of `topic`'s changed parts, as `[part, question]`, part "(file)" or a heading. */
function askedOf(previous) {
  return [...(previous.file?.questions || []).map((q) => ["(file)", q]),
    ...Object.entries(previous.sections).flatMap(([h, m]) => (m.questions || []).map((q) => [h, q]))];
}

/**
 * What the model and the RANK check need to know of `topic`'s changes since `old`: `previousOf`'s parts,
 * plus `added` and `removed` (each changed section's new and gone sentences), `missing` (the changed
 * sections whose old text git does not have) and `ranks` (`[part, question, rank]` for each previous
 * question, ranked with `old`'s metadata against the new text).
 */
export function changesOf(root, topic, old) {
  const previous = previousOf(topic, old);
  const texts = oldSectionTexts(root, topic, old);
  previous.added = {};
  previous.removed = {};
  previous.missing = [];
  for (const s of topic.sections) {
    if (!Object.hasOwn(previous.sections, s.heading)) continue;
    if (Object.hasOwn(texts, s.heading)) {
      previous.added[s.heading] = addedSentences(texts[s.heading], s.text);
      previous.removed[s.heading] = addedSentences(s.text, texts[s.heading]);
    } else previous.missing.push(s.heading);
  }
  const asked = askedOf(previous);
  const [index] = asked.length ? indexes(root, topic, [{ ...old, source_hash: bodyHash(topic.text) }]) : [];
  previous.ranks = asked.map(([part, q]) => [part, q, rank(index, topic, part, q)]);
  return previous;
}

/** The previous questions each changed part ranked first for — what developers find it by. */
export function bestMatches(previous) {
  return (previous.ranks || []).filter(([, , r]) => r === 1).map(([part, q]) => [part, q]);
}

/**
 * The changed sections allowed a fifth question: those with new sentences whose previous questions, at
 * least SECTION_QUESTIONS of them, all are best matches — no room for the new one without dropping one.
 */
export function fifths(previous) {
  const best = new Set(bestMatches(previous).map(([part, q]) => `${part}\n${q}`));
  return Object.entries(previous.sections).filter(([h, m]) => previous.added?.[h]?.length
    && (m.questions || []).length >= SECTION_QUESTIONS && m.questions.every((q) => best.has(`${h}\n${q}`)))
    .map(([h]) => h);
}

/**
 * The changed sections whose old text git has and whose change adds no sentence (sentences removed or
 * re-wrapped only): their metadata is kept as it is.
 */
export function cutOnly(previous) {
  return Object.keys(previous.sections || {}).filter((h) => previous.added?.[h] && !previous.added[h].length);
}

/** Whether `topic` has a part the model must write or add to, given `old` and `changesOf`'s `previous`. */
export function needsModel(topic, old, previous) {
  const kept = reusable(topic, old);
  const cut = new Set(cutOnly(previous));
  return kept.file === null || topic.headings.some((h) => !Object.hasOwn(kept.sections, h) && !cut.has(h));
}

/** kb-search indexes of `root` with `topic`'s sidecar replaced by each of `sidecars`, built on a copy. */
function indexes(root, topic, sidecars) {
  const tmp = mkdtempSync(join(tmpdir(), "kb-rank-"));
  try {
    cpSync(root, tmp, { recursive: true });
    return sidecars.map((s) => {
      writeSidecar(tmp, topic.rel, s);
      return buildIndex(tmp);
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The 1-based rank of `topic`'s `part` ("(file)": any section) for `question`, or null past RANK_DEPTH. */
function rank(index, topic, part, question) {
  const i = search(index, question, { k: RANK_DEPTH })
    .findIndex((h) => h.file === topic.rel && (part === "(file)" || h.section === part));
  return i < 0 ? null : i + 1;
}

/**
 * The previous questions of `topic`'s changed parts for which the part ranks lower in kb-search with
 * `sidecar` than it did (`previous.ranks`, from `changesOf`), among those it ranked within RANK_WATCH:
 * `[{ part, question, before, after, kept }]`, a rank 1-based or null past RANK_DEPTH. A gone heading's
 * question has no "before": it is reported when no section of the file ranks within RANK_WATCH for it
 * (`before` "heading gone"). Searches a copy of `root`, so the KB is not touched.
 */
export function rankDrops(root, topic, sidecar, previous) {
  const ranks = previous.ranks || [];
  const moved = Object.entries(previous.gone || {}).flatMap(([h, m]) => (m.questions || []).map((q) => [h, q]));
  if (!ranks.length && !moved.length) return [];
  const [after] = indexes(root, topic, [sidecar]);
  const now = (part) => (part === "(file)" ? sidecar.file : sidecar.sections[part])?.questions || [];
  const everywhere = [sidecar.file, ...Object.values(sidecar.sections)].flatMap((m) => m?.questions || []);
  return [...ranks.map(([part, question, before]) => ({ part, question, before,
    after: rank(after, topic, part, question), kept: now(part).includes(question) }))
    .filter((r) => r.before !== null && r.before <= RANK_WATCH && (r.after === null || r.after > r.before)),
  ...moved.map(([part, question]) => ({ part, question, before: "heading gone",
    after: rank(after, topic, "(file)", question), kept: everywhere.includes(question) }))
    .filter((r) => r.after === null || r.after > RANK_WATCH)];
}

/**
 * `fresh` (a new sidecar) with the parts of `old` that `reusable` keeps, the topic's hashes, and, for each
 * changed part of `previous` (from `changesOf`), its previous metadata kept: as it is for a `cutOnly`
 * section, else followed by what `fresh` adds, up to the part's maximum. An addition past it goes to
 * `capped` as `{ part, kind, value, max }`, kind "question" or "alias". A `proposed` list holding the
 * same entries as `old`'s keeps `old`'s order.
 */
export function mergeSidecar(topic, fresh, old, previous = { file: null, sections: {} }, capped = []) {
  const kept = reusable(topic, old);
  const cut = new Set(cutOnly(previous));
  const fifth = new Set(fifths(previous));
  const add = (part, before, now, max) => ({
    questions: extend(part, "question", before.questions, now?.questions, max, capped),
    aliases: extend(part, "alias", before.aliases, now?.aliases, ALIASES, capped),
  });
  const sections = {};
  for (const h of topic.headings) {
    const before = previous.sections?.[h];
    if (Object.hasOwn(kept.sections, h)) sections[h] = kept.sections[h];
    else if (before && cut.has(h)) sections[h] = before;
    else if (before) sections[h] = add(h, before, fresh.sections[h], SECTION_QUESTIONS + (fifth.has(h) ? 1 : 0));
    else sections[h] = fresh.sections[h];
  }
  const file = kept.file || (previous.file ? add("(file)", previous.file, fresh.file, FILE_QUESTIONS) : fresh.file);
  const proposed = fresh.proposed && { ...fresh.proposed };
  for (const k of ["related", "applies-to"]) {
    const was = old?.proposed?.[k];
    if (proposed && sameEntries(was, proposed[k])) proposed[k] = was;
  }
  return { ...fresh, file, sections, ...(proposed ? { proposed } : {}), ...hashes(topic),
    source_hash: bodyHash(topic.text) };
}

/**
 * `before` followed by the entries of `now` it lacks (compared ignoring case and punctuation), up to
 * `max`; the ones past it go to `capped`.
 */
function extend(part, kind, before = [], now = [], max, capped) {
  const key = (v) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const out = [...before];
  const seen = new Set(out.map(key));
  for (const value of now) {
    if (seen.has(key(value))) continue;
    seen.add(key(value));
    if (out.length < max) out.push(value);
    else capped.push({ part, kind, value, max });
  }
  return out;
}

const sameEntries = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
  && a.every((x) => b.includes(x));

/**
 * Turns the model's answer into the sidecar object, or throws when it does not fit the topic. A section
 * keeps SECTION_QUESTIONS questions, except one listed in `open` (a changed part, whose additions
 * `mergeSidecar` caps and reports).
 */
export function toSidecar(topic, answer, known, open = []) {
  if (answer.sections.length !== topic.headings.length) {
    throw new Error(`${answer.sections.length} sections returned for ${topic.headings.length}`);
  }
  const clean = (list) => [...new Set(list.map((s) => s.trim()).filter(Boolean))];
  const sections = {};
  topic.headings.forEach((heading, i) => {
    const s = answer.sections.find((x) => x.heading.trim() === heading) || answer.sections[i];
    sections[heading] = { questions: open.includes(heading) ? clean(s.questions) : clean(s.questions).slice(0, SECTION_QUESTIONS),
      aliases: clean(s.aliases) };
  });
  return {
    file: { questions: clean(answer.file.questions), aliases: clean(answer.file.aliases) },
    sections,
    proposed: {
      related: clean(answer.related).filter((r) => r !== topic.rel && known.has(r)).slice(0, 4),
      "applies-to": clean(answer.applies_to),
    },
    source_hash: bodyHash(topic.text),
  };
}

function claude(input, model) {
  const args = ["-p", "--model", model, "--tools", "", "--output-format", "json", "--json-schema",
    JSON.stringify(SCHEMA), "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config"];
  // An empty working directory, so no project instructions reach the model.
  const cwd = mkdtempSync(join(tmpdir(), "kb-meta-"));
  return new Promise((ok, ko) => {
    const child = spawn("claude", args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 10 * 60 * 1000);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const env = JSON.parse(out);
        if (!env.structured_output) throw new Error(env.result || "no structured_output");
        ok(env);
      } catch (e) {
        ko(new Error(`claude exited ${code}: ${e.message} ${err.slice(0, 300)}`));
      }
    });
    child.stdin.end(input);
  });
}

async function pool(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

/** Inserts `key: value` lines before the closing `---` of a topic's frontmatter, for absent keys only. */
export function addFrontmatter(text, fields) {
  const m = /^(---\n[\s\S]*?\n)(---[ \t]*(?:\n|$))/.exec(text);
  if (!m) throw new Error("no frontmatter");
  const { data } = parseFrontmatter(text);
  const yaml = (v) => (Array.isArray(v) ? `[${v.map((x) => (/^[\w./-]+$/.test(x) ? x : JSON.stringify(x))).join(", ")}]` : v);
  const lines = Object.entries(fields)
    .filter(([k, v]) => !Object.hasOwn(data, k) && v != null && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${yaml(v)}\n`);
  return m[1] + lines.join("") + text.slice(m[1].length);
}

/** Date of the latest commit touching a file, `YYYY-MM-DD`, or null outside git. */
function lastCommitDate(abs) {
  try {
    return execFileSync("git", ["log", "-1", "--format=%cs", "--", abs], { cwd: dirname(abs), encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const o = { root: defaultRoot(), only: [], concurrency: CONCURRENCY, model: MODEL, force: false,
    apply: false, provenance: "official" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") o.root = resolve(argv[++i]);
    else if (a === "--only") o.only.push(argv[++i]);
    else if (a === "--concurrency") o.concurrency = Number(argv[++i]);
    else if (a === "--model") o.model = argv[++i];
    else if (a === "--force") o.force = true;
    else if (a === "--apply-frontmatter") o.apply = true;
    else if (a === "--provenance") o.provenance = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

function readRaw(root, rel) {
  try {
    return JSON.parse(readFileSync(join(root, sidecarOf(rel)), "utf8"));
  } catch {
    return null;
  }
}

function writeSidecar(root, rel, sidecar) {
  const out = join(root, sidecarOf(rel));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(sidecar, null, 2)}\n`);
}

async function generate(o) {
  const all = corpus(o.root);
  const known = new Set(all.map((t) => t.rel));
  const scope = all.filter((t) => !o.only.length || o.only.includes(t.rel));
  // A current sidecar from before the hashes: record them, so its next regeneration keeps what it can.
  let backfilled = 0;
  for (const t of scope) {
    const raw = readRaw(o.root, t.rel);
    if (raw && !raw.section_hashes && loadSidecar(o.root, t.rel, t.text)) {
      writeSidecar(o.root, t.rel, { ...raw, ...hashes(t) });
      backfilled++;
    }
  }
  if (backfilled) console.log(`hashes recorded in ${backfilled} current sidecars`);
  const todo = scope.filter((t) => o.force || !sidecarCurrent(o.root, t));
  console.log(`${all.length} topics, ${todo.length} to generate`);
  let cost = 0;
  let failed = 0;
  let drops = 0;
  await pool(todo, o.concurrency, async (topic) => {
    const old = o.force ? null : readRaw(o.root, topic.rel);
    if (old && reusable(topic, old).complete) {
      writeSidecar(o.root, topic.rel, mergeSidecar(topic, old, old));
      console.log(`kept ${topic.rel} (no section, title or summary changed)`);
      return;
    }
    let previous;
    try {
      previous = changesOf(o.root, topic, old);
    } catch (e) {
      console.error(`note ${topic.rel}: no new sentences nor search ranks (${e.message})`);
      previous = previousOf(topic, old);
    }
    for (const h of previous.missing || []) {
      console.error(`note ${topic.rel}#${h}: old text not in the last ${HISTORY_DEPTH} commits of git (shallow `
        + "clone, renamed file, uncommitted): no new sentences");
    }
    for (const [h, gone] of Object.entries(previous.removed || {})) {
      const n = gone.length;
      if (n) {
        console.error(`note ${topic.rel}#${h}: questions kept, ${n} sentence(s) removed — drop by hand a question `
          + "the text no longer answers");
      }
    }
    if (old && !needsModel(topic, old, previous)) {
      writeSidecar(o.root, topic.rel, mergeSidecar(topic, old, old, previous));
      console.log(`kept ${topic.rel} (sentences removed or re-wrapped only)`);
      return;
    }
    let sidecar = null;
    const capped = [];
    for (let attempt = 1; !sidecar; attempt++) {
      capped.length = 0;
      try {
        const env = await claude(prompt(topic, all, previous), o.model);
        cost += env.total_cost_usd || 0;
        sidecar = mergeSidecar(topic, toSidecar(topic, env.structured_output, known, Object.keys(previous.sections)), old,
          previous, capped);
      } catch (e) {
        if (attempt < 2) continue;
        failed++;
        console.error(`FAIL ${topic.rel}: ${e.message}`);
        return;
      }
    }
    writeSidecar(o.root, topic.rel, sidecar);
    console.log(`ok   ${topic.rel} (${topic.headings.length} sections)`);
    for (const c of capped) {
      console.error(`CAP ${topic.rel}#${c.part}: "${c.value}" not added (${c.kind}(s) at its maximum of ${c.max})`);
    }
    drops += capped.length;
    let lower;
    try {
      lower = rankDrops(o.root, topic, sidecar, previous);
    } catch (e) {
      lower = [{ part: "*", question: `rank check failed: ${e.message}`, before: "?", after: "?", kept: true }];
    }
    for (const d of lower) {
      console.error(`RANK ${topic.rel}#${d.part}: "${d.question}" ${d.before} → ${d.after ?? "gone"}${
        d.kept ? "" : " (dropped)"}`);
    }
    drops += lower.length;
  });
  console.log(`cost: $${cost.toFixed(4)}${failed ? `, ${failed} failed — rerun to retry them` : ""}`);
  if (drops) {
    console.error(`${drops} CAP or RANK line(s); a rerun will not show them again — see this script's header`);
  }
  if (failed) process.exitCode = 1;
  else if (drops) process.exitCode = 2;
}

function applyFrontmatter(o) {
  let changed = 0;
  for (const topic of corpus(o.root)) {
    const abs = join(o.root, topic.rel);
    let proposed = {};
    try {
      proposed = JSON.parse(readFileSync(join(o.root, sidecarOf(topic.rel)), "utf8")).proposed || {};
    } catch { /* no sidecar: provenance and last-confirmed only */ }
    // A topic with `provenance` was already migrated and its related/applies-to reviewed: an absent
    // key there is a decision (no pointer from edits), so the proposals only go to new topics.
    const reviewed = /^provenance:/m.test(topic.text.split(/^---\s*$/m)[1] ?? "");
    const next = addFrontmatter(topic.text, {
      provenance: o.provenance,
      "last-confirmed": lastCommitDate(abs),
      related: reviewed ? undefined : proposed.related,
      "applies-to": reviewed ? undefined : proposed["applies-to"],
    });
    if (next !== topic.text) {
      writeFileSync(abs, next);
      changed++;
    }
  }
  console.log(`frontmatter updated in ${changed} topics`);
}

if (invokedDirectly(import.meta.url)) {
  const o = parseArgs(process.argv.slice(2));
  if (!existsSync(o.root)) throw new Error(`no KB at ${o.root}`);
  if (o.apply) applyFrontmatter(o);
  else await generate(o);
}
