#!/usr/bin/env node
// Commit skill gate for the xwiki plugin, shared across hosts.
//
// Some files carry rules that live in a skill, not in the code around them: tests
// (xwiki-test-guidelines, xwiki-increase-test-coverage), -legacy code, translations, XAR pages. A
// session that never loaded the skill commits against those rules. check-diff.mjs therefore refuses
// the first commit touching such files while the skill is not loaded, naming it; the session loads it,
// checks the diff and commits again. Each skill refuses one commit per session at most, so the gate
// cannot loop, and a session that already loaded the skill is never stopped.
//
// The gated skills are the entries of the KB's skill map with `gate`, matched by applicability.mjs:
// the same map tells the KB pointer hooks which skill to advise on an edit.
//
// This file is also the hook recording the loads (CLI at the bottom), per session, under
// state-dir.mjs's skillGateDir(): Claude Code's PostToolUse on the Skill tool, and its
// UserPromptSubmit for a skill the developer invokes as `/xwiki-…`, which runs no Skill tool. opencode
// records them from xwiki-commit-gates.js. Kimi Code records none, so check-diff.mjs skips the gate
// there.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { applies, gateRules, readSkillMap, SKILL_MAP } from "./applicability.mjs";
import { invokedDirectly } from "./cli-entry.mjs";
import { sessionStore } from "./session-state.mjs";
import { skillGateDir } from "./state-dir.mjs";

const MAPPING = join(dirname(fileURLToPath(import.meta.url)), "..", "kb", SKILL_MAP);
// CURRENT BEHAVIOUR (known bug): the gate's files are never pruned.
const store = (dir) => sessionStore(dir, { retentionDays: Infinity });

/** What a session loaded and was already refused a commit for: `{ loaded, denied }` sets of skill names. */
export function loadGate(sessionId, dir = skillGateDir()) {
  const g = store(dir).get(sessionId);
  return { loaded: new Set(g?.loaded), denied: new Set(g?.denied) };
}

export function saveGate(sessionId, gate, dir = skillGateDir()) {
  store(dir).put(sessionId, { loaded: [...gate.loaded], denied: [...gate.denied] });
}

/** The skill names a Skill-tool argument or a prompt names: `xwiki:xwiki-build` and `xwiki-build` → `xwiki-build`. */
const skillNames = (text) => [...new Set(String(text || "").match(/xwiki-[a-z][\w-]*/g) || [])];

/** Records skills as loaded by the session; an unwritable state dir only costs the gate. */
export function recordLoaded(sessionId, names, dir = skillGateDir()) {
  if (!sessionId || !names.length) return;
  try {
    const gate = loadGate(sessionId, dir);
    for (const n of names) gate.loaded.add(n);
    saveGate(sessionId, gate, dir);
  } catch { /* see above */ }
}

/** The skills a hook payload loads: the Skill tool's argument, or a prompt's leading `/xwiki-…` commands. */
export function loadedBy(payload) {
  if (typeof payload?.prompt === "string") {
    return skillNames((payload.prompt.match(/(?:^|\s)\/(?:xwiki:)?xwiki-[a-z][\w-]*/g) || []).join(" "));
  }
  return skillNames(payload?.tool_input?.skill ?? payload?.tool_input?.name);
}

/** The gated skills of the skill map, as applicability.mjs rules: `[{ skill, appliesTo, appliesWhen, fileContains }]`. */
export function gateSkills(file = MAPPING) {
  return gateRules(readSkillMap(file));
}

/** The gated skills a commit's files call for: `Map(skill → first matching path)`. */
export function skillsFor(files, read, gates) {
  const out = new Map();
  for (const g of gates) {
    const f = files.find((x) => applies(g, x.path,
      { added: x.added.map((a) => a.text).join("\n"), read: () => read(x.path) }));
    if (f) out.set(g.skill, f.path);
  }
  return out;
}

/**
 * The gate's refusal for a session: the skills the commit calls for that the session neither loaded
 * nor was already refused a commit for. Records them as refused. "" when there are none.
 */
export function skillGate(sessionId, files, read, { stateDir = skillGateDir(), gates = gateSkills() } = {}) {
  if (!sessionId) return "";
  const gate = loadGate(sessionId, stateDir);
  const missing = [...skillsFor(files, read, gates)].filter(([s]) => !gate.loaded.has(s) && !gate.denied.has(s));
  if (!missing.length) return "";
  for (const [s] of missing) gate.denied.add(s);
  try {
    saveGate(sessionId, gate, stateDir);
  } catch {
    return ""; // without the record the next commit would be refused again: do not refuse at all
  }
  const names = missing.map(([s]) => s);
  const them = names.length > 1 ? "them" : "it";
  return `XWiki skill gate — this commit touches ${missing.map(([s, p]) => `${p} (${s})`).join(", ")}; the rules for it are `
    + `in skill${names.length > 1 ? "s" : ""} ${names.join(", ")}, which this session has not loaded. Load ${them} with `
    + `your Skill tool, check the diff against ${them}, fix what breaks a rule, then commit again: this gate refuses `
    + "one commit per skill, the next one goes through.\n";
}

// ---- CLI (Claude Code PostToolUse on Skill, UserPromptSubmit): record the loads, never block --------
if (invokedDirectly(import.meta.url)) {
  try {
    const payload = JSON.parse(readFileSync(0, "utf8"));
    recordLoaded(payload?.session_id, loadedBy(payload));
  } catch { /* nothing recorded */ }
  process.exitCode = 0;
}
