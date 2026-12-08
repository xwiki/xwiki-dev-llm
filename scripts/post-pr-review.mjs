#!/usr/bin/env node
// The only way scripts/pr-review-routine.md writes to GitHub: one COMMENT review on a pull request of
// xwiki/xwiki-dev-llm, posted as the bot. In a routine sandbox, `gh` and `curl` go through a proxy
// that re-signs api.github.com requests with the routine owner's credentials, whatever token they
// carry; Node's fetch does not use that proxy, so the bot token is the identity GitHub sees (the same
// trap as xwiki-ci-check's tools/pull-request.mjs). Every call still checks who it is first.
//
// Usage: node scripts/post-pr-review.mjs --whoami
//          prints the login GH_TOKEN_BOT authenticates as
//        node scripts/post-pr-review.mjs --pr <n> --commit <sha> --reviewed
//          prints "reviewed" (exit 0) when a review of the bot carries this head's marker, else
//          "not reviewed" (exit 3)
//        node scripts/post-pr-review.mjs --pr <n> --commit <sha> --file review.json [--write]
//          review.json: {"body": "…", "comments": [{"path": "…", "line": <n>, "body": "…"}]}, line
//          numbers on the PR's new side. Appends the head marker to the body, moves a comment whose
//          line the diff does not show into the body, and prints the review; posts it only with
//          --write, and never twice for one head.
// Environment: GH_TOKEN_BOT, and deliberately nothing else: without it, or when it is not the bot,
// this refuses rather than writing as someone else. Exits 2 on a refusal, 1 on any other error.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const REPO = "xwiki/xwiki-dev-llm";
export const BOT = "xwikiorg-llm-bot";

export const marker = (sha) => `<!-- pr-review-routine ${sha} -->`;

// The new-side line numbers a review comment may target: the added and context lines of each hunk.
export const commentableLines = (patch) => {
  const lines = new Set();
  let line = 0;
  for (const text of (patch || "").split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) { line = Number(hunk[1]); continue; }
    if (!line || text.startsWith("\\")) continue;
    if (text.startsWith("-")) continue;
    lines.add(line++);
  }
  return lines;
};

// Splits the comments into those GitHub accepts inline and those it would refuse with a 422, which
// would sink the whole review.
export const splitComments = (comments, files) => {
  const byPath = new Map(files.map((f) => [f.filename, commentableLines(f.patch)]));
  const inline = [], outside = [];
  for (const c of comments || []) (byPath.get(c.path)?.has(c.line) ? inline : outside).push(c);
  return { inline, outside };
};

export const buildReview = ({ body, comments }, files, sha) => {
  const { inline, outside } = splitComments(comments, files);
  const moved = outside.map((c) => `- \`${c.path}:${c.line}\`: ${c.body}`).join("\n");
  return {
    commit_id: sha,
    event: "COMMENT",
    body: [body.trim(), moved && `**Comments on lines outside the diff**\n\n${moved}`, marker(sha)]
      .filter(Boolean).join("\n\n"),
    comments: inline.map(({ path, line, body: text }) => ({ path, line, side: "RIGHT", body: text })),
  };
};

export const hasMarker = (reviews, sha) =>
  reviews.some((r) => r.user?.login === BOT && (r.body || "").includes(marker(sha)));

async function github(token, path, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "xwiki-pr-review-routine",
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub ${init.method || "GET"} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function paged(token, path) {
  const all = [];
  for (let page = 1; ; page++) {
    const items = await github(token, `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    all.push(...items);
    if (items.length < 100) return all;
  }
}

const refuse = (message) => { console.error(message); process.exit(2); };

async function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1]; };
  const token = process.env.GH_TOKEN_BOT;
  if (!token) refuse("GH_TOKEN_BOT is not set: this tool posts as the bot or not at all.");
  const login = (await github(token, "/user")).login;
  if (argv.includes("--whoami")) { console.log(login); return; }
  if (login !== BOT) refuse(`GH_TOKEN_BOT authenticates as ${login}, not ${BOT}: refusing to write.`);

  const pr = arg("--pr"), sha = arg("--commit");
  if (!/^\d+$/.test(pr || "") || !/^[0-9a-f]{40}$/.test(sha || "")) {
    refuse("--pr <number> and --commit <full head sha> are required.");
  }
  const reviewed = hasMarker(await paged(token, `/repos/${REPO}/pulls/${pr}/reviews`), sha);
  if (argv.includes("--reviewed")) { console.log(reviewed ? "reviewed" : "not reviewed"); process.exit(reviewed ? 0 : 3); }

  const file = arg("--file");
  if (!file) refuse("--file review.json is required.");
  const review = buildReview(JSON.parse(readFileSync(file, "utf8")), await paged(token, `/repos/${REPO}/pulls/${pr}/files`), sha);
  console.log(JSON.stringify(review, null, 2));
  if (!argv.includes("--write")) { console.log("Not posted: no --write."); return; }
  if (reviewed) refuse(`PR ${pr} already has a review of ${BOT} for ${sha}: not posting a second one.`);
  const posted = await github(token, `/repos/${REPO}/pulls/${pr}/reviews`, { method: "POST", body: JSON.stringify(review) });
  console.log(`Posted: ${posted.html_url}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
