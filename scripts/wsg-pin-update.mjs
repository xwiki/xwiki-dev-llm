#!/usr/bin/env node
// Weekly drift check for the WSG pin (xwiki/scripts/wsg-pin.json), run by .github/workflows/wsg-pin.yml.
// Finds the latest upstream commit that touched guidelines.json. When it is not the pinned one, bumps the
// pin and writes a pull request body listing what changed between the two versions, so a human can decide
// what the new guidelines mean for xwiki/scripts/wsg-scope.json. It never edits the scope and calls no LLM.
//
//   node scripts/wsg-pin-update.mjs [--body <file>]
//
// Prints `changed=true|false` (also appended to $GITHUB_OUTPUT when set). With --body, writes the PR body
// to that file when something changed. Exit 0 on success, 2 when upstream cannot be read.
//
// Guidelines are matched across the two versions by upstream's own slug (`slug` in wsg.mjs's index), since
// the `<section>.<n>` numbers are positions and shift when a guideline is inserted.
// Node built-ins only.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { invokedDirectly } from "../xwiki/scripts/invoked-directly.mjs";
import { fetchGuidelines, indexGuidelines, loadPin, loadScope } from "../xwiki/scripts/wsg.mjs";

const PIN_FILE = join(dirname(fileURLToPath(import.meta.url)), "../xwiki/scripts/wsg-pin.json");

// The newest commit touching the pinned file, as { sha }.
export async function latestCommit(pin, fetchImpl = fetch, token = process.env.GITHUB_TOKEN) {
  const url = `https://api.github.com/repos/${pin.repo}/commits?path=${encodeURIComponent(pin.path)}&per_page=1`;
  const headers = { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const [commit] = JSON.parse(await res.text());
  if (!commit?.sha) throw new Error(`no commit found for ${pin.path}`);
  return { sha: commit.sha };
}

const bySlug = (index) => new Map([...index.values()].map((g) => [g.slug, g]));

// What changed between two indexed versions, and what it means for the scope list.
export function diffGuidelines(oldIndex, newIndex, scope) {
  const before = bySlug(oldIndex);
  const after = bySlug(newIndex);
  const added = [];
  const removed = [];
  const renumbered = [];
  const retitled = [];
  for (const [slug, g] of after) {
    const old = before.get(slug);
    if (!old) added.push(g);
    else {
      if (old.id !== g.id) renumbered.push({ slug, from: old.id, to: g.id, title: g.guideline });
      if (old.guideline !== g.guideline) retitled.push({ id: g.id, from: old.guideline, to: g.guideline });
    }
  }
  for (const [slug, g] of before) if (!after.has(slug)) removed.push(g);
  return {
    added,
    removed,
    renumbered,
    retitled,
    unclassified: added.filter((g) => !scope.includes(g.id)),
    // a scope ID that names nothing upstream, or a different guideline than the one it was chosen for
    missingFromScope: scope.filter((id) => !newIndex.has(id)),
    shiftedInScope: renumbered.filter((r) => scope.includes(r.from)),
  };
}

export function renderBody(pin, next, d, scope) {
  const line = (g) => `- ${g.id} ${g.guideline}`;
  const section = (title, items, empty = "None.") => [`### ${title}`, "", ...(items.length ? items : [empty]), ""];
  return [
    `Bumps \`xwiki/scripts/wsg-pin.json\` from \`${pin.sha.slice(0, 7)}\` (${pin.lastModified}) to \`${next.sha.slice(0, 7)}\` (${next.lastModified}).`,
    `Upstream diff: https://github.com/${pin.repo}/compare/${pin.sha}...${next.sha}`,
    "",
    "A human decides what each change means for `xwiki/scripts/wsg-scope.json`; this PR edits only the pin.",
    "",
    ...section("Unclassified: add to wsg-scope.json or leave out", d.unclassified.map(line)),
    ...section("Scope IDs that no longer exist upstream", d.missingFromScope.map((id) => `- ${id}`)),
    ...section("Scope IDs whose guideline moved to another number", d.shiftedInScope.map((r) => `- ${r.from} is now ${r.to} ${r.title}`)),
    ...section("Added", d.added.map(line)),
    ...section("Removed", d.removed.map(line)),
    ...section("Renumbered", d.renumbered.map((r) => `- ${r.from} -> ${r.to} ${r.title}`)),
    ...section("Retitled", d.retitled.map((r) => `- ${r.id}: "${r.from}" -> "${r.to}"`)),
  ].join("\n");
}

export async function main(argv, { fetchImpl = fetch, out = console.log, err = console.error, pinFile = PIN_FILE, env = process.env } = {}) {
  const bodyFile = argv.includes("--body") ? argv[argv.indexOf("--body") + 1] : null;
  const pin = loadPin();
  const emit = (changed) => {
    out(`changed=${changed}`);
    if (env.GITHUB_OUTPUT) writeFileSync(env.GITHUB_OUTPUT, `changed=${changed}\n`, { flag: "a" });
  };
  try {
    const { sha } = await latestCommit(pin, fetchImpl);
    if (sha === pin.sha) return emit(false), 0;
    const [oldDoc, newDoc] = [await fetchGuidelines(pin, fetchImpl), await fetchGuidelines({ ...pin, sha }, fetchImpl)];
    const scope = loadScope();
    const next = { sha, lastModified: newDoc.lastModified ?? pin.lastModified };
    const diff = diffGuidelines(indexGuidelines(oldDoc), indexGuidelines(newDoc), scope);
    writeFileSync(pinFile, `${JSON.stringify({ ...pin, ...next }, null, 2)}\n`);
    if (bodyFile) writeFileSync(bodyFile, renderBody(pin, next, diff, scope));
    emit(true);
    return 0;
  } catch (e) {
    err(`WSG pin check failed: ${e.message}`);
    return 2;
  }
}

if (invokedDirectly(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
