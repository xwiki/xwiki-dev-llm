// What a stage's sandbox can reach, and the `sbx` settings the factory relies on.

/** Where the builds download from. */
export const MAVEN_SITES = ["nexus.xwiki.org:443", "repo.maven.apache.org:443", "repo1.maven.org:443"];

/** Public sites a stage can read to solve a problem or check a fact. Only GET and HEAD requests pass. */
export const READABLE_SITES = [
  "www.xwiki.org:443",
  "dev.xwiki.org:443",
  "extensions.xwiki.org:443",
  "contrib.xwiki.org:443",
  "forum.xwiki.org:443",
  "jira.xwiki.org:443",
  "github.com:443",
  "raw.githubusercontent.com:443",
];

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

/** The `sbx policy` arguments that lock the sandbox `name`, in the order to apply them. */
export function policyCommands(name) {
  const rule = (decision, ...rest) => ["policy", decision, "network", ...rest, "--sandbox", name];
  return [
    ...UNWANTED_SITES.map((site) => rule("deny", site)),
    rule("deny", CLAUDE_API, "--method", "GET,HEAD,PUT,PATCH,DELETE,OPTIONS", "--path", "/**"),
    ...ACCOUNT_PATHS.flatMap((path) => [path, `${path}/**`])
      .map((path) => rule("deny", CLAUDE_API, "--method", "POST", "--path", path)),
    ...MAVEN_SITES.map((site) => rule("allow", site)),
    ...READABLE_SITES.map((site) => rule("allow", site, "--method", "GET,HEAD", "--path", "/**")),
  ];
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
