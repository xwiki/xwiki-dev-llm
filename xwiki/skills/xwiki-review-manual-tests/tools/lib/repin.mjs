/*
 * Re-pinning the GitHub links of a text to the batch's recorded commits (code-shas.txt).
 *
 * A rewritten issue keeps the links its earlier review pinned to an older commit, and the preview
 * rejects any link not pinned to the batch's commits. A link moves to the recorded commit when the line
 * it points at is still identical there, or to the one place the identical line (or block, for #La-Lb)
 * now is; anything else is reported, for a human to fix: a changed, ambiguous or deleted line is not
 * guessed. Reading the old commit needs its history in the checkout: a `--filter=blob:none` clone has it,
 * a shallow one does not.
 */

const LINK = /https:\/\/github\.com\/(xwiki|xwiki-contrib)\/([\w.-]+)\/blob\/([^/\s|\]]+)\/([^\s|\]#]+)(?:#L(\d+)(?:-L(\d+))?)?/g;

const short = sha => sha.slice(0, 11);

/** The start (1-based) of every place `block` appears in `lines`. */
function placesOf(lines, block) {
  const at = [];
  for (let i = 0; i + block.length <= lines.length; i++) {
    if (block.every((l, k) => lines[i + k] === l)) at.push(i + 1);
  }
  return at;
}

/**
 * The text with its GitHub links re-pinned to `shas` ({repo: sha}), and what could not be.
 * `readLines(repo, sha, path)` gives the file's lines at that commit, null when the file is not there,
 * and throws when the commit cannot be read.
 * @returns {{text: string, kept: number, moved: number, problems: string[]}}
 */
export function repinLinks(text, shas, readLines) {
  const problems = [];
  let kept = 0;
  let moved = 0;
  const out = String(text ?? '').replace(LINK, (match, org, repo, sha, rawPath, l1, l2) => {
    // A bare URL ending a sentence: the punctuation is not part of it.
    const path = l1 ? rawPath : rawPath.replace(/[.,;:)]+$/, '');
    const link = match.slice(0, match.length - (rawPath.length - path.length));
    const tail = match.slice(link.length);
    const to = shas[repo];
    if (to === sha) return match;
    if (!to) {
      problems.push(`${link}: no recorded commit for ${repo}: check it out in code/ and record it in code-shas.txt`);
      return match;
    }
    if (!/^[0-9a-f]{7,40}$/.test(sha)) {
      problems.push(`${link}: pinned to '${sha}', not a commit: find the line meant and pin it by hand`);
      return match;
    }
    const base = `https://github.com/${org}/${repo}/blob/${to}/${path}`;
    try {
      const now = readLines(repo, to, path);
      if (!now) {
        problems.push(`${link}: ${path} is not in ${repo} at ${short(to)} (moved or deleted): link its new location by hand`);
        return match;
      }
      if (!l1) {
        kept++;
        return base + tail;
      }
      const a = Number(l1);
      const b = l2 ? Number(l2) : a;
      const before = readLines(repo, sha, path);
      const block = before?.slice(a - 1, b) ?? [];
      if (!before || b < a || block.length !== b - a + 1) {
        problems.push(`${link}: lines ${a}-${b} are not in ${path} at ${short(sha)}`);
        return match;
      }
      const range = start => `#L${start}${l2 ? `-L${start + b - a}` : ''}`;
      if (block.every((l, k) => now[a - 1 + k] === l)) {
        kept++;
        return base + range(a);
      }
      const places = placesOf(now, block);
      if (places.length === 1) {
        moved++;
        return base + range(places[0]);
      }
      problems.push(`${link}: the line${l2 ? 's' : ''} pointed at ${places.length ? `appear${l2 ? '' : 's'} ${places.length} times` : 'changed'} at ${short(to)}: pin it by hand`);
    } catch (e) {
      problems.push(`${link}: ${e.message}`);
    }
    return match;
  });
  return { text: out, kept, moved, problems };
}
