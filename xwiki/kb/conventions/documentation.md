---
title: XWiki documentation conventions (Documentation Guide)
stability: durable
summary: The rules for xwiki.org documentation — Diataxis page types & audiences, title/page-name
  rules, per-type content rules (a How-to opening on a link to an Explanation, a screenshot on *most*
  steps and a mandatory one on the result step, a topic page being an Explanation), showing
  rather than only telling — screenshots for User/Admin pages, code examples for Developer ones,
  a code macro rather than a screenshot whenever what is shown is itself text (a config file, a command)
  and above all when the reader must edit or copy it,
  architecture/concept diagrams for Explanations, and when *not* to force a visual, how much belongs on
  one page (granularity, keeping verbosity low, what a hub page's prose links, how
  duplication is actually detected & where the one copy of shared content lives: a visible page,
  else a content fragment, never a hidden page), the page-structure xobject fields (Summary/Highlights/More/Related, their exact
  semantics and the one question each part answers), documentation style (incl. never hard-wrapping prose and not overusing the em dash),
  attachment/image/video rules (incl. webm + the `{{embed}}` macro, what `caption` is and is *not*
  for, and drawing the red box as an overlay so no ancestor clips it),
  page location — settled with the developer up front, as concrete alternatives, within the 20-children
  and 6-levels limits — troubleshooting pages, version-perspective
  and `{{version}}` rules, the XWiki syntax traps that silently
  mis-render (incl. linking a farm subwiki by URL instead of `doc:<wiki>:<ref>`, the nine cases where an
  absolute xwiki.org URL *is* the right form, and why a `url:` prefix is not one of them), and
  navigation-order pinning. Handling the *original* page after a migration is split
  out into [[documentation-migration]]; deleting any page (backlinks first) into [[page-deletion]]. The
  live Documentation Guide is the evolving source of truth; prefer it whenever a detail here is
  borderline or missing.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Diataxis/ApplyDiataxis/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/ChooseRightLocation/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/CreateNewDocumentation/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/LandingPages/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationStyle/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/ChooseRightLocation/PageTitlesNames/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/PageStructure/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/PageStructure/LinkDocumentationPageExtension/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/HighlightsPage/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationNavigationPanel/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/HorizontalMenu/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationResources/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Versioning/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/WorkingAttachments/Diagrams/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Versioning/DeprecatedContent/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/SaveChanges/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/WorkingAttachments/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/WorkingAttachments/wcag/
  - https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/MigrateDocumentation/HandleOriginalDocumentationPages/
  - https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/create-documentation-page/page-structure/
  - https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/documentation-xwiki-org/page-structure-xwikiorg/
  - https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/documentation-xwiki-org/create-documentation-page-troubleshooting-problem/
  - https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/version-macro/
  - https://www.xwiki.org/xwiki/bin/view/Macros/SCM
  - https://www.xwiki.org/xwiki/bin/view/Documentation/UserGuide/Features/XWikiSyntax/?syntax=2.1&section=Links
  - https://www.xwiki.org/xwiki/bin/view/Documentation/UserGuide/Features/XWikiSyntax/?syntax=2.0&section=Links
  - https://diataxis.fr/
provenance: official
last-confirmed: 2026-12-16
related: [conventions/documentation-mechanics.md, conventions/documentation-migration.md, conventions/page-deletion.md]
---

# XWiki documentation conventions

Declarative rules for **xwiki.org** documentation. The **procedures** that apply them live in the
skills: [`xwiki-doc-writing`] (write / update / review a page) and [`xwiki-doc-convert`] (convert old
documentation into the new `/documentation` tree).

The authoritative source of truth is the **XWiki Documentation Guide**
(https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide and its sub-pages — the ones this file
derives from are listed in `sources:` above). The guide is actively evolving: the rules below are a
durable working summary, but **when a detail matters or is missing here, consult the live guide and
prefer it over this file**.

Scope facts:

- All **new** and refactored documentation lives under the documentation root
  https://www.xwiki.org/xwiki/bin/view/documentation/ — **not** under the old `Documentation` space
  or the Extensions wiki (those are the *old* documentation, being migrated out).
- The guide governs that tree and the pages migrated into it — **not** dev.xwiki.org (development
  practices, contributor guides), whose pages are not held to its Diataxis, structure or naming rules.
- Documentation pages are **wiki pages**, not files in a git repo — authored in XWiki syntax on the
  wiki, and a major change usually goes through a Change Request (see "Saving changes" below).
- All documentation is written in **English**, and a feature must be tested on a real wiki running an
  LTS version (or beyond) before being documented.

## Diataxis: one type + one audience per page

Every page follows the [Diataxis](https://diataxis.fr/) methodology and is **exactly one of four
types**, tagged with **one audience** (User / Administrator / Developer). If a page mixes types, it
must be split. The Diataxis type is stored on the page (see page-structure fields below) and drives
the type-grouped landing pages.

| Type | Orientation | Purpose |
|------|-------------|---------|
| **How-to** | goal-oriented | directions to achieve a specific goal |
| **Tutorial** | learning-oriented | builds one concrete example, end to end |
| **Reference** | information-oriented | technical description covering a topic extensively |
| **Explanation** | understanding-oriented | discussion that answers "why" |

**How-to or Tutorial:** if the steps only work by building the page's own example (its class, data,
names), it is a Tutorial. Re-test the type on the drafted page: a worked example turns a planned How-to
into one, the usual shape for a developer extension point ("Write a Macro in Java").

## Titles and page names

Source: the guide's [Page Titles and Page Names](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/ChooseRightLocation/PageTitlesNames/).

**Title rules depend on the type:**

| Type | Title |
|------|-------|
| How-to | **Starts with a verb** — "Select", "Configure", "Edit a Page" (not "Editing a Page") |
| Tutorial | **Starts with a verb**, and is **more specific** than a How-to — "Build a FAQ Application" |
| Reference | **Does not** start with a verb; indicates the topic is covered extensively — "All Wiki Pages" |
| Explanation | **Does not** start with a verb; a phrase naming the subject, answering "why" — "Conflict Resolution" |

An "-ing" word naming a topic is not a verb — "Rendering Macros" is a valid Reference title. The accepted
words are the "Nouns ending in "ing"" field of the Documentation Administration on xwiki.org (since
Documentation Application 1.19, per
[Page Titles and Names](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/ChooseRightLocation/PageTitlesNames/)):
ask an admin to add a word there rather than marking the violation a false positive. A one-word title
or page name ("Formatting") is not reported.

**Titles use English title case** — capitalise the significant words, not just the first:
*"Edit a Page Using the WYSIWYG Editor"*, not *"Edit a Page using the WYSIWYG Editor"*. A title may be
**more explicit than its page name** where readability requires it.

**Titles and page names must not contain the page type** — no "How to", "Explanation", "Reference",
"Tutorial", etc. These are **reserved terms**: the type is already conveyed by the content, the
structure and the badge, so repeating it is redundant. Nor may they repeat the **audience**: a topic
page is titled just "AntiSpam" under `…admin.` *and* under `…dev.` — never "AntiSpam for Developers" —
since the path and the badge already carry it.

**Disambiguation is a parenthetical in the title, and is not added to the page name** — e.g. "All the
Pages on the Wiki (for Administrators)".

**Titles and page names must be understandable out of context** — a reader may arrive from a search
result, a bookmark or a link, none of which carry the surrounding context.

**Page-name rules** (the URL segment):

- Use **kebab-case** (XWiki naming strategy).
- **Remove stop words** manually ("a", "the", "on", "when", "while"…) until xwiki.org is on XWiki
  18.1.0+ (which does it automatically).
- Follow the title as closely as possible while respecting the rules above.
- **No repetition between parent and child paths** — the same word **or a variation of it** — rely on
  the parent for context (`../wiki-editor-toolbar/support`, not `../wiki-editor-toolbar/wiki-editor-toolbar-support`).
  This holds even when the parent names the object of the child's action: `tags/add-page`, not
  `tags/add-tag-page`. The title, which may be more explicit than the page name, carries the full
  wording ("Add a Tag to a Page"), so the page stays understandable out of context.

## Content rules per type

- **How-to / Tutorial** — every step **starts with a verb** and is an item of a **numbered list**.
  Do **not** add extra explanations inside the steps; reader questions and clarifications go in the
  **FAQ** field instead.
  Its **opening sentence** says what the reader will achieve and **links to a relevant Explanation**.
- **Most steps carry a screenshot** — or a **code macro**, when what the step shows is itself text
  (see *Textual content is shown as a code macro* below). Skip only those a picture adds nothing to
  (a generic *Click Edit* / *Click Save*, or a control already boxed in the previous step's image).
  **One screenshot on a seven-step UI procedure is a miss**, even though the page technically has one.
- **The last step shows the result, and showing it is mandatory.** A procedure that ends on the
  last action leaves the reader unable to tell whether it worked. Close with a step that *shows what
  they should now see* — "The macro is inserted in the page, as follows:" plus the screenshot (or the
  code macro, when the result is text, or the produced output on a Developer page). No check catches its
  absence.
- **Reference** — structured data **must** be in **tables**, which **should** be concise. An API reference may instead give each element
  a section with a code macro; either way it documents each element's purpose, parameters, types,
  supported and default values, and return value. Avoid a `name: meaning` bullet list — a table in
  disguise; `docpages.py lint` flags it, advisory.
- **Explanation** — explain concepts, limitations, consequences, and background; it **should** link to the How-tos
  applying the concept and the References pinning down its details.
- **A topic page** — top of a tree, with children — **must be an Explanation**.

Source: the guide's
[Apply Diataxis](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Diataxis/ApplyDiataxis/).

### Show, don't only tell — images, code and diagrams

Prose alone is the weakest form of documentation: an image is worth a thousand words, and so is a code
example. **Aim for every page to show something**, and reach for a visual or a snippet wherever one would
replace a paragraph:

- **User and Administrator pages: screenshots.** Every UI element or screen the reader has to find is
  worth a **screenshot** — it beats a paragraph of "click the three-dot menu at the top right of the
  second panel". On a procedure this is per-step; see "Content rules per type" above.
- **Developer pages: code examples.** A runnable snippet (script macro, Java API call, REST request,
  configuration file) shows in five lines what a paragraph struggles to say.
- **Explanation pages: a diagram, when there is a structure to show.** Four shapes need one: a
  **component structure** (the parts and what flows between them), a **request or data flow**, a
  **lifecycle or state machine**, and a **decision between alternatives**. Three do not: a risk or
  policy narrative, a page defining a single idea, and a FAQ-shaped page. Decide by shape, not by
  audience — but for a User audience draw it without technical vocabulary. Diagrams use the
  **PlantUML macro** (see below).
- **Textual content is shown as a code macro, never as a screenshot of text**, whatever the audience: a
  configuration file, a command line, a log line, a query, a snippet. The reader must be able to copy it,
  and a picture of text is unsearchable, inaccessible and rots silently — so an Administrator How-to
  editing `xwiki.properties` carries code macros. A screenshot is right only when the point is *where*
  the text sits on screen, and the text then also appears in a code macro.
- **Do not force it.** This is a strong default, not a checkbox: a short Explanation of a single concept,
  a small Reference table, a FAQ-shaped page can be perfectly complete with no visual at all. The test is **does it replace
  or clarify something the prose does badly?** — if not, leave it out.
- Screenshots have hard mechanical rules (mandatory `size`, capture width, red box, PNG, `{{image}}`
  + `alt`) — see "Attachments, images and videos" below. Those rules govern *how*; this section is the
  *whether*.

### Troubleshooting pages

A "troubleshooting" page is **not** a fifth Diataxis type (none exists — see the allowed `type` values
below): it is a `type=explanation` page describing **one problem** in the Symptom, Cause and Solution
fields of a `DocApp.Code.TroubleshootingClass` xobject (DocApp 1.23.0+), its content **empty** (not
displayed once a field is filled; edit mode warns while it isn't). Alternatives in a Solution are
level-4 headings. Several problems are a parent page linking one child page each, per
[Page Structure](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/PageStructure/). How-to:
[Create a Documentation Page for a Troubleshooting Problem](https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/documentation-xwiki-org/create-documentation-page-troubleshooting-problem/).

## How much belongs on one page

- **A How-to is ONE procedure**: a single numbered list, **no level-2 sections**.
- **Two alternative procedures for the same goal are two How-tos**, with an **Explanation hub** above
  them that explains how to choose between them — e.g. several alternative ways to install or deploy
  something become one How-to each, under a single Explanation that compares them.
- **When a topic needs both a How-to and an Explanation, the How-to is the parent** and the
  Explanation its child, linked from the How-to's intro, so the reader lands on the goal page first.
  **This inverts for a hub**: when one Explanation covers several sibling How-tos, the Explanation is
  the parent and the How-tos are its children. Both apply the guide's rule that a page describing the
  options or consequences of another is its child
  ([Choose the Right Location](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/ChooseRightLocation/));
  its Explanation topic top-level pages are the hub case.
- **One fact lives on one page; every other page links to it.** Do not copy-paste a paragraph, a FAQ entry or a step between pages, however short it is.
- **Give the one copy a *visible* home before reaching for a hidden one.** Restructure so the shared
  material becomes a page of its own, reachable from navigation and search: a navigation step every
  sibling How-to opens with becomes **its own How-to** ("Open the … Application") that each one links to;
  a repeated section **splits into a shared page** linked from both.
- When **no** restructure gives the shared content a page of its own (an info box, a warning, a short
  procedure), make it a **content fragment** of the documentation page it belongs to, displayed on the others
  with the "Content Fragment" macro. Never a second copy, however short, and never a hidden page holding it: a hidden page
  still shows in the navigation and the search for users who display hidden pages. Mechanics:
  [[documentation-mechanics]].
- **A How-to's intro is its Summary field**: the content holds at most one prerequisite sentence,
  then step 1. Anything that wants to be a paragraph before or after the steps is misplaced content, and each kind has a home: a **prerequisite** shrinks to one clause
  with a link, a **reader question** becomes a **FAQ** entry, the ***why*** goes to the Explanation.
  Explanatory paragraphs wrapped around the numbered list are the most common way a How-to drifts —
  the steps *are* the page.
- **Keep verbosity low — readers skim, they do not read.** Length is itself a defect: a wall of text is
  skipped, so a fact buried in the fourth paragraph is a fact the reader never gets. The test for each
  sentence is **"does the reader lose something they need in order to act if I delete it?"** — if not,
  delete it, and do not "compress" it into a subordinate clause. Restating what the next section
  already says, motivating the feature at length, and describing what the reader can see on screen are
  the three that inflate a page most. Prefer a **screenshot or a code example** over a paragraph
  wherever one will do (see "Show, don't only tell" above), a **table** over prose in a Reference
  (see "Content rules per type" for the two prose shapes that hide a table), and a **link** over a summary.
- **A hub page's prose links, it does not only narrate.** It briefly says what the topic lets the
  reader do and links each child it introduces **where it reaches the capability that child covers** —
  context the More table, sorted by title, cannot give: how the children relate and which one fits which
  need. It never *describes* a child: a sentence that would work as a child's summary belongs in that
  child's Summary field, which the More table and Highlights already display. Children it does not reach are left to the More table and, on a large hub, Highlights. Two
  failures: a mini-manual explaining the features without linking the pages that document them, and a
  bare link list ("See X and Y.") repeating the More table. Test each linking sentence: if removing its
  links leaves nothing the reader learns, it was a list. The link sits **on the words saying what the
  child covers** ("You can [[disable it>>…]] to…"), never on its title or a trailing "see <title>",
  which is a one-item list.
- **Duplication is found by comparing pages, not by writing each one carefully.** Before finishing a
  tree, put the intros, the FAQ entries and the hub prose **side by side** and look for *the same fact*,
  not the same wording — a re-phrased duplicate is the invisible one. Line up the sibling How-tos'
  **step 1** and the tree's **attachment names** too: steps drag their screenshots along, and those copies
  drift apart while every page passes its own checks.

## Page-structure fields

Documentation pages have stable, auto-generated level-1 headings backed by the
`DocApp.Code.DocumentationClass` xobject; the **Technical ID** lives on a separate
`DocApp.Code.DocumentationExtensionClass` xobject (`id` property). The page body itself is the page
**content** field (XWiki 2.1 syntax). Developer API-reference pages sit under
`documentation/xs/dev/<topic>/<subtopic>/WebHome`. For how these xobjects are stored and read
programmatically, see [[documentation-mechanics]].

The **exact allowed values** of the two classification properties, read from the class definition
itself (`GET /rest/wikis/xwiki/classes/DocApp.Code.DocumentationClass`) rather than guessed:

| Property | Allowed values |
|----------|----------------|
| `type` | `tutorial` \| `howto` \| `reference` \| `explanation` |
| `target` | `user` \| `administrator` \| `developer` (**`administrator`**, not `admin`) |

**Each part answers one question no other part answers**: Title, *what is this?*; Summary, *what does
the page give that the title doesn't say?*; Content, the substance, starting where the summary stops;
Highlights, *which children first?*; More, *what is under this page?*; Related, *what else, outside the
children?* To check a page, read its title, summary and content, then its children's summaries: when
one says what an earlier one said, cut the later one.

The fields — FAQ and Highlights, Related links and the Technical ID each have their own section
below:

- **Summary** (`summary`, Documentation 1.21+) — **one complete plain-text sentence, at most 150
  characters**, no link, macro or URL, with its own subject (never a fragment or a leading "Its…"
  pointing back at the title: it reads as the first paragraph), starting where the title stops (remove the title's words and information must
  remain): a How-to/Tutorial gives the result the reader gets, a Reference what it covers, an
  Explanation its idea. Describe the content, not the page: never "This page…" or "Learn how…". It is
  displayed as the page's first paragraph, in the parent's More table and as the page's description
  in Highlights. The `summary` check warns when it is missing, too long, more than one sentence,
  holds markup, starts that way, or is mostly the title's words.
- **Content** — the main content for the page type, **never restating the summary in its first
  sentence**. Additional headings go under it as level-2 (or lower) headings.
- **More** — **automatic**; a filterable livedata table of the **title, summary and type** of the
  page's **child** pages, plus a search box. Nothing to fill. Highlights are displayed inside this
  section.

The **Documentation application's own reference** for these fields is
[Documentation Page Structure](https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/create-documentation-page/page-structure/)
— note that it lives on **www**.xwiki.org under `/documentation`, and is a *different* resource from
the [Documentation Guide](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide) on **dev**.xwiki.org.
Use the guide for the authoring rules, and that page for what each structure field does.

## FAQ and Highlights fields: entry limits and when to fill them

- **FAQ** — **optional**; level-2 headings phrased as **questions** a user/admin/developer might have, with answers
  limited to **1–2 sentences**. If a longer answer is needed, create a dedicated Explanation page.
  **At most 5 entries, and at most 25 lines of FAQ content**: beyond either limit the `faqEntryCount`
  documentation check reports a **warning**, and the surplus must become separate troubleshooting
  pages, one per problem. Per [Page Structure](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/PageStructure/).
- **Highlights** — **a short list of the most important *child* pages**, to guide readers when a page
  has **many** children. It is *not* prose, and *not* a general "key points" summary. The syntax is a
  **plain list of links**, written with plain page references and **no `doc:` prefix**; each highlight
  is described by the **summary of the highlighted page**:
  ```
  * [[Page Title 1>>reference.to.page1.WebHome]]
  * [[Page Title 2>>reference.to.page2.WebHome]]
  ```
  A nested `**` list item, its one-line description, is only a fallback, displayed while the
  highlighted page has no summary (or is a landing page, which has none): give that page a summary
  instead. The `highlights` check reports a nested item under a page that has a summary as useless.
  **Fill it only when a page has many children**, and then **only with a subset** — the "More" section
  already lists every child, so highlighting all of them defeats the purpose. A **leaf page's Highlights is
  empty**; so is that of a page with one or a few children.

  Highlights are **recommended once more than 15 pages are located under a page, at any depth** (the
  rows of its *More* table), with a **maximum of 6** — on documentation pages and landing pages alike.
  The `highlights` check enforces the threshold (counting *documentation* pages, when the page itself
  is saved), the maximum and the syntax, but never sees landing pages, which carry no
  `DocumentationClass`. Source of truth:
  [Highlights on a Page](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/HighlightsPage/).

## Related links field: no children, no self-link, audience labels

- **Related links** — links to pages with related content that are **NOT children** of this page. A
  child belongs in **Highlights**, never here. Further rules:
  - **A `related` field must never link to its own page.**
  - **A leaf page has no Related requirement** (the guide is silent): a reviewer flags an obvious
    missing link to a non-child page on the same subject, as advice, not as a violation.
  - **A top-level page** (directly under an audience page) **must link to its same-topic counterparts for
    the other audiences**, when they exist — the `topLevelRelatedLinks` check matches them by page name,
    within the same section.
  - **Labels are `<exact page title> (for <target>)`**, `<target>` being **plural**: Users, Administrators or
    Developers. A linked title already ending with its qualifier is the whole label.
  - **After a restructure, re-check it.** Moving a page *in* under a hub makes it a child, silently
    breaking the not-children rule in that hub's `related`: the link still resolves, so no
    broken-reference sweep detects it.

## Technical ID field: the `xwiki:`/`npm:` prefix and the Website match

- **Technical ID** — **every documentation page must be associated with an Extension**, and located
  accordingly (see "Choose the right location" below); the Technical ID is that extension's id (or its
  NPM package), copied from the Extensions-wiki `ExtensionCode` xobject. The value is
  **prefixed by how the feature is distributed** — the bare `<groupId>:<artifactId>` is *not* the
  format:
  - an XWiki Extension → **`xwiki:<extension id>`**, e.g. `xwiki:org.xwiki.platform:xwiki-platform-icon-macro`
  - an NPM package → **`npm:<package id>`**, e.g. `npm:@xwiki/platform-dsapi` (Documentation 1.7+)

  The badge accepts an unprefixed id too (for historical reasons), but the id must match the extension
  page's **Website** field exactly, or its "Documentation" button breaks: change both or neither.
  The guide still allows an empty id when no extension applies (e.g. installation pages), but since
  DocApp 1.23.0 the `technicalId` check warns on every empty id or missing `DocumentationExtensionClass`
  object, marked a false positive only on a page documenting no XWiki code at all (a reverse proxy
  configuration).
  Since DocApp 1.22 it also displays a bar naming and linking the extension under the title of the
  **Administrator pages under `documentation.extensions`**, telling administrators what to install:
  **those pages must have one**, and their text needn't name the extension (not even a topic page's).
  An **empty `id` on the extension page is completed there** (`<groupId>:<artifactId>`), and an
  extension with no page on the Extensions wiki is imported first, per
  [Link the Documentation Page to its Extension](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/PageStructure/LinkDocumentationPageExtension/).
  **Older pages carrying an unprefixed id are the non-conformant ones** (fix them with the Website
  field) — do not "fix" a prefixed id to match them. Authority:
  [Page Structure on xwiki.org](https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/documentation-xwiki-org/page-structure-xwikiorg/).

## Documentation style

- **Syntax** — write content in XWiki syntax. **Never HTML**; use XWiki syntax instead. Per the
  guide's [Documentation Style](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationStyle/)
  "Syntax" section.
- **No inline styles** — do not write `(% style="font-family:…" %)` or similar; pages carry **content
  only**, so they all look the same. Same source page, "No Styles" section.
- **UI elements** — buttons, menu items, tabs, panel names go in `"quotes"` — e.g. `Click the
  "Edit" button.`
- **XWiki terminology** — words with a special XWiki meaning (Panel, Sheet…) are written in **plain
  text with an uppercase first letter**, until a Glossary strategy exists.
- **Glossary** — until the Glossary Application is configured, all XWiki terminology must be collected
  on the [`dev:Drafts.Glossary.WebHome`](https://dev.xwiki.org/xwiki/bin/view/Drafts/Glossary/) page,
  and each entry gets a Diataxis **Explanation** page, located in the place in the documentation
  hierarchy where that explanation makes sense. Same source page, "Glossary" section.
- **Literals / computer terms** — use the `##monospace##` notation — e.g. `the ##age## xproperty`.
  **Never an inline `{{code}}age{{/code}}`**: the checker reports each one as a code macro without
  `language`. Inline code is only the workaround for `--` and URLs (see the rendering traps below).
- **Linking** — do **not** hardcode xwiki.org URLs; use XWiki **link reference syntax** (copy the
  page reference from its Information tab). Use the relative reference for same-wiki links and the
  global reference for cross-wiki links. To link to a file on GitHub, use the `{{scm}}` macro so SCM
  moves don't break links — but note its **two hard limits**, which make the rule not always
  achievable: a macro **does not render inside `{{code}}`** (so a download URL inside a shell snippet
  can never use it), and it has **no `anchor` parameter** (so it cannot link to a section of a README).
  Signature (from [Macros.SCM](https://www.xwiki.org/xwiki/bin/view/Macros/SCM)): `user` (default
  `xwiki`), `project` (default `xwiki-platform`), `branch` (default `master`), `path`, `raw`.
- **JIRA issues** — link a JIRA issue only to point at a **bug or limitation that is not fixed yet**
  (the reader's workaround or the place to follow it), and re-check its status before linking. Never
  link the issue that introduced a feature or fixed a bug: the page describes the current behavior,
  and an issue number there is history the reader has no use for — its fix version, where it matters,
  is a `{{version}}` badge instead. A link to a JQL query of *unresolved* issues is fine; so is the
  project's issue tracker in Related links. When the issue gets fixed, the link and the sentence it
  supports are updated or removed.
- **Macros** — use the **code macro with an explicit `language` parameter** for code snippets
  (omitting it is slower and mis-colors).
- **Developer documentation is short** — short sentences, and not many of them in a row: developers
  scan, they don't read. Use bullet points when there are several items to explain, not by default.
  This holds on dev.xwiki.org and for any developer-facing text (a release-note entry included).
- **Do not overuse the em dash (`—`)** — it is not a substitute for a comma, a period, a colon or
  parentheses. Use the mark the sentence actually needs; keep the em dash for a sharp interruption or
  a genuine aside. **Exception:** inside a direct quote, punctuation stays exactly as the quoted
  source has it. Same source page, "Punctuation" section.

## Attachments, images and videos

The guide's own page is
[Working with Attachments](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/WorkingAttachments/).

- **Attachment names follow the page-name rules** — kebab-case, and a **lowercase extension**:
  `Image.png` and `Image.PNG` are two different attachments with separate version histories. The
  naming checker enforces those rules on attachment names too, **stop-word removal included**:
  `change-in-release-note.png` is rejected for `change-release-note.png`, and
  `release-note-from-template.png` for `release-note-template.png`.
- **Insert an image with the `{{image}}` macro**, always with an `alt` (WCAG):
  `{{image reference="…" size="large" alt="…"/}}`. Present the image *before* a description of what
  it shows. Optional `title` adds context but never replaces `alt`; optional `caption` shows brief text
  under the image and is for **meaningful context only — never the version the screenshot was taken
  in**, a misuse the guide's
  [WCAG](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/WorkingAttachments/wcag/) page names
  explicitly (the capture version belongs nowhere on the page: a stale screenshot is replaced, not
  dated). **Trap: the `alt` is accepted and then dropped.** On xwiki.org `{{image}}` is a wiki macro
  of the Documentation Application (`DocApp.Code.ImageMacro`) that declares an `alt` parameter and
  never passes it to the image it renders, so every page of the tree renders its *file name* as the
  alt text. Write it anyway: it is the documented form, and it is in the page for the day the macro
  emits it.
- **In the `documentation` space `size` is mandatory and `width` is forbidden.** The quality checker
  rejects the image otherwise: *"Best practice: The Image macro, when used in the "documentation"
  space, must specify a 'size' parameter and no 'width' one."* A screenshot therefore **cannot** be
  rendered at its natural width, which is why the capture rules in the next section fix the width at
  capture time.
- **Several images side by side go in the Gallery macro**, so variations don't clutter the page.
- **No animated GIFs** — they are unmaintainable; use several PNGs instead.
- **Videos: avoid them unless they carry real value** — they rot as the UI changes. When one is
  justified it is in **`webm`** format and it is **displayed with the `{{embed}}` macro**:
  `{{embed attachment="usage.webm" width="780"/}}`, which renders a real HTML5 player. **A video is
  embedded, never linked:** an `attach:` link loses the player, and nothing flags it.
- **Diagrams use the PlantUML macro**, never a screenshot of a rendered diagram, so the source stays
  editable, and **set no theme or colors** (no `!theme`, color `skinparam` or `<style>`): each
  xwiki.org wiki's default diagram style applies, and the "PlantUML Theme" check reports a diagram that does.
- **Updating an attachment means re-uploading it under the same name**, which versions it — do not
  delete and re-add. The one place attachments *are* deleted is the original page after a migration
  (see [[documentation-migration]]).
- **An image has exactly one owning page**, so needing the same screenshot on two pages means the
  *content* is duplicated: fix that (see "How much belongs on one page") instead of uploading the
  file twice, or the copies drift as re-capturing one reaches only its own page. And **never point at
  another page's attachment** — `{{image reference="other-page.WebHome@shot.png"/}}` stops rendering
  as soon as that page is moved or renamed (`XWIKI-24413`, still open) — which rules out the obvious
  way around the first half of this rule.

## Screenshots: capture width, framing and the red box

- **Screenshot standards** — capture with the **latest skin**; capture while actually **using the
  feature** (not a staged state); capture **at exactly the pixel width of the `size` it will be shown
  at**, at `devicePixelRatio` 1 (resize the browser first) and by **cropping** a region of that width
  rather than shrinking a wider capture into it — anything else is rescaled by the browser, and an
  undersized original is upscaled and blurred; save in **PNG** only; add a **red square, RGB
  `255, 0, 0`**, around the UI element concerned. The `size` parameter's named values:

  | Value | Width |
  |-------|-------|
  | `extra` | 960px (whole interface screens) |
  | `large` | 650px |
  | `medium` | 350px |
  | `small` | 150px |

  The capture-width constraint comes from the checker rule above; the rest is the guide's
  [Working with Attachments](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/WorkingAttachments/)
  "Screenshot Standards" section.
- **Frame each shot on what its step needs** — the element to act on **plus the nearest landmark that
  fixes its position**: the panel holding it, the screen title above it, the list it follows. Crop the
  rest away, side panels included; the test is whether a reader without the UI in front of them still
  knows where the action happens. A procedure's **entry step** is the exception that keeps the chrome
  (top bar, panel column), since the reader does not know where to start yet. Then pick the `size`
  that fits the region you framed instead of framing to fill a size — a whole window at `extra` spends
  its 960px on furniture and, being downscaled from the browser width, is the blurriest option too.
  The red box marks **what the step asks for**: on a "review the listed accounts" step it goes around
  the list, not around the button below it.
- **Draw the red box as a `position: absolute` div appended to `document.body`** (at the target's
  `getBoundingClientRect()` plus the scroll offsets), never as a CSS `outline`/`box-shadow` on the
  target: those are **clipped by any ancestor with `overflow: hidden`** — XWiki's
  `.xwikipanelcontents` is one — leaving a three-sided box nothing else flags. Then assert the box
  lies inside the captured region (one touching the viewport edge is cut by the capture itself), and
  check the saved PNG holds a **closed** rectangle: two long horizontal red runs of equal extent
  joined by verticals. A whole-image red bounding box is not a usable test — red page content
  stretches it.
- **Never generate an example of rendered output — screenshot it.** A generated example (calling
  `{{displayIcon}}` to show an icon, say) silently changes when the product does.

## Choose the right location

Three steps, in this order, per the guide's
[Choose the Right Location](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/ChooseRightLocation/)
page:

1. **Extension.** Every documentation page must be associated with an Extension: a **bundled**
   extension's page goes under `documentation.xs`, a **non-bundled** one under
   `documentation.extensions`.
2. **Audience** (User / Admin / Developer).
3. **Topic.** Place the page under the **most relevant existing topic / subtopic**; create a new
   top-level topic **only** when no existing topic fits.

Both trees are audience > topic. Under `documentation.extensions` the topic is the **extension's
name** rather than a functional domain, repeated under each audience it documents
(`…extensions.user.<ext>`, `…extensions.admin.<ext>`, `…extensions.dev.<ext>`) — never one extension
tree with the audiences nested under it.

Two limits (warnings of the `childPages` and `depth` checks, DocApp 1.22+): **at most 20 direct
children** per page (non-hidden ones), audience pages exempt — a full topic gets subtopics that are
functional domains, and a flat list with nothing meaningful to group it by may go over (mark the warning a false
positive), never an invented grouping; and **at most 6 levels below the audience page**.

**Have the developer confirm the placement before creating the first page**, and present it as **two
or three written-out page trees** (page names, titles, types, audiences) with each one's cost and your
recommendation — not as an open question. Placement is expensive to undo once pages are saved and
linked (relocating is a rename/move with its own backlink handling, [[page-deletion]]), and the
choice of topic and subtopic stays a judgment call. For a conversion, the split into pages *is* that
decision.

## Versioning and perspective

- Write documentation from the perspective of the **latest version**.
- Document differences from the latest version **secondarily**, using the
  [`{{version}}` macro](https://xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/version-macro/):
  - **New feature** — mark the version-specific content with `{{version since="…"}}`.
  - **Changed behavior / UI** — write the latest behavior normally, and use the macro's `before`
    parameter for the old behavior — e.g.
    `The tab uses the "Language" terminology ({{version before="16.10.12"}}Previously, the tab was using the "Locale" terminology{{/version}}).`
  - Skip the macro for trivial UI changes (no text changed, same behavior, same area) — it only
    clutters the page.
- **Documenting a feature before it is released is accepted, and even desirable** (ready on release
  day), provided the unreleased content carries `{{version since="…"}}`. Keep the **released** version as
  the baseline prose, which is also what screenshots can show, and badge the additions: describing
  unreleased UI as if it were current is the failure mode.
- **Document a version's changes before releasing it, in one pass** — the developer, for the issues
  they fixed, not whoever releases. Writing the pages and shooting their screenshots on a running
  instance is the first end-to-end use of the version, so it finds bugs: leave time to fix them in
  that version (no new issue: [[../servers/jira]] "Whether to file an issue at all"). One pass starts
  one instance for all the issues.
- **Version bounds** — for **XWiki itself**, only specify versions **at or after the LTS**, and only
  while that version is within the currently supported **LTS cycle**. For **extensions**, specify the
  **released version**; the **Docker distribution** takes the XWiki version(s)
  ([Versioning](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Versioning/#HTheVersionMacro)).
- **Maintenance** — remove content and version macros for **unsupported old versions**, and obsolete
  macros once their version no longer matters. Leave out, too, what rots unflagged on an upgrade without
  the reader needing it: a bundled library's version ("Pygments 2.4.2"), a full copy of what it supports
  (its style names), why it is pinned. Give an example or two and link the upstream list instead.
- **Deprecated is not obsolete.** A deprecated feature stays documented as long as XWiki Standard
  bundles it, marked with the `{{deprecated}}` macro, which stays until the feature is no longer
  bundled ([Deprecated Content](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Versioning/DeprecatedContent/)).
- **The macro is the only form a version may take.** A version never appears on a page as bare text:
  not in prose, not in a cell, and above all **not as a `Since` (or `Version`, or `Available in`)
  column in a reference table**. That column looks natural in an API reference (Javadoc `@since`
  transcribed) but renders no badge, and filling it for *every* row drags pre-LTS versions back onto
  the page. Badge the rows that need it and let the others carry nothing.
- **A version below the LTS floor is deleted, not badged.** "At or after the LTS" is not a
  formatting rule to apply to the numbers you have, it decides whether the number appears at all: a
  member that has existed since before the current LTS cycle is simply documented, with no version
  marker of any kind. In a table this means most rows are unbadged, which is the intended result and
  not an omission to fill in.

### The `{{version}}` macro — real signature and rendering

Full signature (Documentation 1.7+, per
[Version Macro](https://www.xwiki.org/xwiki/bin/view/documentation/extensions/user/documentation/version-macro/)):
`{{version product="…" since|before="…, …, …"}}content{{/version}}`.

- **`since`/`before` take a comma-separated *list***. A `since` one reads "this one and above", so
  **after the lowest, keep a version only if some version below it, above the one before, lacks the
  feature** (likewise `before`): `since="18.10.1"` for 19.0.0RC1 backported to 18.10.1, but
  `since="18.10.15, 19.1.0"` when 19.0.x lacks it — not the per-branch `@since` list.
- **`product`** is free text, defaulting to `XWiki`.
- **How it renders:** `since` produces `XWiki 17.10.11+, 18.4.3+, 18.6.0+` and `before` produces
  `XWiki <17.10.11, <18.4.3, <18.6.0`. The badge is **prefixed to** the wrapped content, so **the
  sentence must not repeat the numbers** or the reader sees them twice.
- **Where it works:** inline, **inside a table cell**, and as a block wrapping several paragraphs plus
  a code block.
- **It normalises the qualifier away:** `since="18.8.0RC1"` renders `XWiki 18.8.0+`. So a Java
  `@since` value can be passed **verbatim**, `RC1`/`M1` suffix included.

### What deserves a version badge at all

- **Only product behaviour gets a badge.** A capability of the *surrounding* platform that works against
  every release (a container-runtime flag, a filesystem mount, a database setting) is never
  version-scoped, however new the documentation's *use* of it is.
- **Do not pin a version in prose unless it is load-bearing.** The test that separates the two cases:
  **does the sentence stay complete and true without the number?** If yes, the number is an incidental
  "what happens to be current" value — delete it. If no, it marks a real behavioural boundary — badge
  it with `{{version}}`.

## Saving changes: minor directly, major via a Change Request

The guide's [Save the Changes](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/SaveChanges/)
page splits edits in two, and the split decides whether a Change Request is the right tool:

- **Minor changes — fix them directly on the page, with no Change Request.** Grammar and spelling,
  typing errors, broken links, small rephrasings for clarity, and other low-impact fixes that change
  neither structure nor meaning. Tick **"minor"** so the page's followers are not notified, write a
  short version summary ("fixed typo", "fix broken link"), and use **Preview** before saving. Opening
  a Change Request for a typo is the noise this rule exists to prevent. Over REST, "minor" is
  `?minorRevision=true` on **every** write, an xobject property (FAQ, Related) included
  (`xwikidoc.py`: `minor=True`); an xobject write cannot carry the summary (XWIKI-25300).
- **Major changes — a Change Request when you are unsure of the edit or want the Documentation
  Team's review** (recommended for new pages and refactorings); a committer confident of the change
  may save it directly. Major means new documentation, refactoring a page to the guide,
  restructuring navigation, moving content between locations, and bulk edits across many pages. When
  a page already has an open Change Request covering related work, add to **that** one rather than
  opening a second.
- **Automatic documentation checks run on save** for any page carrying the documentation object class,
  and report guide violations inline — read them before moving on.

## Handling the original page after migration

A migration is not done until the **source** page is handled (prose, attachments, backlinks): see
[[documentation-migration]].

## Deleting a page

Before removing any page, even one you created earlier in the task, **list and handle its backlinks**;
relocating content is a **rename/move**, not a delete-and-recreate. See [[page-deletion]].

## Syntax traps: newlines, lists and escaping

All verified on www.xwiki.org; each renders plausibly instead of failing. Links and anchors have their
own two sections below.

- **Newlines are significant.** A paragraph, a table row or a list item must be on **one single
  line** — never wrap for readability. A newline inside a paragraph splits it in two; inside a table
  row it breaks the table.
- **Never let the word `image` be followed by a colon, anywhere.** XWiki parses `image:` as a
  resource-scheme prefix, so a sentence ending `…a ready-to-use image:` emits an *empty image
  reference*, which the doc-quality checker flags (`Use the Image macro instead.`) and which makes the
  page render a red validation banner. Before `(((` it also swallows the word and leaks a literal `)))`
  into the page. **Rephrase** ("…image, as follows:") — never escape it. The same applies to any
  scheme-like token followed by `:` — `attach:`, `url:`, `mailto:`. **Grep every draft for these.**
- **`##…##` protects nothing parsed before it**, and each case renders plausibly. Escape the
  character with `~` inside the span — no code macro needed:
  - `--` is strikethrough: `##--flag=value##` renders `<del>flag=value</del>`, and an **unmatched**
    `--` strikes through to the end of the block, so every occurrence is a defect. Write `##~--flag##`.
  - A URL: `##http://localhost:8080/##` loses a `#` to the autolinker. Write
    `##http:~/~/localhost:8080/##` (`~http://` does not work).
  - `!=` in a table row starts a header cell: `|##RewriteCond %{HTTPS} !=on##|` loses the `!=` and
    moves `on` to a new cell (` !^` survives; outside a table it is harmless). Write `~!=`.
  - A macro executes: `##{{deprecated/}}##` renders a *"Failed to execute the [deprecated] macro"*
    box, in a Change Request description too. Write `##~{{deprecated/}}##`.
- **Never escape the hashes of a monospace span.** `~#~#1/1~#~#` renders as a *literal* `##1/1##`.
  Plain `##1/1##` works fine, even directly after a sentence.
- **A blank line between two list items ends the list**, so numbering restarts at 1. Keep list items on
  consecutive lines.
- **Angle brackets inside `##…##` are safe in page content** — `##<prefix>_xwiki-data##` and
  `##xwiki-tomcat<version>-<database>##` render literally: XWiki 2.1 has no raw HTML outside
  `{{html}}`, so `<…>` placeholders need no escaping.
- **Copy-pasted content carries non-breaking spaces (`\xa0`)**, which defeat exact-string matching and
  look like double spaces. Match on line prefixes rather than whole-string equality.
- **An image or a table inside a list item must be wrapped in `(((…)))`.** Writing the `{{image}}` macro on its
  own line after a list item ends the list and starts a second one, leaving the image outside the
  item. `* Item 2(((` + the macro + `)))` keeps it inside. Per the guide's
  [Documentation Style](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationStyle/)
  "List Items" section.

## Syntax traps: linking to xwiki.org pages

- **Never link a page of the xwiki.org farm by URL — use `doc:<wiki>:<ref>`.** `extensions`, `dev`,
  `design`, `snippets`, `rendering`, `commons`, `contrib`, `cristal` and `test` are **subwikis of the
  same farm** as `www.xwiki.org` (`GET /rest/wikis` lists them), so write
  `[[label>>doc:extensions:Extension.Some Extension.WebHome]]` and let XWiki generate the URL. The
  absolute form renders as an *external* link, breaks on any move, and — the damaging part — is
  **never indexed as a backlink** ([[page-deletion]]), so the target can be deleted leaving it
  dangling. The trap: neighbouring conventions legitimately *do* use absolute URLs (the ExtensionClass
  `website` field, the `ExtensionLD` URL in [[documentation-migration]]), which makes carrying that
  form into page content feel consistent.
- **The exceptions — when an absolute xwiki.org URL is the correct form.** The rule above has real
  exceptions, and "fixing" one of them breaks something: **(1) outside-facing pages**, whose links are
  followed or copied off-wiki — security advisories (`SecurityAdvisoryApplication.*`) and event pages
  whose text is sent to third parties or printed (`Main.Events.*`); **(2) pages an extension ships**,
  rendered on every install, so the link must resolve from any wiki — the Help panel's tips in
  `Help.Translations` (where a local edit is lost on the next upgrade anyway); **(3) values submitted to
  a third party**, where the field content *is* a URL — the GSoC organization-profile "Blog url" /
  "Feed url" / "Logo url"; **(4) verbatim records** of what someone said or wrote, which a rewrite
  falsifies — `IRC.xwikiArchive*`, quoted user feedback; **(5) the URL as subject matter**, where a
  reference destroys the point — pages arguing CamelCase vs kebab-case URLs, the URL Architecture page;
  **(6) inside `{{{verbatim}}}` or `{{code}}`**, where a link does not render at all; **(7) non-page
  resources** that have no document reference — `/xwiki/resources/icons/…` behind `image:`; **(8) a
  non-`view` action or a query string** a plain reference cannot express — `/bin/login/`, `/bin/Blog/`,
  `?viewer=code`, `?xpage=plain`; **(9) a target that does not exist yet**, which would render as a red
  create-link. Verify (9) before converting (`GET …/rest/…/pages/{page}` → 404), since the resulting
  red link looks like an authoring mistake.
- **A `url:` prefix on the link target does not mean "keep this a URL".** It reads like the writer
  declaring intent, but it is what the WYSIWYG editor emits when a URL is pasted, and it lands on
  internal and external links alike. Decide by the exception list above, not by the prefix.

## Syntax traps: anchors and headings

- **Never put a bare URL in a heading** — the autolinker absorbs the trailing punctuation into the
  href, so `== …look like https://wiki.example.com:80/? ==` loses its question mark, and it poisons the
  generated anchor id. Rephrase the heading and put the URL in the body inside a code macro.
- **Section anchors work, but the syntax differs per page syntax — check which one the page uses.**
  The anchor id is `H` + the heading text with whitespace dropped, letters, digits and `:_.-` kept,
  and every other character replaced by its hex code — so `== My heading ==` gives `HMyheading`, but
  `== "File path too long" ==` gives `H22Filepathtoolong22`. In **xwiki/2.1** the anchor is a link
  *parameter*:
  `[[label>>PageA.PageB||anchor="HMyheading"]]`. In **xwiki/2.0** it goes in the *reference*, behind
  a `?`: `[[label>>PageA.PageB?#HMyheading]]` — the plain `PageA.PageB#HMyheading` renders without its
  fragment. Do not carry one form over to the other syntax: on a 2.1 page, `#HMyheading` appended to the
  reference is parsed as part of the page **name** and yields a red `wikicreatelink` to a non-existent
  page. A page's syntax is not guessable from its age or location — read it (the `syntax` field of
  `GET …/rest/…/pages/{page}?media=json`, or the editor's syntax selector) before editing links.
  Anchors survive on cross-wiki references too — `[[label>>xwiki:Space.Page||anchor="HFoo"]]` from a
  subwiki keeps its fragment.
- **Renaming a heading — or dropping its title — loses the anchor id its old text generated**, and
  nothing warns you: the Backlinks list shows no anchors, and absolute-URL links never appear in it at
  all. Declare the old id on its own line before it, per the guide's
  [Handle the Original Documentation Pages](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/MigrateDocumentation/HandleOriginalDocumentationPages/):
  `{{id name="HOldheadingtext"/}}` (`name` is mandatory, `reference` renders an error box).
  `faq`-field entries are headings too.

## Navigation order — pinning child pages

The documentation navigation panel is a **Document Tree macro**, and an unpinned node lists its
children **alphabetically by page *title*** (not by page name — which is what makes the default order
so hard to predict from a URL). So **finishing a documentation tree includes deciding its order**:
creating or restructuring pages without pinning silently hands the reader an alphabetical one, in which
an advanced "build your own image" How-to can easily precede the pages that tell you how to run it.

The authority is the guide's
[Documentation Navigation Panel](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationNavigationPanel/):
an audience root **must** be pinned as Get Started, then its top-level pages in the order a reader
needs them, then **last** its **type landing pages**, in Diataxis order Tutorial → How-to →
Reference → Explanation; other levels **could** be; and a node is pinned **in full
or not at all**, since a partial pin leaves the rest sorted alphabetically below the pinned
ones, which looks unintentional and confusing.

One further rule, established in practice and **not** stated in the guide:

- **The tree must not contradict the page.** When a landing page's prose links its children in a
  deliberate order, the pin repeats that order rather than inventing a second one. The same applies to
  the **Highlights** field: if it singles out a subset, take them in the pinned order.

A node with a single child needs no pin. For the **mechanism** — where the pin is stored, and why it
must be verified through the tree service rather than by reading the stored value back — see
[[documentation-mechanics]].

**Documentation pages must not appear in the xwiki.org horizontal menu** — that menu is for content
shared across all projects, not project-specific documentation — and **pages that do appear in it
must not have left panels**. Per the guide's
[Horizontal Menu](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/HorizontalMenu/) page.
