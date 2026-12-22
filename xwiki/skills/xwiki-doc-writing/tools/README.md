# Tools for authoring xwiki.org documentation

Five scripts for the mechanical half of writing or converting a documentation tree:
draft the pages as data, check them offline, publish them, prove what landed. The rules the scripts
enforce are the subset of `kb/conventions/documentation.md` a regex can decide — they replace the
tedium, not the review checklist in `references/review-checklist.md`.

They exist because each of these steps has a failure mode that **passes silently**. Every rule below
was added the first time it produced a defect on a live page.

| Script | Use |
|---|---|
| `xwikidoc.py` | REST client for the farm. Imported by the others; usable on its own. |
| `docpages.py` | `lint` \| `preview` \| `save` \| `pin` \| `verify` over a page set held as a Python module. |
| `docshot.sh` | Capture a screenshot at a `size` width with the mandatory red box, and check it. |
| `checkredbox.py` | Prove each screenshot's red box is a closed rectangle. |
| `docplan.py` | `status` \| `brief` \| `next` \| `start` \| `done` over a conversion's `PLAN.md`. Also the plan bookkeeping of `xwiki-doc-export`. |

`xwiki-doc-export/tools/docexport.py` imports `xwikidoc.py` (it reads anonymously: without
`XWIKI_USER`/`XWIKI_PASSWORD` a read goes out as Guest, a write still refuses) and drives `docplan.py`
with `--plan`, so check it too when changing either.

**A second reason these exist: a mechanical question answered by a tool costs one turn, and answered
by looking costs several.** A documentation task runs long — dozens of pages, hundreds of turns — and
every turn re-reads the whole conversation, so the session's cost is roughly *turns × context*. That
is why `docshot.sh` checks its own box rather than leaving you to open the PNG, why `docplan.py
status` is one call instead of a dozen reads of `PLAN.md`, and why `lint` is a batch over the whole
set. Two habits matter as much as the scripts:

- **Never open a screenshot to judge whether it worked** — `docshot.sh` already reported the
  dimensions and the box verdict. An image read into the conversation stays there for every
  subsequent turn, and a shoot-look-adjust loop is the single most expensive pattern in this work.
  Open one only when the question is genuinely about *content* ("is the right menu open?"), and then
  once, not per attempt.
- **Batch the shell.** One script that answers five questions costs one turn; five commands cost
  five, each at full context.

Requirements: Python 3 (standard library only), `agent-browser` for the screenshot pair — plus macOS
`sips` whenever a shot is resampled, i.e. unless it is an `x,y,w,h` region at the target width — and
`~/.xwiki-credentials` (see `kb/servers/index.md`), which `xwikidoc.py` parses itself when
`XWIKI_USER`/`XWIKI_PASSWORD` are not in the environment — never `source` it.

## The page set

Write the pages as a `pages.py` in your working directory — a `<work>/<repo>/<date>-<slug>/`
directory under the work directory the org-wide conventions define, not inside the repo. Drafting
them as data is what makes `lint` possible before anything is saved, and makes a re-save idempotent
afterwards:

```python
EXT = "xwiki:org.xwiki.contrib:application-antispam-ui"
ROOT = "documentation.extensions.admin.antispam"

ALL = [dict(
    space=["documentation", "extensions", "admin", "antispam"], page="WebHome",
    title="AntiSpam", type="explanation", target="administrator", ext=EXT,
    attachments=["home-page.png"],          # files under SHOTS
    summary="Block the pages and users that publish spam, by keywords and by IP address.",
    content="""The [[Foo application>>doc:extensions:Extension.Foo.WebHome]] …""",
    faq="""== A reader's question? ==\n\nThe answer.""",
    related=f"* [[Some Page>>doc:{ROOT}.some-page.WebHome]]",
), ...]

SHOTS = "shots"                             # optional, default "shots"
PIN = {f"{ROOT}.WebHome": ["configure-keywords", "delete-spam-pages-users"]}   # optional
```

`highlights` defaults to `""` — it stays empty unless a page has enough children to need it.
`summary` defaults to `""` too, which `lint` reports: every page needs one (Documentation 1.21+).

Two kinds of page keep an empty `content` and hold their body in an object: a bundled macro's reference
page (such as `"box" Macro`), given `macro=dict(description=…, usage=…, parameters=…, examples=…)` for its
`DocApp.Code.RenderingMacroClass`, and a troubleshooting page, given `troubleshooting=dict(symptom=…,
cause=…, solution=…)` for its `DocApp.Code.TroubleshootingClass`. `lint` checks those fields as if they
were the content (plus, for a troubleshooting page, an Explanation with an empty `content`, all
three fields filled, and no level 1-3 heading in them), `save` creates and updates the object, and
`verify` compares it with the draft.

## The steps

```bash
python3 docpages.py lint          # offline. Iterate until it prints 0 problems.
python3 docpages.py preview       # renders the drafts on the wiki, saving nothing. Same goal.
python3 docpages.py save          # idempotent: only what differs is written
python3 docpages.py pin           # child order, verified through the tree service
python3 docpages.py verify        # independent read-back audit + both checker surfaces
```

A conversion adds a fifth step around them — the plan that carries it across sessions:

```bash
python3 docplan.py status         # FIRST call of a conversion session: the whole orientation
python3 docplan.py start 07       # before working on task 07
python3 docplan.py done 07 "source/latex.txt + inventory, 41 items"
python3 docplan.py brief          # chaining on in the same session: the next task's brief alone
```

`preview` and `save` take page references to limit it to those pages. Add `--pages <module>` before the command to
use a module other than `pages.py`.

Screenshots, per capture:

```bash
agent-browser --session doc set viewport 1440 900 1                # dPR 1, once per shape
./docshot.sh panel-entry 650 0,0,650,300 '.panel li.selected'      # x,y,w,h — 650 = size "large"
./docshot.sh account-list 960 239,60,960,360 'union:#list li a'    # one box around them all
python3 checkredbox.py                                             # a final sweep; each shot self-checked
```

Give the region as `x,y,w,h` rather than `VIEWPORT`: a step's screenshot shows the element plus the
landmark that locates it, so a region is the normal case and a whole window the exception (a
procedure's entry step). A region already at the target width is saved unresampled.

**Never scroll to reach content below the fold — enlarge the viewport.** `agent-browser screenshot
<element>` ignores the scroll offset: it captures the *document* region matching the element's
**viewport** rect, so after scrolling it saves a plausible PNG of the wrong part of the page. Keep
`scrollY = 0` and make the window tall enough instead (`agent-browser --session doc set viewport 1440
3600 1`).

## What each step actually protects against

**`lint`** — the traps that produce a *plausible-looking* page rather than an error: a `type` or
`target` written as a display label (`how-to`, `admin`), which the server stores as is, leaving the
page with no valid type or audience and silently skipping the How-to checks (`save` refuses it too),
a scheme-like token followed by a colon (`image:` emits an empty image reference), an unmatched
`--` striking through the rest of the block, a URL or a macro inside `##…##`, `!=` inside a table row, an inline `{{code}}` literal (the
checker's missing-`language` violation), a single-brace `{macro}` (an f-string field
halves every `{{`, and the halved macro renders as literal text), an absolute URL to a farm subwiki
(renders external and is **never indexed as a backlink**), a `caption` carrying the capture version,
a title repeating the page type or the audience, an image without `size`/`alt`, an attachment
declared but not shown (or shown but not declared), a How-to with no result-step visual or with one
on only a minority of its steps, a topic page (read from the path: directly under an audience
page, so a set holding one page below an existing topic is not mistaken for one) that is not an
Explanation linking to its
Extensions-wiki page. What counts as that visual follows the audience: a **screenshot**, except on a
`target=developer` page, where it is a **code example** — a Developer procedure has no UI to shoot,
and asking it for screenshots is what leaves a correct page permanently reported as broken. Two
rules are advisory: an Explanation that is not a hub and shows nothing at all, and a Reference writing
member-by-member data as a `name: meaning` bullet list instead of a table. Its last two checks are
**cross-page** — several pages opening with the same step, one attachment name declared by several
pages — and are why the whole set is linted rather than one page.

`lint` reads the fields with `{{code}}`/`{{plantuml}}` bodies blanked, and that blanking has to drop
**complete inline pairs from a line before deciding whether the line opens a block**: legacy pages
write an inline `{{code}}` in most paragraphs, and a scanner testing the opening pattern first treats
one as an opener that never closes, blanking the rest of the field from every check.

**`preview`** — what only a rendering shows, found before the page is public or in a Change Request, where
nothing else renders it: a macro that fails (`{{version …/}}`, whose content is mandatory, looks right in
the source) and a link to a page that does not exist, on any wiki of the farm (`doc:extensions:Extension.Foo`
without its `.WebHome`). It posts the draft to the `preview` action, so the page need not exist, and does not
report links between pages of the set. It shows neither the images not yet attached nor the diagrams, which
render asynchronously: those are `verify`'s.

**`save`** — writes attachments *before* content, so no revision is ever saved with a dangling image;
then reads every field back, because **a `202` does not mean the write landed** (a property write
issued right after a content write can be dropped) and a malformed property write also returns `202`
while blanking the property. It creates the two `DocApp` objects a documentation page needs — a page
missing `DocumentationExtensionClass` is incomplete though nothing visibly breaks — and never touches
`DocumentationClass`'s own unused `content` property, which would clobber the page.

**`pin`** — writes `XWiki.PinnedChildPagesClass` on the parent space's `WebPreferences` page, creating
it hidden if the space has none, then asks the **tree service** what it will display. Reading the
stored string back only proves it was stored.

**`verify`** — checks title, content, syntax, hidden flag, object counts and every structure field
against the source, then **both** checker surfaces: the `DocumentationViolationClass` objects, *and*
the rendered HTML — some findings, the mandatory-`size` rule among them, create no object and appear
only as an inline error box, so an object-only check calls a broken page clean. A `{{plantuml}}`
diagram needs a third pass: the macro renders **asynchronously**, so the first HTML holds only
`<div class="xwiki-async">` and neither error marker can ever fire on a diagram. `verify` re-fetches
until the macro output is inlined and then fetches the image itself, which is the only way a page
published with a diagram that renders nothing does not pass every check.

**`docplan.py`** — a conversion spans many sessions, so every fresh session opens by re-deriving
where it is. Done by hand that is `PLAN.md` read in five or six `sed` chunks plus the task file,
then two more reads to update a status cell — a dozen turns before any documentation is written,
repeated for every session of the plan. `status` prints the current task's full brief, the setup
answers, the recent decisions and what comes next, in one call; `start` / `done` write the status
back to `PLAN.md` **and** the task file, which is also the pair that otherwise drifts apart.
`Decisions` and `Open questions` are trimmed to their most recent entries — a conversion accumulates
tens of thousands of characters of them, and the recent ones are the ones a session would otherwise
re-litigate. A session that chains on to the next task already holds all that, so `brief` prints the
next task's brief alone.

**`docshot.sh` / `checkredbox.py`** — the red box is drawn as an overlay appended to `<body>`, never
as a CSS `outline`, which any ancestor with `overflow: hidden` clips into a three-sided box; the
script refuses to shoot when a box falls outside what is being captured, and `checkredbox.py` then
proves the saved PNG holds a closed rectangle. The region is captured by screenshotting a transparent
clip element because the two obvious routes silently do something else: the CLI has no `--clip`, and
macOS `sips -c` crops from the **centre** (`--cropOffset` is a no-op), which yields a plausible PNG of
the wrong part of the page. A region narrower than the target width is refused rather than upscaled
into blur. `docshot.sh` runs `checkredbox.py` on the shot it just took whenever a box selector was
given, so a capture reports its own verdict and a failed box stops the script — the point being that
you never have to open the PNG to find out.

## Notes

- The **form token is session-bound**. `xwikidoc.py` keeps a cookie jar for that reason; without one,
  object writes fail intermittently with `403 Invalid or missing form token.`
- **A server of the farm can ignore valid credentials** and answer as Guest, with a `200`; the session then
  stays on that server, and its writes fail with a `401`. So before the first write `xwikidoc.py` opens
  sessions until the `XWiki-User` response header names the account, and stops if none does.
- The tools send `curl/8.0` as User-Agent, the one Cloudflare lets through (`kb/servers/index.md`).
- A Live Data table on a fetched `/bin/` page shows no rows: they load client-side.
- **A Change Request is created through the application's `/changerequest/` form endpoint — it has no
  REST API** — and these tools do not do it. From a cookie
  session (POST `j_username`, `j_password` and the login page's `form_token` to
  `/bin/loginsubmit/XWiki/XWikiLogin`), POST the hidden fields of the
  `/bin/edit/<Space>/<Page>?editor=wiki` form with the new `content`, `docReference=<wiki>:<Space>.<Page>`,
  `crTitle` and `crDescription` (`crDraft=1` for a draft) to `/xwiki/changerequest/<wiki>/create`: the
  302's `Location` is the Change Request.
- A conversion also has to finish the **original** page — strip its prose, wire its "Documentation"
  button, delete its attachments, triage its backlinks. That is `kb/conventions/documentation-migration.md`
  and the `xwiki-doc-convert` skill; these tools do not do it for you.
