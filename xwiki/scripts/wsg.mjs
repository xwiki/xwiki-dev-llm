#!/usr/bin/env node
// Reads rules of the W3C Web Sustainability Guidelines (WSG) from the upstream repository, at the
// commit pinned in wsg-pin.json, and prints only the ones asked for. The skills that give a
// sustainability opinion (xwiki-proposal-feedback, and any that follows) call this instead of
// recalling or copying rule text: upstream owns the wording, the plugin owns which rules apply.
//
//   node wsg.mjs <id|section>... [--json]       e.g. `3.7 2.9`, or `3` for every in-scope rule of section 3
//   node wsg.mjs --list                         the in-scope IDs, with their titles
//
// An ID is `<section>.<guideline>` as upstream numbers them (3.7 is the 7th guideline of section 3).
// Only IDs in wsg-scope.json are printed: the rest are out of scope for XWiki design or code work
// and are reported as such. The whole file is never printed. Exit 0 when something was printed,
// 1 on a usage error, 2 when the fetch failed (say the citations are missing, do not guess them).
//
// Node built-ins only (fetch is global since Node 18).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { invokedDirectly } from "./invoked-directly.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const readJson = (name) => JSON.parse(readFileSync(join(HERE, name), "utf8"));

export const loadPin = () => readJson("wsg-pin.json");
export const loadScope = () => readJson("wsg-scope.json").ids;

export function sourceUrl({ repo, sha, path }) {
  return `https://raw.githubusercontent.com/${repo}/${sha}/${path}`;
}

export async function fetchGuidelines(pin, fetchImpl = fetch) {
  const res = await fetchImpl(sourceUrl(pin), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${sourceUrl(pin)}`);
  return JSON.parse(await res.text());
}

// Every guideline of the document, keyed by its `<section>.<n>` ID. `slug` keeps upstream's own stable
// anchor name, which survives a renumbering.
export function indexGuidelines(doc) {
  const byId = new Map();
  for (const section of doc.category ?? []) {
    (section.guidelines ?? []).forEach((g, i) => byId.set(`${section.id}.${i + 1}`, { ...g, slug: g.id, id: `${section.id}.${i + 1}` }));
  }
  return byId;
}

// Splits each argument into an in-scope ID, or a reason it yields nothing.
export function resolveRequest(args, scope) {
  const ids = [];
  const skipped = [];
  for (const arg of args) {
    const matches = /^\d+$/.test(arg) ? scope.filter((id) => id.startsWith(`${arg}.`)) : scope.filter((id) => id === arg);
    if (matches.length) ids.push(...matches);
    else skipped.push(arg);
  }
  return { ids: [...new Set(ids)], skipped };
}

export function renderGuideline(g) {
  const lines = [`## WSG ${g.id} ${g.guideline}`, g.subheading, g.url];
  for (const c of g.criteria ?? []) lines.push(`- ${c.title} (${c.id}): ${c.description}`);
  return lines.join("\n");
}

export async function main(argv, { fetchImpl = fetch, out = console.log, err = console.error } = {}) {
  const json = argv.includes("--json");
  const list = argv.includes("--list");
  const args = argv.filter((a) => !a.startsWith("--"));
  if (!list && !args.length) {
    err("usage: wsg.mjs <id|section>... [--json] | --list");
    return 1;
  }
  const pin = loadPin();
  let guidelines;
  try {
    guidelines = indexGuidelines(await fetchGuidelines(pin, fetchImpl));
  } catch (e) {
    err(`WSG fetch failed (${e.message}): cite no rule IDs and say the citations are missing.`);
    return 2;
  }
  const scope = loadScope();
  const { ids, skipped } = list ? { ids: scope, skipped: [] } : resolveRequest(args, scope);
  const found = ids.filter((id) => guidelines.has(id)).map((id) => guidelines.get(id));
  if (json) out(JSON.stringify({ pin: pin.sha, rules: found, outOfScope: skipped }, null, 2));
  else if (list) found.forEach((g) => out(`${g.id} ${g.guideline}`));
  else {
    found.forEach((g) => out(renderGuideline(g)));
    for (const s of skipped) out(`WSG ${s}: not in scope for XWiki work, not printed.`);
  }
  return found.length ? 0 : 1;
}

if (invokedDirectly(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
