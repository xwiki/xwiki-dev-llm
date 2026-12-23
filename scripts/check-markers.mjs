// The marker of a stopgap KB rule: one a tool could check, kept only until the issue of its check is
// fixed. The weekly consolidation routine finds the rules to remove by it, so a marker in another form
// would keep its rule for ever. See xwiki/skills/xwiki-knowledge/references/automated-checks.md.

const LOOKS_LIKE_MARKER = /\(check:[^)\n]*\)?/gi;
const MARKER = /^\(check: [A-Z][A-Z0-9_]*-\d+\)$/;

/** Every text of `markdown` that looks like a stopgap marker but is not `(check: <issue key>)`. */
export const malformedMarkers = (markdown) => (markdown.match(LOOKS_LIKE_MARKER) ?? []).filter((m) => !MARKER.test(m));
