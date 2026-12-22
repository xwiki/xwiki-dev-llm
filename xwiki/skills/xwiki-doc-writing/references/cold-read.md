# The cold read

Whoever wrote a page knows what it means, so cannot see what a reader will not understand. A **fresh
sub-agent** can. It gets only the drafted pages with their title, type and audience: no code, no legacy
page, no web, no explanation from you. It reads each page as someone of that audience who arrives from a
search engine, and reports, quoting the page:

1. **Purpose** — what the page is for, in one sentence, and whether its first lines say so.
2. **Not understood** — terms, abbreviations and references this audience may not know and that are
   neither explained nor linked, and what had to be read twice.
3. **Empty sentences** — every sentence that gives no fact, no consequence and nothing to do: a general
   truth, a metaphor, a clever turn of phrase, a value judgement, importance stated instead of explained.
4. **Type** — whether the content reads naturally as its type, or is forced into it (options written as
   steps, a "result step" that is not one), and which type would fit better.
5. **Relevance** — what would be just as true without XWiki, and belongs in another product's
   documentation.

Ask it to say "nothing" rather than invent a finding. A small edit to an existing page does not need this.

## What to do with the findings

- **Rewrite or delete an empty sentence.** Delete is the default; replacing it with a better-sounding one
  is the same defect.

  > A wiki is a server that invites people to write to it, which is what makes its security the
  > administrator's business.

  says nothing an administrator can use. "XWiki lets users create content and, if they have the right
  to, run scripts. This page lists what to configure to limit the risks." does.
- **A type that feels forced is the developer's decision.** Do not switch it silently, nor rephrase until
  it fits: stop and ask, with the type you suggest and what it changes (title, page name, structure).
- **Content that is not about XWiki** is replaced by a link to the other product's documentation, keeping
  only what XWiki needs from it (the file permissions, the ports, the setting and its value).
- **A rewrite can introduce an error.** Check the changed claims again
  (`xwiki-doc-convert/references/fact-check.md`), so run the cold read before the independent fact-check.

The criteria come from the guide's
[Documentation Style](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/DocumentationStyle/) (*Plain Writing*, *Relevant Content*)
and [Apply Diataxis](https://dev.xwiki.org/xwiki/bin/view/Community/DocGuide/Diataxis/ApplyDiataxis/).

The cold read does not replace a human reading the page: say in the Change Request that none has yet (this
plugin's own rule, not the project's).
