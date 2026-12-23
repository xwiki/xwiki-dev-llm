#!/usr/bin/env node
// Repo consistency validator for xwiki-dev-llm. Enforces the invariants that are otherwise kept in
// sync by hand, so they can never drift silently:
//   1. Every skill directory under xwiki/skills/ is listed in README.md.
//   2. Each SKILL.md frontmatter `name:` equals its directory name.
//   3. The plugin version fields are identical across all hosts (Claude marketplace + plugin, Kimi
//      plugin, opencode config comment).
//   4. The injected xwiki-org.md, and its knowledge-base block, stay within their size budgets: a
//      file loaded into every session grows by accretion, because each extension appends and none
//      ever cuts.
//   5. A branch does NOT change any version field, compared against its *merge base* with the base
//      branch. The bump is not a pull request's job: five manifest fields carry the version, so
//      every concurrent PR used to conflict with every other one on the same five lines over
//      something that was never the change itself. Instead scripts/release.mjs sets them on master
//      after the merge (automatically, via .github/workflows/release.yml), which is what makes
//      installed plugins pull the update.
//   6. Every `kb/...md` path a skill cites actually exists, and so does every `references/...md`
//      file it names. Skills delegate their rules to the KB rather than restating them, and keep
//      what only one branch of a run needs in references/ files opened on demand, so a renamed or
//      deleted file would otherwise leave a skill pointing at nothing — and a reviewer that cannot
//      read its rule source fails silently. All of a skill's Markdown is checked, not only SKILL.md.
//   7. Every SKILL.md frontmatter parses as YAML. A `name`/`description` is written as an unquoted
//      (plain) scalar, in which `: ` and ` #` are structural — `: ` anywhere in the value makes the
//      block unparseable, and ` #` silently truncates the value at that point. The host then loads
//      the skill with EMPTY (or truncated) metadata rather than failing loudly, so the description
//      Claude matches against is gone and the skill simply never triggers. This is NOT covered by
//      `claude plugin validate`: measured against the `yaml` package, three skills here were
//      unparseable while that command reported only one of them and then passed the repo.
//      A description is also at most 1,024 characters, the Agent Skills limit.
//   8. Every skill a pointer names ("use `xwiki-x` instead", "the `xwiki-x` skill") exists. Skills
//      route work to each other through these pointers, so a renamed or removed skill leaves the
//      others sending the model to nothing.
//   9. No paragraph is copied across files. Each fact has one home — a skill, a KB topic, the
//      injected xwiki-org.md, README.md — and the other places link to it; a copy drifts from its
//      original at the first edit of either, and the model then has two rules to choose from.
//  10. Each skill and KB file stays within its size budget (scripts/size-budgets.json). Like the
//      budgets of invariant 4, it turns growth into a decision: a file only gets longer
//      when its budget is raised, in the same change and with the reason in the commit message.
//      A SKILL.md is capped at 20,000 bytes — Anthropic's guideline of 500 lines / 5,000 tokens for
//      a loaded skill body — and the budget of one already above the cap may only go down: detail
//      past it moves into a file the skill opens on demand.
//  11. Every searchable KB topic has a current search-metadata sidecar (kb/_meta/), and no sidecar
//      outlives its topic. kb-search silently drops a sidecar whose `source_hash` no longer matches
//      the topic body, so an edited topic would lose its generated questions and aliases unnoticed;
//      a sidecar whose `file_hash` no longer matches the title and summary keeps file-level questions
//      written for the old ones. The KB has no index — kb-search and the pointer hooks reach a topic
//      through its frontmatter and sidecar — so this is also what keeps every topic findable.
//  12. No JSON manifest repeats a key in one object: JSON.parse keeps the last, so a hook event named
//      twice (as a merge can leave it) silently loses the first entry's hooks. Nor does a hook
//      manifest declare one hook twice (same event, matcher, `if`, command), which runs it twice.
//  13. Every dev.xwiki.org or contrib.xwiki.org page a KB file cites in `sources:` has a pin in
//      scripts/kb-source-pins.json (the page version the KB reflects). The weekly source sync diffs
//      each page from its pin; a page pinned only when that routine first meets it gets the version
//      current then, so any edit made between writing the KB text and that run would never be reviewed.
//  14. eval/backlog.json, which the weekly source sync writes unattended and the KB batch routine reads,
//      is well-formed (`backlogErrors`).
//  15. The skill map (kb/_meta/skills.json) — which files each skill applies to, read by both the KB
//      pointer hooks and the commit skill gate — names real skills, only the keys applicability.mjs
//      reads, globs for every entry that gates commits, and regexes that compile: applicability.mjs
//      ignores a bad one, so the skill would silently stop being advised or gating.
//  16. A KB rule kept only until an automated check replaces it carries its marker in the one form the
//      weekly consolidation routine searches for (scripts/check-markers.mjs).
// Node built-ins only. Run from anywhere: `node scripts/validate.mjs`.
// Exit 0 = all invariants hold; exit 1 = violations (each printed on its own line).

import { malformedMarkers } from "./check-markers.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, sep } from "node:path";
import {
  COPY_RATIO, ORG_MAP_MAX_BYTES, ORG_MAX_BYTES,
  SKILL_MAX_BYTES, EXTERNAL_SKILLS, budgetOf, inDupScope, indexBlocks, isBudgeted, orgMapBlock,
  sharedWithOtherFiles, skillPointers,
} from "./md-blocks.mjs";
import { corpus, sidecarCurrent } from "./kb-pipeline/gen-metadata.mjs";
import { duplicateHooks, duplicateKeys } from "./json-keys.mjs";
import { sidecarOf } from "../xwiki/scripts/kb-search.mjs";
import { SKILL_MAP } from "../xwiki/scripts/applicability.mjs";
import { BACKLOG_FILE, PINS_FILE, backlogErrors, unpinnedSources } from "./kb-sources.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(repoRoot, p), "utf8");
const errors = [];

// ---- Invariants 1 & 2: skills ----------------------------------------------------------------
const skills = readdirSync(join(repoRoot, "xwiki/skills"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const readme = read("README.md");

for (const skill of skills) {
  const skillMd = read(`xwiki/skills/${skill}/SKILL.md`);
  const m = skillMd.match(/^name:\s*(\S+)\s*$/m);
  if (!m) {
    errors.push(`xwiki/skills/${skill}/SKILL.md: missing frontmatter 'name:'`);
  } else if (m[1] !== skill) {
    errors.push(`xwiki/skills/${skill}/SKILL.md: frontmatter name '${m[1]}' != directory '${skill}'`);
  }
  // Backtick-delimited so xwiki-convert-tests does not spuriously match xwiki-convert-tests-docker.
  if (!readme.includes(`\`${skill}\``)) {
    errors.push(`README.md: skill '${skill}' is not listed in the Skills section`);
  }
}

// ---- Invariant 3: version sync ---------------------------------------------------------------
// Parameterised by a reader so invariant 5 can extract the same five fields from a different commit.
// A field that cannot be read comes back undefined rather than throwing, which both invariants
// report as a mismatch.
const extractVersions = (reader) => {
  const json = (p) => {
    try {
      return JSON.parse(reader(p));
    } catch {
      return {};
    }
  };
  const marketplace = json(".claude-plugin/marketplace.json");
  // opencode.jsonc is JSONC (comments), and opencode's config schema has no version field, so the
  // version is carried in a `// version: X.Y.Z` comment instead.
  let opencode;
  try {
    opencode = reader("opencode.jsonc").match(/^\s*\/\/\s*version:\s*(\d+\.\d+\.\d+)/m)?.[1];
  } catch {
    opencode = undefined;
  }
  return {
    "marketplace.metadata.version": marketplace.metadata?.version,
    "marketplace.plugins[xwiki].version": marketplace.plugins?.find((p) => p.name === "xwiki")?.version,
    "xwiki/.claude-plugin/plugin.json version": json("xwiki/.claude-plugin/plugin.json").version,
    "kimi.plugin.json version": json("kimi.plugin.json").version,
    "opencode.jsonc version comment": opencode,
  };
};
const versions = extractVersions(read);
if (new Set(Object.values(versions)).size !== 1) {
  errors.push(`Plugin version mismatch across manifests: ${JSON.stringify(versions)}`);
}

// ---- Invariant 4: the always-on file stays small ---------------------------------------------
const orgMd = read("xwiki/instructions/xwiki-org.md");
const kbRoot = join(repoRoot, "xwiki/kb");
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
// xwiki-org.md is injected at the start of every session in every xwiki/* repo, so each line is
// paid for by every task, including the ones that never needed it. The knowledge-base block says how
// to reach the KB, never what is in it — search finds that. Raise a budget only with a reason.
if (Buffer.byteLength(orgMd) > ORG_MAX_BYTES) {
  errors.push(
    `xwiki/instructions/xwiki-org.md: ${Buffer.byteLength(orgMd)} bytes exceeds the ${ORG_MAX_BYTES}-byte budget ` +
      `for the always-on file — move the detail into a kb/ topic or a skill`
  );
}
const mapBlock = orgMapBlock(orgMd);
if (mapBlock === null) {
  errors.push(
    `xwiki/instructions/xwiki-org.md: cannot locate the knowledge-base block ` +
      `(expected "## Knowledge base" … "**Capturing learnings:**")`
  );
} else {
  const mapBytes = Buffer.byteLength(mapBlock);
  if (mapBytes > ORG_MAP_MAX_BYTES) {
    errors.push(
      `xwiki/instructions/xwiki-org.md: the knowledge-base block is ${mapBytes} bytes, over the ` +
        `${ORG_MAP_MAX_BYTES}-byte budget — it says how to reach the KB; what is in it is found by search`
    );
  }
}

// ---- Invariant 5: a branch leaves the version alone ------------------------------------------
// The version is released, not authored: scripts/release.mjs writes all five fields on master once
// per release, so a pull request that also writes them conflicts with every other open PR for no
// reason. Compared merge base -> working tree, so a stray bump is caught before it is even
// committed. The merge base and not the base branch's tip, because the question is what *this branch*
// did: master keeps releasing while a branch is open, so a branch that forked at 1.1.7 and touched
// nothing still differs from a master that has since reached 1.5.1 - measured against the tip, every
// long-lived branch would be told to revert a bump it never made.
// Skipped, not failed, when the base ref is not fetched (a shallow clone, or a checkout with no
// remote) so the other invariants still run.
const git = (args) => {
  try {
    return execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
};
// On a PR the base is whatever it targets; otherwise assume the default branch.
const baseBranch = process.env.GITHUB_BASE_REF || "master";
const baseRef = `origin/${baseBranch}`;
const baseTip = git(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
const baseSha = baseTip && git(["merge-base", baseTip, "HEAD"]);
const onBaseBranch = git(["rev-parse", "--abbrev-ref", "HEAD"]) === baseBranch;
if (!baseSha) {
  console.log(`validate.mjs: note - ${baseRef} is not available, skipping the version-untouched check`);
} else if (onBaseBranch) {
  // On the release branch itself the version is *supposed* to move - that is release.mjs at work.
  console.log(`validate.mjs: note - on ${baseBranch}, where release.mjs owns the version; check skipped`);
} else {
  // No `baseSha !== HEAD` guard: the comparison is base -> *working tree*, so a version edited but
  // not yet committed must be caught too, on a branch that has no commits of its own yet.
  const baseVersions = extractVersions((p) => {
    const content = git(["show", `${baseSha}:${p}`]);
    if (content === null) throw new Error(`${p} is absent at ${baseSha}`);
    return content;
  });
  const moved = Object.keys(versions).filter((k) => versions[k] !== baseVersions[k]);
  if (moved.length) {
    errors.push(
      `This branch changes the plugin version (${moved.join(", ")}: ` +
        `${baseVersions[moved[0]]} -> ${versions[moved[0]]}), but a pull request must not - it makes every ` +
        `concurrent PR conflict. Restore the version fields to the ${baseVersions[moved[0]]} they have at ` +
        `the merge base with ${baseBranch} (${baseSha.slice(0, 8)}); the release is cut on ${baseBranch} by ` +
        `scripts/release.mjs. To force a minor/major for a change whose significance the file list cannot ` +
        `show, put a 'Release-Bump: minor' (or major) trailer in a commit message instead`
    );
  }
}

// ---- Invariant 6: KB and references/ paths cited by skills resolve -------------------------
// Matches `kb/<dir>/<topic>.md` (resolved against xwiki/) and `references/<file>.md` (resolved
// against the skill's own directory) wherever they appear, in backticks or bare.
const kbRefPattern = /kb\/[a-z0-9-]+\/[a-z0-9-]+\.md/g;
const referencesPattern = /(?<![\w/.-])references\/[\w.-]+\.md/g;
for (const skill of skills) {
  const skillDir = `xwiki/skills/${skill}`;
  const docs = walk(join(repoRoot, skillDir))
    .filter((abs) => abs.endsWith(".md"))
    .map((abs) => relative(repoRoot, abs).split(sep).join("/"));
  for (const doc of docs) {
    const text = read(doc);
    for (const ref of new Set(text.match(kbRefPattern) ?? [])) {
      if (!existsSync(join(repoRoot, "xwiki", ref))) errors.push(`${doc}: cites '${ref}', which does not exist`);
    }
    for (const ref of new Set(text.match(referencesPattern) ?? [])) {
      if (!existsSync(join(repoRoot, skillDir, ref))) {
        errors.push(`${doc}: names '${ref}', which does not exist in ${skillDir}/`);
      }
    }
  }
}

// ---- Invariant 7: skill frontmatter parses as YAML -------------------------------------------
// A skill whose frontmatter does not parse loads with empty metadata instead of reporting anything,
// so its description — the only thing Claude matches on to invoke it — is gone and the skill simply
// never fires. The descriptions here are long English sentences written as unquoted (plain) scalars,
// where the two characters YAML treats as structural, `: ` and ` #`, are easy to type by accident:
// `: ` makes the block unparseable, ` #` truncates the value from there on. A plain scalar also
// continues onto indented lines, so the offending text is often nowhere near the `description:` line.
//
// This does not duplicate `claude plugin validate`, which is weaker: with all three offenders present
// it named one and passed the repo, while the `yaml` package rejected all three. Rather than depend
// on a YAML library (this script is Node built-ins only), check the constructs that break a plain
// scalar. A quoted or block scalar is left alone — being explicitly delimited, it may contain them,
// and several descriptions here rely on that.
for (const skill of skills) {
  const skillMd = read(`xwiki/skills/${skill}/SKILL.md`);
  const fm = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) {
    errors.push(`xwiki/skills/${skill}/SKILL.md: no YAML frontmatter block`);
    continue;
  }
  const lines = fm[1].split(/\r?\n/);
  let key = null; // the key whose plain scalar we are inside, or null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const keyed = line.match(/^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/);
    let text; // the part of this line that belongs to a plain scalar value
    if (keyed) {
      const value = keyed[2] ?? "";
      // Quoted and block scalars delimit themselves, so they may hold anything.
      if (/^["'|>]/.test(value)) {
        key = null;
        continue;
      }
      if (/^[-?:,[\]{}#&*!%@`]/.test(value)) {
        errors.push(
          `xwiki/skills/${skill}/SKILL.md: frontmatter '${keyed[1]}' starts with the YAML indicator ` +
            `'${value[0]}' — quote the value`
        );
      }
      key = keyed[1];
      text = value;
    } else if (key && /^\s+\S/.test(line)) {
      text = line; // a continuation line of the plain scalar started above
    } else {
      key = null;
      continue;
    }
    for (const [pattern, what] of [
      [/:(?:\s|$)/, "a colon followed by a space or end of line"],
      [/\s#/, "a space followed by '#'"],
    ]) {
      if (pattern.test(text)) {
        errors.push(
          `xwiki/skills/${skill}/SKILL.md: frontmatter '${key}' contains ${what} inside an unquoted ` +
            `value (line ${i + 1} of the frontmatter) — YAML cannot parse it and the skill would ` +
            `load with empty metadata; rewrite it (an em dash reads the same) or quote the value`
        );
      }
    }
  }
}

// ---- Invariant 7b: a skill description fits the Agent Skills limit ----------------------------
// The Agent Skills spec caps `description` at 1,024 characters. `claude plugin validate` accepts a
// longer one, so nothing else notices — but the description is what routes the skill, and a host
// enforcing the limit would cut or reject it. Measured on the value: quotes and escapes excluded.
const DESCRIPTION_MAX = 1024;
for (const skill of skills) {
  const fm = read(`xwiki/skills/${skill}/SKILL.md`).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const m = fm?.[1].match(/^description:[ \t]*(.*(?:\r?\n[ \t]+\S.*)*)/m);
  if (!m) {
    errors.push(`xwiki/skills/${skill}/SKILL.md: no description — it is the only text that routes the skill`);
    continue;
  }
  const raw = m[1].trim();
  let value = raw.replace(/\s*\r?\n\s*/g, " ");
  if (raw.startsWith('"')) {
    try {
      value = JSON.parse(value);
    } catch {
      value = value.slice(1, -1);
    }
  } else if (raw.startsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
  const length = [...value].length;
  if (length > DESCRIPTION_MAX) {
    errors.push(`xwiki/skills/${skill}/SKILL.md: description is ${length} characters, over the ` +
      `${DESCRIPTION_MAX} the Agent Skills spec allows — shorten it, keeping every routing phrase`);
  }
}

// ---- Invariants 8-10 read every tracked Markdown file ----------------------------------------
// Tracked files only, so a scratch note in a working tree is neither compared nor budgeted.
const trackedMd = (git(["ls-files", "-z", "--", "*.md"]) ?? "")
  .split("\0")
  .filter((p) => p && existsSync(join(repoRoot, p)));

// ---- Invariant 8: skill pointers resolve -----------------------------------------------------
// Only a name in a pointer phrase is checked: a bare `xwiki-…` is usually a Maven module or a repo.
// Skills that live in another plugin are listed in md-blocks.mjs, since this repo cannot see them.
for (const p of trackedMd) {
  const text = read(p);
  for (const name of skillPointers(text)) {
    if (!skills.includes(name) && !EXTERNAL_SKILLS.has(name)) {
      errors.push(`${p}: points to the skill '${name}', which does not exist under xwiki/skills/`);
    }
  }
}

// ---- Invariant 9: no paragraph copied across files -------------------------------------------
// A block (paragraph or list item, code fences and frontmatter left out) is a copy when at least half
// of its 8-word sequences also appear in one block of another file. Below 20 words a repeat is a
// phrase, not a rule. This catches copy-paste only; a paraphrase is a reviewer's job.
// A block naming a host's path variable is exempt: each skill has to say for itself where the shared
// kb/ and scripts/ are on each host, as a skill cannot include another file.
// The splitting, words and thresholds are in md-blocks.mjs, shared with consolidation-candidates.mjs.
const dupIndex = indexBlocks(trackedMd.filter(inDupScope), read);
const { blocks } = dupIndex;
const reported = new Set();
blocks.forEach((block, i) => {
  for (const [j, count] of sharedWithOtherFiles(dupIndex, i)) {
    const pair = `${Math.min(i, j)}-${Math.max(i, j)}`; // report a copy once, not from both sides
    if (count / block.shingles.size < COPY_RATIO || reported.has(pair)) continue;
    reported.add(pair);
    errors.push(
      `${block.path} and ${blocks[j].path} hold the same paragraph ` +
        `(${Math.round((100 * count) / block.shingles.size)}% shared: "${block.text.slice(0, 80).replace(/\s+/g, " ")}…") — ` +
        `keep the fact in one of the two and point to it from the other`
    );
  }
});

// ---- Invariant 10: skill and KB files stay within their size budget -------------------------
// Covers what the model reads as instructions: skills (not their tools/, which hold data and the
// scripts' own docs) and KB topics. A file with no
// entry gets the default, so a new file needs an entry only once it outgrows it.
// A SKILL.md is read whole once the skill fires, so its ceiling is the published guideline for a skill
// body (https://docs.claude.com/en/docs/agents-and-tools/agent-skills/best-practices): under 500 lines,
// about 5,000 tokens. KB topics and reference files are opened on demand and have no such ceiling.
const budgets = JSON.parse(read("scripts/size-budgets.json"));
for (const p of trackedMd) {
  if (!isBudgeted(p)) continue;
  const size = Buffer.byteLength(read(p));
  const max = budgetOf(p, budgets);
  if (size > max) {
    errors.push(
      `${p}: ${size} bytes exceeds its ${max}-byte budget. Raise its entry in scripts/size-budgets.json ` +
        `only if the new text passes all three tests, saying why in the commit message: every reader of the ` +
        `file needs it (else move it to the skill's references/ or a narrower KB topic), it has no other home (else point to the KB topic ` +
        `or skill that holds it), and it is as short as it can be — see "Each fact has one home" in CLAUDE.md`
    );
  }
}
for (const p of Object.keys(budgets)) {
  if (!trackedMd.includes(p)) errors.push(`scripts/size-budgets.json: '${p}' no longer exists — remove its entry`);
}
// Compared with the merge base, like invariant 5, so only what this branch did is judged. Skipped when
// the base has no budgets yet: the change introducing them is what sets the over-cap entries.
const baseBudgetsText = baseSha && git(["show", `${baseSha}:scripts/size-budgets.json`]);
const baseBudgets = baseBudgetsText ? JSON.parse(baseBudgetsText) : null;
for (const [p, max] of Object.entries(baseBudgets ? budgets : {})) {
  if (!p.endsWith("/SKILL.md") || max <= SKILL_MAX_BYTES) continue;
  const before = baseBudgets[p] ?? SKILL_MAX_BYTES;
  if (max > before) {
    errors.push(
      `scripts/size-budgets.json: '${p}' is raised from ${before} to ${max} bytes, but a SKILL.md over ` +
        `${SKILL_MAX_BYTES} bytes may only shrink — move detail into a file the skill opens on demand`
    );
  }
}

// ---- Invariant 11: KB search metadata is current -------------------------------------------
const topics = corpus(kbRoot);
for (const t of topics) {
  if (!sidecarCurrent(kbRoot, t)) {
    errors.push(
      `xwiki/kb/${sidecarOf(t.rel)}: missing or stale for kb/${t.rel} (body, or title and summary) — regenerate it with ` +
        `\`node scripts/kb-pipeline/gen-metadata.mjs --only ${t.rel}\` and commit it with the topic`
    );
  }
}
const sidecars = new Set(topics.map((t) => sidecarOf(t.rel)));
for (const abs of walk(join(kbRoot, "_meta"))) {
  const rel = relative(kbRoot, abs).split(sep).join("/");
  if (rel.endsWith(".json") && rel !== SKILL_MAP && !sidecars.has(rel)) {
    errors.push(`xwiki/kb/${rel}: its topic no longer exists — remove it`);
  }
}

// ---- 12. No repeated key or hook in a JSON manifest-----------------------------------------------
for (const f of [".claude-plugin/marketplace.json", "xwiki/.claude-plugin/plugin.json", "kimi.plugin.json",
  "xwiki/hooks/hooks.json", "xwiki/.mcp.json", "xwiki/kb/_meta/skills.json", "scripts/size-budgets.json"]) {
  for (const key of duplicateKeys(read(f))) {
    errors.push(`${f}: key '${key}' appears twice in one object — JSON keeps only the last; merge them`);
  }
}
for (const f of ["xwiki/hooks/hooks.json", "kimi.plugin.json"]) {
  for (const hook of duplicateHooks(JSON.parse(read(f)))) {
    errors.push(`${f}: hook declared twice (${hook}) — it runs twice per call; remove one`);
  }
}

// ---- 13. Every cited wiki page is pinned ------------------------------------------------------------
const pins = JSON.parse(read(PINS_FILE));
const kbFiles = (git(["ls-files", "--", "xwiki/kb/*.md"]) ?? "").split("\n").filter(Boolean)
  .map((file) => ({ file, markdown: read(file) }));
for (const { file, key } of unpinnedSources(kbFiles, pins)) {
  errors.push(`${file}: cites ${key}, which has no pin in ${PINS_FILE} — run ` +
    `\`node scripts/kb-sources.mjs --pin ${key}@<version>\` with the page version the text was written from`);
}

// ---- 16. Stopgap markers are in the form the consolidation routine finds ------------------------
for (const { file, markdown } of kbFiles) {
  for (const m of malformedMarkers(markdown)) errors.push(`${file}: "${m}" is not a \`(check: XCOMMONS-1234)\` marker`);
}

// ---- 14. The KB batch backlog is usable --------------------------------------------------------
// The weekly source sync writes it unattended and the batch routine reads nothing else.
let backlog;
try {
  backlog = JSON.parse(read(BACKLOG_FILE));
} catch (e) {
  errors.push(`${BACKLOG_FILE}: ${e.message}`);
}
if (backlog) for (const e of backlogErrors(backlog)) errors.push(`${BACKLOG_FILE}: ${e}`);

// ---- 15. The skill map is well-formed -----------------------------------------------------------
{
  const f = `xwiki/kb/${SKILL_MAP}`;
  let map = {};
  try {
    map = JSON.parse(read(f));
  } catch (e) {
    errors.push(`${f}: ${e.message}`);
  }
  const compiles = (src) => {
    try {
      return typeof src === "string" && Boolean(new RegExp(src, "m"));
    } catch {
      return false;
    }
  };
  const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (!map || typeof map !== "object" || Array.isArray(map)) {
    errors.push(`${f}: must be an object mapping skill names to entries`);
    map = {};
  }
  for (const [name, e] of Object.entries(map)) {
    const bad = (what) => errors.push(`${f}: '${name}' ${what}`);
    if (!skills.includes(name)) bad("is not a skill under xwiki/skills/");
    for (const k of Object.keys(e ?? {})) {
      if (!["applies-to", "applies-when", "gate"].includes(k)) bad(`has unknown key '${k}'`);
    }
    const globs = e?.["applies-to"] ?? [];
    const regexes = e?.["applies-when"] ?? [];
    if (!strings(globs) || !strings(regexes)) bad("needs lists of strings in applies-to / applies-when");
    if (!globs.length && !regexes.length) bad("applies to nothing: give applies-to or applies-when");
    for (const re of regexes) if (!compiles(re)) bad(`has an applies-when regex that does not compile: ${re}`);
    const g = e?.gate;
    if (g !== undefined && g !== true && !(g && typeof g === "object" && Object.keys(g).join() === "file-contains"
      && compiles(g["file-contains"]))) {
      bad("has a gate that is neither true nor { \"file-contains\": \"<regex that compiles>\" }");
    }
    // Without applies-to, an entry applies to every path: as a gate, it would refuse any commit whose
    // added text matches its applies-when, whatever files it touches.
    if (g !== undefined && !(e?.["applies-to"] ?? []).length) bad("gates commits but has no applies-to globs");
  }
}

// ---- Report ----------------------------------------------------------------------------------
if (errors.length) {
  console.error(`validate.mjs: ${errors.length} consistency violation(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`validate.mjs: OK (${skills.length} skills, Claude + Kimi + opencode versions in sync at ` +
    `${versions["marketplace.metadata.version"]}).`);
