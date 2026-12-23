// What this repository states in several places, and must state the same way in each: the MCP servers of the
// three hosts, the environment variables in docs/setup.md, the KB sections the benchmark questions name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildIndex } from '../../xwiki/scripts/kb-search.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

/** JSONC without its comments: a `//` inside a string (a URL) is kept. */
const parseJsonc = (text) => JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? ''));

/** Each server's URL, or the script a local one runs: what must not differ, whatever the host's format. */
const targets = (servers) => Object.fromEntries(Object.entries(servers).map(([name, server]) =>
  [name, server.url ?? [server.command, server.args].flat(2).join(' ').match(/[\w-]+\.mjs/)?.[0]]));

test('the three hosts declare the same MCP servers', () => {
  const claude = targets(JSON.parse(read('xwiki/.mcp.json')).mcpServers);
  assert.ok(Object.keys(claude).length > 0 && Object.values(claude).every(Boolean), JSON.stringify(claude));
  assert.deepEqual(targets(JSON.parse(read('kimi.plugin.json')).mcpServers), claude, 'kimi.plugin.json');
  assert.deepEqual(targets(parseJsonc(read('opencode.jsonc')).mcp), claude, 'opencode.jsonc');
});

// Set by the host, the operating system, GitHub or gh: nobody configures them for the plugin.
const HOST_VARIABLES = /^(CLAUDE_(PLUGIN_ROOT|PROJECT_DIR|CONFIG_DIR)|KIMI_PLUGIN_ROOT|XDG_STATE_HOME|LOCALAPPDATA|GH_TOKEN|GITHUB_(TOKEN|EVENT_NAME|EVENT_PATH|REPOSITORY))$/;
// Set by the workflow that runs the script, `.github/workflows/routine-mention.yml`.
const WORKFLOW_VARIABLES = /^(BOT|ROUTINE_ID|ROUTINE_TOKEN)$/;
// Set by the skill whose tools read them, which says so in its SKILL.md.
const SKILL_VARIABLES = /^(BFD_RESULTS_DIR|AB_SESSION|SHOTS)$/;

test('every environment variable a shipped script reads is in docs/setup.md', () => {
  const setup = read('docs/setup.md');
  const documented = new Set([...setup.matchAll(/`([A-Z][A-Z0-9_]+)[`=]/g)].map((m) => m[1]));
  const missing = [];
  for (const file of readdirSync(join(ROOT, 'xwiki'), { recursive: true })) {
    if (!/\.(mjs|js|py)$/.test(file) || /(^|[\\/])tests[\\/]/.test(file)) continue;
    const reads = read(join('xwiki', file)).matchAll(
      /(?:\benv(?:\.|\[['"])|os\.environ(?:\.get\(|\[)['"]|os\.getenv\(['"])([A-Z][A-Z0-9_]*)/g);
    for (const [, name] of reads) {
      if (!documented.has(name)
        && ![HOST_VARIABLES, WORKFLOW_VARIABLES, SKILL_VARIABLES].some((known) => known.test(name))) {
        missing.push(`${name} (${file})`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('the gold section of every group (a) benchmark question exists in the KB', () => {
  const sections = new Set(buildIndex(join(ROOT, 'xwiki', 'kb')).sections.map((s) => `${s.file}#${s.section}`));
  const gold = JSON.parse(read('eval/questions/a.json')).map((q) => `${q.id}: ${q.gold.file}#${q.gold.section}`);
  assert.deepEqual(gold.filter((g) => !sections.has(g.replace(/^\w+: /, ''))), [], 'a KB heading was renamed: update the question');
});
