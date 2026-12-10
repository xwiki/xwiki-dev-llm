// The logic of the release readiness check, past the network: version arithmetic, the join between
// what a branch carries and what JIRA says, and the JIRA-to-Matrix name match. Pure, so it is pinned
// by tests/xs-release/ with the cases a release manager met.

export const PROJECTS = ['XCOMMONS', 'XRENDERING', 'XWIKI'];
export const REPOS = ['xwiki-commons', 'xwiki-rendering', 'xwiki-platform'];
const KEY = /\b(?:XCOMMONS|XRENDERING|XWIKI)-\d+\b/g;

/** `18.10.1`, `18.10.0`, `18.10.0-rc-1`: the JIRA form of a version, the one the plan form takes. */
export function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-rc-(\d+))?$/.exec(version);
  if (!match) throw new Error(`Not an XWiki Standard version in JIRA form: [${version}]`);
  const [major, minor, patch, rc] = match.slice(1).map(part => (part == null ? null : Number(part)));
  const kind = rc != null ? 'rc' : patch === 0 ? 'final' : 'bugfix';
  return { version, major, minor, patch, rc, kind };
}

/** The plan and release notes pages' spelling: `18.10.0RC1`. */
export const shortVersion = version => version.replace(/-rc-(\d+)$/, 'RC$1');

/** Numeric order of two JIRA versions, an RC before its final. */
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (const field of ['major', 'minor', 'patch']) if (x[field] !== y[field]) return x[field] - y[field];
  return (x.rc ?? Infinity) - (y.rc ?? Infinity);
}

/**
 * What the release ships, as a git range per repo: from the previous release of the same line to
 * the stable branch. An RC is built from the branch created the Wednesday before, so what it ships
 * is the whole cycle, from the previous stable branch — not what was cherry-picked after the branch.
 *
 * @returns {{base: string|null, head: string, next: string, previous: string|null}} `base` is a
 *   tag name without its repo prefix (`18.10.0`) or a branch (`stable-18.9.x`); null when it cannot
 *   be derived (the RC of a new major), so the caller must be told to pass it.
 */
export function releaseRange(version) {
  const v = parseVersion(version);
  const head = `stable-${v.major}.${v.minor}.x`;
  if (v.kind === 'bugfix') {
    const previous = `${v.major}.${v.minor}.${v.patch - 1}`;
    return { base: previous, head, previous, next: `${v.major}.${v.minor}.${v.patch + 1}` };
  }
  if (v.kind === 'final') {
    const previous = `${v.major}.${v.minor}.0-rc-1`;
    return { base: previous, head, previous, next: `${v.major}.${v.minor}.1` };
  }
  const base = v.minor > 0 ? `stable-${v.major}.${v.minor - 1}.x` : null;
  return { base, head, previous: null, next: `${v.major}.${v.minor}.0` };
}

/** A base that is a version is a tag, named after the repo: `xwiki-platform-18.10.0`. */
export const refOf = (repo, base) => (/^\d/.test(base) ? `${repo}-${base}` : base);

/** The issue keys a text names. */
export const keysIn = message => [...new Set(String(message).match(KEY) || [])];

/**
 * The issues a range of commits ships — the keys of their summary lines — apart from the ones their
 * bodies only mention ("follow-up of XWIKI-…", a cherry-picked parent): an issue named in a body
 * only is not shipped by that commit, and reporting it as missing from the release notes is the
 * false positive that made the check by hand slow.
 */
export function shippedKeys(messages) {
  const shipped = new Set();
  const mentioned = new Set();
  for (const message of messages) {
    const [summary, ...body] = String(message).split('\n');
    for (const key of keysIn(summary)) shipped.add(key);
    for (const key of keysIn(body.join('\n'))) mentioned.add(key);
  }
  for (const key of shipped) mentioned.delete(key);
  return { shipped, mentioned };
}

/**
 * The release's compatibility baseline: the newest released final version below the one released.
 * Bugfix releases of the previous cycle count, so this is not simply "the previous minor".
 */
export function expectedCompatibilityVersion(released, version) {
  return released
    .filter(name => /^\d+\.\d+\.\d+$/.test(name) && compareVersions(name, version) < 0)
    .sort(compareVersions).at(-1) || null;
}

const isSecurity = issue => !!issue.security || (issue.labels || []).includes('security');
const isClosed = issue => issue.status === 'Closed' || issue.status === 'Resolved';

/**
 * The join this check exists for. Each issue is `{key, status, priority, assignee, fixVersions,
 * labels, security, summary}`; `inRange` is the set of keys the release's commits name.
 *
 * - `committedNotClosed`: shipping, but not closed — absent from the release notes.
 * - `committedWrongVersion`: closed, shipping, but without the version — absent too.
 * - `toMove`: open for the version with nothing on the branch: finished by release day, or moved.
 */
export function classify({ version, forVersion, rangeIssues, inRange }) {
  const committedNotClosed = [];
  const committedWrongVersion = [];
  for (const issue of rangeIssues) {
    if (!isClosed(issue)) committedNotClosed.push(issue);
    else if (!issue.fixVersions.includes(version)) committedWrongVersion.push(issue);
  }
  const toMove = forVersion.filter(issue => !isClosed(issue) && !inRange.has(issue.key));
  return {
    committedNotClosed, committedWrongVersion, toMove,
    blockers: forVersion.filter(issue => !isClosed(issue) && issue.priority === 'Blocker'),
    security: {
      closed: forVersion.filter(issue => isSecurity(issue) && isClosed(issue)).length,
      open: forVersion.filter(issue => isSecurity(issue) && !isClosed(issue))
    }
  };
}

/** What a room or a report may say about an issue: a security issue's title stays in JIRA. */
export const titleOf = issue => (isSecurity(issue) ? '(restricted)' : issue.summary);

/** `{assignee: [issue]}`, assignees in the order of their issue count, unassigned last. */
export function byAssignee(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const who = issue.assignee || null;
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who).push(issue);
  }
  return [...groups.entries()].sort(([a, x], [b, y]) => (a === null) - (b === null) || y.length - x.length);
}

const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * The Matrix account of a JIRA user, among the room's members — or null, and then the release
 * manager writes the mention. JIRA and Matrix names agree on nothing: `MichaelHamann` is
 * `@mhamann`, "Charpentier Lucas" is "Lucas Charpentier", so this tries the login, the full display
 * name in either order, then a first name with a matching last initial or last name, and gives up
 * on any ambiguity: a wrong mention notifies a stranger.
 *
 * @param {{name: string, displayName: string}} user the JIRA user
 * @param {{userId: string, displayName: string}[]} members the room's joined members
 */
export function matrixUserOf(user, members) {
  const localpart = member => fold(member.userId.replace(/^@/, '').split(':')[0]);
  const tries = [
    member => localpart(member) === fold(user.name),
    member => fold(member.displayName) === fold(user.displayName),
    // JIRA writes some names last name first: "Charpentier Lucas".
    member => {
      const words = text => fold(text).split(/\s+/).sort().join(' ');
      return fold(user.displayName).includes(' ') && words(member.displayName) === words(user.displayName);
    },
    member => {
      const [first, ...rest] = fold(user.displayName).split(/\s+/);
      const last = rest.join(' ').replace(/\.$/, '');
      const [mFirst, ...mRest] = fold(member.displayName).split(/\s+/);
      const mLast = mRest.join(' ');
      if (!first || first !== mFirst) return false;
      return !last ? !mLast : last.length === 1 ? mLast.startsWith(last) : mLast === last;
    }
  ];
  for (const test of tries) {
    const hits = members.filter(test);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return null;
  }
  return null;
}

/** A Matrix mention that notifies: Element turns the link into a pill. */
export const mention = member => `[${member.displayName}](https://matrix.to/#/${member.userId})`;

/**
 * Whether CI says the branch is releasable: the last *finished* build of every job of the release
 * train is green and ran the branch's tip. A build still running is reported, never judged: its
 * results cover only the modules done so far (xwiki-release-test-triage reads them the same way).
 * An ABORTED build is no verdict either: Environment Tests aborts every night the platform job has
 * not rebuilt since its last run.
 *
 * Environment Tests is not started on push but by a nightly timer, and only when the platform job
 * built after its last run: behind the tip with nothing building, it is waiting for that night
 * (`nextNight`), not stuck — provided the platform job has built since.
 *
 * @param {{label: string, builds: {number, result, building, timestamp, failCount, totalCount}[],
 *   behind: number|null}[]} jobs newest build first; `behind` counts the branch commits the last
 *   finished build did not run.
 */
export function ciState(jobs) {
  const platform = jobs.find(job => job.label === 'xwiki-platform');
  const rows = jobs.map(({ label, builds, behind }) => {
    const finished = builds.find(build => !build.building && build.result && build.result !== 'ABORTED') || null;
    const running = builds.find(build => build.building) || null;
    const state = !finished ? 'none' : finished.result !== 'SUCCESS' ? 'red' : behind ? 'behind' : 'green';
    const row = { label, finished, running, behind, state };
    if (label === 'env-tests' && state === 'behind' && !running) {
      const last = builds.find(build => !build.building)?.timestamp ?? 0;
      row.nextNight = (platform?.builds[0]?.timestamp ?? 0) > last;
    }
    return row;
  });
  return { ready: rows.length > 0 && rows.every(row => row.state === 'green'), jobs: rows };
}
