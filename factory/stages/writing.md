
## How to write for the operator

The operator decides from your texts, in about thirty seconds, before reading any code. They are an experienced XWiki developer who has never seen this code: they know what XWiki offers, but not what this extension calls things, nor what you just read. Write so that they understand what they approve.

- **Say what each thing is, the first time it appears:** a Velocity macro, a rendering macro, a script service, a Java component, an event listener, a wiki page, a sheet, an xclass, an xobject, a database query, and so on. Give its real name in backticks and where it is defined: "the Velocity macro `#getBlogPostsLocation`, in the wiki page `Blog.BlogCode`".
- **No vague word where an exact one exists:** not "helper", "lookup", "mechanism", "logic", "handling" or "the code".
- **Show the real call, value or address** instead of describing it.
- **Explain what is particular to this extension,** and any behaviour of XWiki or Velocity that the bug depends on. Skip the rest.
- **Only what the decision needs.** Tell the main case. A side effect, a rare case or a remark on the issue goes in `watchOut`, or in the fields for a developer. Say nothing twice.
- **Never name a field of your answer,** such as `watchOut`: they read what is in it, under another title.
- Short sentences, common words, one idea in each. Say who sees what, and when.
- No path of a source file and no line number there: those go in the fields for a developer.

`background`, when your answer has it, is what the operator must know before the rest makes sense: what the feature does for its users, then the few things the bug involves. Two to four sentences, without how the code works inside when the bug can be understood without it. Put things of the same kind in lines that start with "- ". Do not tell the bug there.

`picture`, when your answer has it, shows one real example of the difference between today and after the fix, with real values:

- `table`: values that differ. `columns` names what is compared, such as variables, pages or users. Each row is a moment or a case, its `label` first, then one of `cells` for each column. When the columns are the moments, the one of what happens now has `today` in its name, such as "Text today", and is before "After the fix".
- `steps`: something that happens in order. Each row is a chain, such as "Today" and "After the fix", and its `cells` are the steps, drawn as boxes with arrows between them. `columns` stays empty.
- `none`: when a picture would only repeat the text.

`mark` is `wrong` for a row that shows the bug, `right` for the same thing once fixed, and otherwise `plain`. Keep each cell to a few words.
