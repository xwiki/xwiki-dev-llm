// What a stage's sandbox can reach, and the `sbx` settings the factory relies on.

/**
 * Where the builds download from. The snapshots of XWiki are only on nexus-snapshots.xwiki.org, and the test framework
 * of XWiki 16.10 and later downloads everything from there.
 */
export const MAVEN_SITES = ["nexus.xwiki.org:443", "nexus-snapshots.xwiki.org:443", "repo.maven.apache.org:443",
  "repo1.maven.org:443"];

/** Where the modules made with Node.js download their packages from. Read only, so that none can be published. */
export const NPM_SITE = "registry.npmjs.org:443";

const READ_ONLY = ["--method", "GET,HEAD", "--path", "/**"];

/** The `sbx policy` arguments to read any site on `port`: research needs that. Only GET and HEAD pass. */
export const readAnySite = (port) => ["allow", "network", `**:${port}`, ...READ_ONLY];

/** What `git clone` sends to read a public repository. A push uses another address, `git-receive-pack`. */
const CLONE = ["github.com:443", "--method", "POST", "--path", "/*/*/git-upload-pack"];

/** The `sbx policy` arguments that take back readAnySite(). */
export const stopReadingAnySite = (port) =>
  ["rm", "network", "--force", "--resource", `**:${port}`, ...READ_ONLY];

/**
 * This machine and the networks it is on, which "any site" includes: without these rules a stage could read the
 * operator's local servers and home router. They also cover a public name that resolves to such an address.
 */
export const PRIVATE_NETWORKS = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
];

/** The private networks that hold this machine's own servers. */
export const LOOPBACK = PRIVATE_NETWORKS.filter((network) => ["127.0.0.0/8", "::1/128"].includes(network));

export const CLAUDE_API = "api.anthropic.com:443";

// Docker's Claude setup allows these sites and its rules cannot be removed, so they are denied on top. The
// first serves the operator's claude.ai connectors: mail, documents and so on.
const UNWANTED_SITES = [
  "mcp-proxy.anthropic.com:443",
  "bridge.claudeusercontent.com:443",
  "claude.com:443",
  "downloads.claude.ai:443",
  "deb.debian.org:80",
  "dhi.io:80",
];

// Any program in the sandbox can use the operator's Claude login on the API. A stage only needs to send
// messages, which are POST requests; these paths reach the rest of the account. Starting a cloud session,
// for one, would give a stage the operator's GitHub access.
const ACCOUNT_PATHS = [
  "/api",
  "/v1/sessions",
  "/v1/code",
  "/v1/environments",
  "/v1/environment_providers",
  "/v1/files",
  "/v1/agents",
  "/v1/skills",
  "/v1/mcp",
  "/v1/organizations",
  "/v1/oauth",
  "/v1/messages/batches",
];

// Where an XWiki that runs tells xwiki.org that it is installed. One made for a test must not be counted, even when
// the operator opens the rest of the site.
const PING = ["/activeinstalls", "/activeinstalls2"].map((path) =>
  ["extensions.xwiki.org:443", "--method", "ANY", "--path", `${path}/**`]);

/**
 * The `sbx policy` arguments that lock the sandbox `name`, in the order to apply them. `web` lets it read any site: a
 * sandbox that runs tests does without, since `sbx` then cuts the direct connections their containers make.
 */
export function policyCommands(name, { web = true } = {}) {
  const rule = (decision, ...rest) => ["policy", decision, "network", ...rest, "--sandbox", name];
  return [
    ...PRIVATE_NETWORKS.map((network) => rule("deny", network)),
    ...UNWANTED_SITES.map((site) => rule("deny", site)),
    rule("deny", CLAUDE_API, "--method", "GET,HEAD,PUT,PATCH,DELETE,OPTIONS", "--path", "/**"),
    ...ACCOUNT_PATHS.flatMap((path) => [path, `${path}/**`])
      .map((path) => rule("deny", CLAUDE_API, "--method", "POST", "--path", path)),
    ...PING.map((ping) => rule("deny", ...ping)),
    ...MAVEN_SITES.map((site) => rule("allow", site)),
    rule("allow", NPM_SITE, ...READ_ONLY),
    ...web ? [["policy", ...readAnySite(443), "--sandbox", name], rule("allow", ...CLONE)] : [],
  ];
}

/** The addresses of the pull requests that a run opened: its own, then those of its backports and corrections. */
export const pullRequestsOf = ({ publish, after }) =>
  [publish?.url, ...(after?.followUps ?? []).map(({ url }) => url)].filter(Boolean);

/**
 * The `sbx policy` arguments that hide the pull request at `url` from the sandbox `name`: anyone can comment there, and
 * the operator decides which comments a stage gets. The repository's other pull requests stay readable.
 */
export function hidePullRequest(name, url) {
  const [, repository, number] = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(url) ?? [];
  if (!repository) throw new Error(`Not a pull request: ${url}`);
  const api = `/repos/${repository}`;
  const paths = [
    ...["pull", "issues"].map((kind) => ["github.com:443", `/${repository}/${kind}/${number}`]),
    ...["pulls", "issues"].map((kind) => ["api.github.com:443", `${api}/${kind}/${number}`]),
    ...["pulls", "issues"].map((kind) => ["api.github.com:443", `${api}/${kind}/comments`]),
  ];
  // The same pages, by the repository's number instead of its name.
  paths.push(["api.github.com:443", "/repositories"]);
  return paths.flatMap(([site, path]) => [path, `${path}/**`].map((one) =>
    ["policy", "deny", "network", site, "--method", "GET,HEAD", "--path", one, "--sandbox", name]));
}

/** `sbx` settings, common to every sandbox of the machine, that would open a way out if left on. */
export const REQUIRED_SETTINGS = {
  "ssh.agentForwardingEnabled": "false",
  "browser.enabled": "false",
  "claude.chrome": "false",
  "claude.remoteControl": "false",
  "clipboard.textCopy": "false",
  "clipboard.textPaste": "false",
  "clipboard.imagePaste": "false",
};

/** The settings whose value is not the required one, as `[{ key, value, wanted }]`; a missing one counts. */
export function wrongSettings(settings) {
  const values = new Map(settings.map(({ key, value }) => [key, String(value)]));
  return Object.entries(REQUIRED_SETTINGS)
    .filter(([key, wanted]) => values.get(key) !== wanted)
    .map(([key, wanted]) => ({ key, value: values.get(key), wanted }));
}

/**
 * What the machine's own network rules allow in every sandbox, from `sbx policy ls --json`. A site opened
 * there for other work would also be open to a stage.
 */
export function globalAllows({ rules }) {
  return rules
    .filter((rule) => rule.scope === "global" && rule.decision === "allow"
      && !rule.resource_type.startsWith("filesystem"))
    .flatMap((rule) => rule.resources);
}
