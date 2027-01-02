// A run on a vulnerability that is not public: a confidential issue, or a run that found one on its way. It works as
// any other, but nothing of it goes out: its sessions have no web, and what others could read of it is refused here.
import { oneLine } from "./text.mjs";

/** What a run does outside that everyone can read, or that asks someone. */
export const PUBLISHES = ["sendPullRequest", "mergePullRequest", "pushCommit", "sendReply", "sendPost", "postProposal",
  "postText", "postReview", "approvePull", "describePull", "askReview"];

/** What can change in a public issue without a word on what the run found. */
export const TELLS_NOTHING = ["assignee", "fix", "resolution"];

/** Whether nobody else may know of the run: the operator said so, or a stage found it and they did not answer yet. */
export const isSecret = ({ secret, openly, stages = {} }) => !openly && Boolean(secret
  || Object.values(stages).some(({ isVulnerability, result }) => isVulnerability && !result));

/** Whether a security problem is no reason to stop: the run is private, or the operator said that anyone may know. */
export const mayBeSecurity = ({ secret, openly }) => Boolean(secret || openly);

/** The title of the run where someone else can see the screen, such as on the board. */
export const titleOf = (data) => isSecret(data) ? "🔒 Private work" : data.title;

/** Why the run cannot go on privately; undefined when it can. */
export function notPrivately({ taken, small, publish, noSecurity }) {
  if (publish?.url || taken) return "Its pull request is public already.";
  if (noSecurity) return noSecurity;
  return small ? "It has no issue to make confidential." : undefined;
}

/**
 * Has the run go on privately, from the time `at`. `restricted` is true when its issue is confidential itself: only
 * then can the factory write there what it found.
 */
export function goPrivately(data, { at, restricted = false }) {
  data.secret = { at: new Date(at).toISOString(), restricted };
  data.raised = [...data.raised ?? [], { kinds: ["security"], why: "It is about a vulnerability that is not public." }];
}

/**
 * Has the run that starts again stay as private as the one it replaces, `before`. One that stopped at a vulnerability
 * before the operator chose is private too, unless it cannot be: it then stops again when a stage finds it.
 */
export function stayPrivate(data, before, { at }) {
  if (!isSecret(before) || (!before.secret && notPrivately(before))) return;
  goPrivately(data, { at, restricted: before.secret?.restricted });
  const issue = secretKey(before);
  if (issue && !data.secret.restricted) data.secret.issue = issue;
}

/** Why a run stops at a vulnerability. */
export const IS_SECRET = "It is about a security problem in code that people already use. A public pull request would "
  + "tell everyone of it before a release has the fix, so the factory opens none.";

/** What the operator asks with one click, for a vulnerability that has no confidential issue yet. */
export const PREPARE_SECRET_ISSUE = "Prepare in `issues` the confidential issue of this vulnerability, for the project "
  + "of this issue. Say who can do what, on which versions and under which conditions, the steps to see it, and its "
  + "CVSS vector and score, as the knowledge base and the skills of the `xwiki-security` plugin say. Say in your reply "
  + "what was seen in a running XWiki, and what was only read in the code.";

/** Whether `target`, a repository or its address, is the temporary private fork of an advisory of `repository`. */
export function isPrivateFork(target, repository) {
  const name = (target ?? "").replace(/^https:\/\/github\.com\/(.+)\.git$/, "$1");
  return name.startsWith(`${repository}-ghsa-`) && /^(-[a-z\d]{4}){3}$/.test(name.slice(`${repository}-ghsa`.length));
}

/**
 * The key of the confidential issue of the vulnerability; undefined when there is none. The run can have created public
 * ones before it was private.
 */
export const secretKey = ({ key, secret, talk }) => secret?.restricted ? key
  : secret?.issue ?? talk?.created?.find(({ confidential }) => confidential)?.key;

const refused = (what) => async () => {
  throw new Error(`This run is private: ${what}`);
};

/** The same `outside`, which lets nothing out of the run on a vulnerability. */
export function asSecret(data, outside) {
  const { key: own, secret } = data;
  const inSecret = (key) => key === own && Boolean(secret?.restricted);
  const isOwnFork = (target) => isPrivateFork(target, data.repository);
  const nothing = refused("the factory publishes nothing.");
  return { ...outside, ...Object.fromEntries(PUBLISHES.map((name) => [name, nothing])),
    // What goes to the private fork of an advisory stays private: each says all of where it goes.
    sendPullRequest: async (what = {}) => isOwnFork(what.repository) && isOwnFork(what.remote)
      ? outside.sendPullRequest(what) : nothing(),
    pushCommit: async (what = {}) => isOwnFork(what.remote) ? outside.pushCommit(what) : nothing(),
    // A commit on a public branch: the operator read its message, which must not have the title that nobody can read.
    land: async (what) => secret?.restricted && what.message.toLowerCase().includes(oneLine(data.title).toLowerCase())
      ? refused("the message of this commit has the title of its issue.")() : outside.land(what),
    /** Nobody but those who know of it writes about it. */
    readRemarks: async () => [],
    linkAdvisory: async (key, url) => key === secretKey(data) ? outside.linkAdvisory(key, url)
      : refused(`${key} is public, and nothing is written there.`)(),
    /** No site can be opened to its sessions. */
    isPrivate: true,
    prepare: (name, options) => outside.prepare(name, { ...options, web: false, security: options.plugin !== false }),
    allowAccess: async () => {},
    // Anthropic's servers do the searches, and would send the words of a search out.
    runSession: (name, asked) => outside.runSession(name,
      { ...asked, tools: asked.tools.filter((tool) => tool !== "WebSearch") }),
    readIssue: async (key) => {
      const issue = await outside.readPrivately(key);
      // What a public run stops at is what this one is for.
      return issue && { ...issue, restricted: false };
    },
    createIssue: (project, issue) => outside.createIssue(project, { ...issue, confidential: true }),
    correctIssue: async (key, changes) => inSecret(key) || changes.every(({ field }) => TELLS_NOTHING.includes(field))
      ? outside.correctIssue(key, changes) : refused(`${key} is public, and nothing is written there.`)(),
    attachToIssue: async (key, ...picture) => inSecret(key) ? outside.attachToIssue(key, ...picture)
      : refused(`${key} is public, and nothing is attached there.`)(),
  };
}
