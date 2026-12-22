# Review checklist

Applied to every page this skill writes or updates, before it is saved, and to any page it is asked
to review. The rules behind each item are in `kb/conventions/documentation.md`.

Apply it **page by item**: every item against every page, and record the ones that came back clean
alongside the findings. A checklist run as a list of things to look for stops at the pages that
already have findings, and "not looked at" then reads exactly like "no finding". `docpages.py lint`
covers only the mechanical subset, so an item it cannot decide — duplication, verbosity, whether a
visual is missing — is only covered if this pass covers it.

Each finding cites the rule it relates to; confirm against the live guide when borderline.

- [ ] **Type** — clearly one Diataxis type (not mixing How-to + Reference + …) with a target audience.
- [ ] **Title** — follows the verb rule for its type; Tutorial titles are specific.
- [ ] **Page name** — kebab-case, no stop words, follows the title, no parent/child path repetition.
- [ ] **Steps** — in How-to/Tutorial each step starts with a verb and is in a numbered list, no
      inline explanations. The steps form one procedure: a list of options or precautions is not a
      How-to, and alternatives for the same goal are several How-tos.
- [ ] **Result step** — a How-to/Tutorial's **last step shows the result** (what the reader should now
      see), normally with a screenshot, or a code macro when the result is text; the list does not stop
      at the final action.
- [ ] **Shows — User/Administrator** — **screenshots** of the UI the page describes, on the steps that
      need them.
- [ ] **Shows — no screenshots of text** — anything that is itself text (configuration file, command,
      log line, query) is in a **code macro**, not an image, whatever the audience — above all where the
      reader has to edit or copy it.
- [ ] **Shows — Developer** — **code examples**, and a result step showing the **produced output**
      rather than a screenshot of a UI the page does not have.
- [ ] **Shows — Explanation** — a **diagram** where there is a component structure, a request or data
      flow, a lifecycle or a decision between alternatives; none for a risk narrative, a
      single-concept definition or a FAQ-shaped page.
- [ ] **Shows — Reference** — member-by-member data is a table, or a section with a code macro per
      API element, each giving purpose, parameters, types, supported/default values and return
      value — not a `name: meaning` bullet list.
- [ ] **No gratuitous visual** — flag a decorative screenshot, a diagram of something that is not a
      structure, or a snippet added to satisfy a rule. The test is whether it replaces or clarifies
      something the prose does badly.
- [ ] **Facts** — every claim was checked against the code, or a running instance for the UI, not
      taken from another page (how: `xwiki-doc-convert/references/fact-check.md`); no example does what this page or another one warns against, or weakens a default protection without stating the consequence.
- [ ] **Verbosity** — no sentence survives that the reader does not need in order to act; no paragraph
      restates the next section, motivates the feature at length, or describes what a screenshot shows.
- [ ] **Plain writing** — every sentence gives a fact, a consequence or something to do; none is there to
      sound good.
- [ ] **Relevant** — the page documents XWiki; what is just as true without it is a link to the other
      product's documentation.
- [ ] **Cold read** — a new or rewritten page passed the one of `cold-read.md`, and a type it found
      forced was settled by the developer.
- [ ] **Hub pages link in context** — a hub page links each child it introduces where its prose reaches
      what that child covers, the link on those words rather than on a title or a trailing "see X"; it
      neither narrates the feature without those links nor lists children bare.
- [ ] **Intro** — a How-to's intro is **one short paragraph**; no second or trailing paragraph
      explaining the steps.
- [ ] **No duplication** — no fact is stated on two pages (or in both a page's intro and its own FAQ),
      *however differently it is worded*. Compare against the parent/hub and the siblings, not just
      within the page.
- [ ] **No repeated entry step, one home per attachment** — sibling How-tos do not open with the same
      navigation step, and no attachment name is declared by two pages. The fix is a **visible** page the
      others link to (here, its own How-to), else a content fragment, never a hidden page.
- [ ] **FAQ** — reader questions live in the FAQ field (1–2 sentence answers), not buried in steps;
      longer answers split into an Explanation page.
- [ ] **Attachments** — kebab-case names with lowercase extensions; images use `{{image}}` with an
      `alt`; **videos are `webm` embedded with `{{embed}}`, not links**; no animated GIFs.
- [ ] **Structure fields** — Summary filled, one complete sentence with its own subject that says what the title doesn't and that the
      content's first sentence doesn't repeat; Content filled (the FAQ is optional); a top-level page's Related links
      its same-topic counterparts for the other audiences; Technical ID set when an extension applies. **Highlights empty** unless the page has many children (and then only a subset of them);
      **Related holds no children** and never links to the page itself. On a leaf page, an obvious
      missing Related link is advisory only.
- [ ] **Title case** — significant words capitalised ("Using", not "using").
- [ ] **Style** — UI elements in `"quotes"`, terminology uppercased, literals in `##…##` (not inline `{{code}}`), code macro
      uses a `language` parameter.
- [ ] **Punctuation** — no em dash is doing the job of a comma, period, colon or parentheses. Dashes
      inside a **direct quote** are never a finding.
- [ ] **Links** — link-reference syntax (no hardcoded xwiki.org URLs); `{{scm}}` for GitHub files; a
      JIRA issue is linked only for a bug or limitation that is still unresolved, never for the issue
      that added a feature or fixed a bug.
- [ ] **Location** — `documentation.xs` for a bundled extension, `documentation.extensions` otherwise;
      then the most relevant existing topic for its audience/type.
- [ ] **Versioning** — written for the latest version; `{{version}}` only for new/changed behavior;
      no obsolete macros or content for unsupported versions. **Every version on the page is inside a
      `{{version}}` macro** — no bare version in prose and **no `Since` / `Version` column in a
      reference table** — and every version cited is at or after the current LTS; an older one is
      removed outright rather than reformatted.
- [ ] **FAQ size** — at most **5** entries **and at most 25 lines**; the surplus became separate
      troubleshooting pages, one per problem.
- [ ] **Title/name has no type word** — no "How to", "Explanation", "Reference", "Tutorial" in the
      title or the page name; disambiguation, if any, is a parenthetical in the **title only**.
- [ ] **Understandable out of context** — the title and page name make sense from a search result.
- [ ] **No inline styles** — no `(% style="…" %)`; no raw HTML where XWiki syntax exists.
- [ ] **Images in list items** — wrapped in `(((…)))` so the list is not split.
- [ ] **Screenshot standards** — latest skin, captured while using the feature, captured at the exact
      `size` width, PNG, red (`255, 0, 0`) box around the UI element concerned.
- [ ] **Screenshot framing** — each shot is cropped to the element plus the landmark that locates it,
      not a whole window repeated on every step; the box marks what the step asks for; only the entry
      step keeps the surrounding chrome.
- [ ] **Technical ID** — prefixed: `xwiki:<extension id>` (or `npm:<package id>`), empty only when no
      extension applies. An unprefixed id is the defect, fixed together with the extension page's
      Website field (they must match); do not "fix" a prefixed one.

Report findings as a list of concrete, actionable items. Do **not** flag a pure style preference:
every finding must be justified by a rule violation (type/title/page-name/structure/style/link/
location/versioning), an unmet criterion of this checklist, or a concrete usability or maintainability problem.
