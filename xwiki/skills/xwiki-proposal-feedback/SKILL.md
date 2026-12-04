---
name: xwiki-proposal-feedback
description: Give feedback on someone else's proposal or feature request, on forum.xwiki.org (brainstorming, proposal) or jira.xwiki.org (new feature, improvement). Use when the developer asks for feedback on, an opinion of, a reply to, a comment on or "what do you think of" another person's proposal, idea or request, or says "respond to this topic/issue". Today it applies one lens, sustainability (the runtime weight a feature adds, such as assets, polling, stored data, external calls or media), and speaks only when that weight exists. Drafts only; posting goes through xwiki-forum or xwiki-jira. Pull requests and code go to xwiki-review.
---

Feedback on a proposal made by someone else, given at design time, before the code exists. The
author decides: the feedback informs, never blocks or refuses, and carries no moral framing.

Read the proposal and its existing replies first (`discourse` MCP for the forum, `xwiki-jira` for an
issue), so the draft does not repeat what was already said.

## Lenses

Each lens has its own section below, a gate that says when it speaks, and the same reply shape.
To add a lens, add a section; the skill keeps its name. Only the sustainability lens exists today.

## Sustainability lens

**Gate.** Speak only when the proposal adds runtime weight: new front-end assets, polling or
background jobs, stored data growth, external calls, or media. Otherwise stay silent, and do not
mention the lens.

**Rules.** The reference is the W3C Web Sustainability Guidelines (WSG),
https://w3c.github.io/sustainableweb-wsg/. Cite rule IDs (`3.7`) read through
`node "$XWIKI_LLM_HOME/xwiki/scripts/wsg.mjs" <id|section>...` (in Claude Code, under
`${CLAUDE_PLUGIN_ROOT}/scripts/`), never recalled: it prints only the in-scope rules, at the commit
the plugin pins. Ask for the section matching the weight found (3 for code and assets, 2 for media,
animation and notifications), or `--list`. When it fails (exit 2), still draft the reply, cite no
rule IDs, and say the citations are missing. A KB topic of XWiki-specific notes keyed by WSG ID may
exist; use it when `xwiki-knowledge` finds one, never rely on it.

**Reply shape**, in this order:

1. **Questions about the need**: who asked for it, expected usage, how often.
2. **Order-of-magnitude cost estimates**, each with its assumptions stated (extra bytes per page
   view, requests per minute, stored data growth) and labelled as an estimate. Never present a
   guess as a measurement.
3. **One or two lighter alternatives**, including dropping the feature or making it opt-in.

Short, as `xwiki-forum` asks: bullets over paragraphs, end with the question wanted answered.

## When the developer only wants to read

If the request is to read or summarise the proposal, answer that. Add at most one line naming the
sustainability concern and offering a feedback reply. Do not draft one unasked.

## Posting

This skill drafts. The reply is posted through the confirm-then-post flow of `xwiki-forum` (forum
topic) or `xwiki-jira` (issue comment); follow theirs, not a copy here.
