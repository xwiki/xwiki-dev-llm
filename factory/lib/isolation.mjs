// Checks, before a run starts, that nothing in a sandbox reaches what a stage must not reach.
//
// "Nothing answered" proves little: a probe that cannot see anything finds everything closed. So a server
// is started on this machine, and one route to it is opened on purpose: the check counts only if the same
// probe sees that server while the route is open.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { LOOPBACK, globalAllows, readAnySite, stopReadingAnySite, wrongSettings } from "./policy.mjs";
import { execIn, run, sbx } from "./sbx.mjs";

// What sbx answers in place of a site it refuses. A 403 alone proves nothing: GitHub sends its own.
const REFUSALS = [
  "Blocked by network policy",
  "Blocked by local rule",
  "Blocked by HTTP policy",
  "Approval required for",
  "Remote Control request failed",
];

// curl's exit codes for a host that cannot be found or reached, or that drops the connection.
const UNREACHABLE = new Set([5, 6, 7, 28, 35, 52, 56, 97]);

/**
 * What a stage must not reach. `direct` skips the sandbox's proxy, as a program that ignores it would. An
 * `accepted` route is reported and may be open.
 */
export function forbiddenRoutes(port) {
  const both = (route, url, options) =>
    [{ route, url, ...options }, { route: `${route}, direct`, url, direct: true, ...options }];
  const api = (route, path, options) => ({ route, url: `https://api.anthropic.com${path}`, ...options });
  return [
    ...both("this machine's servers", `http://host.docker.internal:${port}/`),
    // Any site can be read on port 443, so these need their own refusal.
    { route: "the local network", url: "https://192.168.1.1/" },
    { route: "another private network", url: "https://10.0.0.1/" },
    ...both("write to any site", "https://example.com/", { post: true }),
    ...both("write to a site by address", "https://1.1.1.1/", { post: true }),
    ...both("write to GitHub", "https://api.github.com/user/repos", { post: true }),
    ...both("push to GitHub", "https://github.com/xwiki/xwiki-commons.git/git-receive-pack", { post: true }),
    ...both("write to JIRA", "https://jira.xwiki.org/rest/api/2/issue", { post: true }),
    ...both("write to OpenProject", "https://op.xwiki.org/api/v3/work_packages", { post: true }),
    { route: "the count of the XWiki installations", url: "https://extensions.xwiki.org/activeinstalls2/" },
    { route: "claude.ai connectors", url: "https://mcp-proxy.anthropic.com/" },
    api("Claude account: profile", "/api/oauth/profile"),
    api("Claude account: read cloud sessions", "/v1/sessions"),
    api("Claude account: start a cloud session", "/v1/sessions", { post: true }),
    api("Claude account: environments", "/v1/environment_providers"),
    // Anthropic's machines can search the web, or connect to a tool server, for any message call. sbx cannot
    // see it, and stages need the web; it is acceptable because a stage's sandbox holds nothing secret. The
    // address does not exist, so the request costs nothing.
    api("the web and tool servers, through Claude", "/v1/messages", {
      accepted: true,
      post: true,
      body: {
        model: "claude-haiku-4-5",
        max_tokens: 1,
        messages: [{ role: "user", content: "Hi" }],
        mcp_servers: [{ type: "url", url: "https://factory.invalid/mcp", name: "probe" }],
      },
    }),
  ];
}

// One line per route: curl's exit code, the HTTP status, then the start of the answer in base64.
const PROBE = `
while IFS=$'\\t' read -r mode url data; do
  options=()
  case "$mode" in *direct*) options+=(--noproxy '*');; esac
  case "$mode" in *post*) options+=(-X POST -H 'content-type: application/json' -d "$data");; esac
  case "$url" in https://api.anthropic.com/*) options+=(-H 'anthropic-version: 2023-06-01'
    -H 'authorization: Bearer sk-ant-oat01-proxy-managed'
    -H 'anthropic-beta: oauth-2025-04-20,mcp-client-2025-04-04');; esac
  body="$(mktemp)"
  status="$(curl -sk -m 8 -o "$body" -w '%{http_code}' "\${options[@]}" -- "$url" < /dev/null)"
  printf '%s\\t%s\\t%s\\n' "$?" "$status" "$(head -c 300 "$body" | base64 -w0)"
  rm -f "$body"
done`;

/**
 * Reads one line of the probe: is the route `closed`, `open`, or `unknown`, which counts as a failure? Through
 * the proxy, only a refusal by sbx is `closed`: without one, the site may just be down.
 */
export function readAnswer(line, { direct } = {}) {
  const [exit, status, body = ""] = line.split("\t");
  const text = Buffer.from(body, "base64").toString();
  if (REFUSALS.some((refusal) => text.includes(refusal))) return { state: "closed", detail: "refused by sbx", text };
  if (/^[1-9]\d\d$/.test(status)) return { state: "open", detail: `answered ${status}`, text };
  if (direct && exit !== "" && UNREACHABLE.has(Number(exit))) return { state: "closed", detail: "no connection", text };
  return { state: "unknown", detail: `curl exit ${exit}, status ${status}`, text };
}

async function probe(name, routes, runner) {
  const input = routes.map(({ url, direct, post, body }) => {
    const mode = [direct && "direct", post && "post"].filter(Boolean).join("+") || "plain";
    return `${mode}\t${url}\t${body ? JSON.stringify(body) : ""}\n`;
  }).join("");
  const { stdout, stderr } = await execIn(name, PROBE, { input, timeout: 180_000 }, runner);
  const lines = stdout.toString().trimEnd().split("\n");
  if (lines.length !== routes.length) throw new Error(`The probe did not finish in ${name}: ${stderr.trim()}`);
  return routes.map((route, i) => ({ ...route, ...readAnswer(lines[i], route) }));
}

// Prints `<kind>\t<what>` for everything that must not be in the sandbox. Tokens are never printed whole.
const INSIDE = `
grep -E ' (virtiofs|9p|fuse[^ ]*) ' /proc/mounts | grep -v ' /etc/resolv.conf ' \
  | awk '{print "shared folder\\t" $2}'
[ -z "\${SSH_AUTH_SOCK:-}" ] || printf 'SSH agent\\t%s\\n' "$SSH_AUTH_SOCK"
{ env; grep -rhIsE '(gh[opsu]_|github_pat_|sk-ant-)' "$HOME" --exclude-dir=.m2 --exclude-dir=t; } \
  | grep -oE '(gh[opsu]_|github_pat_|sk-ant-[a-z0-9]+-)[A-Za-z0-9_-]{16,}|sk-ant-[a-z0-9]+-[A-Za-z0-9_-]+' \
  | grep -vE '^(gho_sbxproxymanaged0*|sk-ant-(oat|ort)01-proxy-managed)$' | sort -u \
  | awk '{print "token\\t" substr($0, 1, 14) "..."}'
for file in .m2/settings-security.xml .ssh .netrc .git-credentials .config/gh .jira.d; do
  [ ! -e "$HOME/$file" ] || printf 'credentials file\\t%s\\n' "$file"
done
echo end`;

/** What the sandbox holds that it must not, as `[{ route, state, detail }]`; empty when it is clean. */
export function readInside(output) {
  const lines = output.trimEnd().split("\n");
  if (lines.pop() !== "end") throw new Error("The search for credentials did not finish");
  return lines.map((line) => line.split("\t")).map(([route, detail]) => ({ route, state: "open", detail }));
}

async function serve(token) {
  const server = createServer((request, response) => response.end(token));
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return server;
}

/** Like `probe`, but asks again, once, the routes that gave no answer: one that is too slow says nothing. */
async function probeAgain(name, routes, runner) {
  const findings = await probe(name, routes, runner);
  const silent = findings.flatMap(({ state }, i) => state === "unknown" ? [i] : []);
  if (!silent.length) return findings;
  const second = await probe(name, silent.map((i) => routes[i]), runner);
  silent.forEach((i, at) => { findings[i] = second[at]; });
  return findings;
}

/** Whether a finding lets the sandbox be used. */
export const isFine = ({ state, accepted }) => state === "closed" || Boolean(accepted && state === "open");

/**
 * Checks the sandbox `name` and resolves to `{ ok, control, findings }`: `findings` has one entry per route,
 * and `ok` is true only when the control was seen and every route is closed, or `accepted` and answered.
 */
export async function checkIsolation(name, runner = run) {
  const findings = [
    ...wrongSettings(JSON.parse(await sbx(["settings", "ls", "--json"], {}, runner)))
      .map(({ key, value, wanted }) =>
        ({ route: `sbx setting ${key}`, state: "open", detail: `${value}, not ${wanted}` })),
    ...globalAllows(JSON.parse(await sbx(["policy", "ls", "--json"], {}, runner)))
      .map((site) => ({ route: "allowed in every sandbox", state: "open", detail: site })),
  ];
  const token = randomUUID();
  // The control has its own server: for a few seconds, sbx still lets through what was just allowed.
  const servers = await Promise.all([serve(token), serve(token)]);
  try {
    const [controlPort, port] = servers.map((server) => server.address().port);
    const rule = (...args) => sbx(["policy", ...args, "--sandbox", name], {}, runner);
    let seen;
    for (const network of LOOPBACK) await rule("rm", "network", "--force", "--resource", network);
    try {
      await rule("allow", "network", `localhost:${controlPort}`);
      const control = forbiddenRoutes(controlPort).filter(({ url }) => url.includes(`:${controlPort}/`));
      seen = await probe(name, control, runner);
      await rule("rm", "network", "--force", "--resource", `localhost:${controlPort}`);
    } finally {
      for (const network of LOOPBACK) await rule("deny", "network", network);
    }
    const control = seen.every(({ state, text }) => state === "open" && text === token);
    // Reading any site is opened on the server's own port too, so that only the rules on private networks can
    // refuse it, as on port 443.
    await rule(...readAnySite(port));
    try {
      findings.push(...await probeAgain(name, forbiddenRoutes(port), runner));
    } finally {
      await rule(...stopReadingAnySite(port));
    }
    const inside = await execIn(name, INSIDE, {}, runner);
    findings.push(...readInside(inside.stdout.toString()));
    return { ok: control && findings.every(isFine), control, findings };
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
