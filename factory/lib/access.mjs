// The requests sbx refused to a stage, and what the operator lets through. sbx records them outside the
// sandbox, so a stage can neither hide nor invent one.
import { isIP } from "node:net";
import { sbx } from "./sbx.mjs";

// An issue with hidden instructions could make a stage ask for these, so the operator is never asked: this
// machine, its networks and Claude's own sites. A public name for a private address is still denied by the
// sandbox's own rules, which win over anything allowed here.
const NEVER = ["localhost", "docker.internal", "anthropic.com", "claude.ai", "claude.com", "claudeusercontent.com"];

// Requests that Chrome and Claude Code make by themselves, whatever the task.
const NOISE = ["google.com", "googleapis.com", "gvt1.com", "datadoghq.com"];

// An XWiki that runs tells xwiki.org that it exists: one made for a test must not be counted among the real ones.
const PING = /^extensions\.xwiki\.org:443 \/activeinstalls/;

const within = (host, domains) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

/** Is it `never` offered, `noise`, or something to `ask` about? An address given as a number is never offered. */
export function classify(site) {
  const host = site.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host) || within(host, NEVER) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return "never";
  return within(host, NOISE) ? "noise" : "ask";
}

/**
 * Groups sbx's pending approvals for the sandbox `name` by site, as `[{ site, kind, methods, requests }]`.
 * `methods` is empty for a connection sbx could not read as HTTP. `requests` counts the different requests:
 * sbx records a repeated one once.
 */
export function groupRefusals(approvals, name) {
  const sites = new Map();
  for (const { sandbox_name: sandbox, title, detail } of approvals) {
    if (sandbox !== name) continue;
    const field = (label) => new RegExp(`^${label}: (.*)$`, "m").exec(detail)?.[1].trim();
    const site = (field("Target scope") ?? title).toLowerCase();
    const path = field("Path");
    const isPing = PING.test(`${site} ${path}`);
    // On its own: the operator is asked about the other requests to its site, without it.
    const key = isPing ? `${site} ping` : site;
    const entry = sites.get(key)
      ?? { site, kind: isPing ? "noise" : classify(site), methods: [], paths: [], requests: 0 };
    const method = field("Method");
    if (method && !entry.methods.includes(method)) entry.methods.push(method);
    if (path && !entry.paths.includes(path)) entry.paths.push(path);
    entry.requests += 1;
    sites.set(key, entry);
  }
  return [...sites.values()];
}

const pending = async (runner) => JSON.parse(await sbx(["policy", "approval", "ls", "--json"], {}, runner)) ?? [];

/** Takes the refused requests of the sandbox `name`: each is returned once, and again if it is refused again. */
export async function takeRefusals(name, runner) {
  const approvals = (await pending(runner)).filter((approval) => approval.sandbox_name === name);
  for (const { id } of approvals) {
    await sbx(["policy", "approval", "respond", id, "--option", "dismiss"], {}, runner);
  }
  return groupRefusals(approvals, name);
}

const METHOD = /^[A-Z]+$/;

/** Opens `site` in the sandbox `name`, for the methods that were refused only. */
export async function allowAccess(name, { site, methods }, runner) {
  if (classify(site) !== "ask" || !/:\d+$/.test(site)) throw new Error(`${site} cannot be opened`);
  if (!methods.every((method) => METHOD.test(method))) throw new Error(`Not HTTP methods: ${methods}`);
  const limit = methods.length > 0 ? ["--method", methods.join(","), "--path", "/**"] : [];
  await sbx(["policy", "allow", "network", site, ...limit, "--sandbox", name], {}, runner);
}

/** Adds `access` to a list of allowed or refused entries, merging the methods of a site already there. */
export function addAccess(list, { site, methods }) {
  const same = list.find((entry) => entry.site === site && (entry.methods.length > 0) === (methods.length > 0));
  if (!same) return [...list, { site, methods }];
  return list.map((entry) => entry === same
    ? { site, methods: [...new Set([...entry.methods, ...methods])].sort() } : entry);
}

/** Does the list already hold an answer for every method of this request? */
export function covers(list, { site, methods }) {
  const all = (known) => known.length === 0
    || (methods.length > 0 && methods.every((method) => known.includes(method)));
  return list.some((entry) => entry.site === site && all(entry.methods));
}
