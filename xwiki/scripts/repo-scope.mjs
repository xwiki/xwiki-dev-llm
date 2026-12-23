// Which repos this plugin's always-on context applies to: those whose `origin` or `upstream` remote
// is in the `xwiki` or `xwiki-contrib` GitHub org, or in an org the developer named in
// XWIKI_LLM_ORGS. Personal repos and non-git directories are out of scope. Shared by the
// SessionStart hook, the knowledge-base pointer hooks and their opencode wrapper, the commit diff
// check, the comment attribution guard and the Maven install check, so the rule is written down once.

import { execFileSync } from "node:child_process";

/**
 * The orgs in scope: the two upstream orgs, plus any the developer adds in XWIKI_LLM_ORGS (comma- or
 * whitespace-separated) — for a company or fork that follows the same conventions in its own org.
 */
export function scopedOrgs(env = process.env) {
  return ["xwiki", "xwiki-contrib", ...(env.XWIKI_LLM_ORGS || "").split(/[,\s]+/).filter(Boolean)];
}

/**
 * Whether a remote URL belongs to an org in scope. Names are taken literally (regex-escaped) and
 * matched case-insensitively, since GitHub org names are; SSH and HTTPS remotes both match.
 */
export function isScopedRemote(remote, env = process.env) {
  const pattern = scopedOrgs(env).map((org) => org.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return new RegExp(`github\\.com[:/](?:${pattern})/`, "i").test(String(remote || ""));
}

/** The URL of the named remote of the repo containing `dir`, or null when there is none. */
export function remoteUrl(dir, name) {
  try {
    return execFileSync("git", ["-C", dir, "remote", "get-url", name], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/**
 * The remote URL of `dir` (`origin` or `upstream`) that belongs to an org in scope, or null when
 * none matches. Checking `upstream` after `origin` covers external contributor forks (`origin`
 * pointing at a personal fork, `upstream` at `xwiki/*` or `xwiki-contrib/*`) without requiring the
 * contributor to add their personal account to `XWIKI_LLM_ORGS` (which would also match their
 * non-XWiki repos). Built-in orgs (`xwiki`, `xwiki-contrib`) are preferred over `XWIKI_LLM_ORGS`
 * so a contributor who still has their own account in `XWIKI_LLM_ORGS` gets the upstream `xwiki`
 * org rules on forks of `xwiki/*`.
 */
export function scopedRemote(dir, env = process.env) {
  const urls = ["origin", "upstream"].map((name) => remoteUrl(dir, name)).filter((url) => url !== null);
  return urls.find((url) => isScopedRemote(url, {}))
    ?? urls.find((url) => isScopedRemote(url, env))
    ?? null;
}

/** Whether `dir` is inside a repo in scope. */
export function isScopedRepo(dir, env = process.env) {
  return scopedRemote(dir, env) !== null;
}
