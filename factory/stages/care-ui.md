## What to look for: problems of the pages

An XWiki with the extension, as built from this code, runs at http://localhost:8080/xwiki/. The user `Admin`, password `admin`, has all rights; create other users when what is shown depends on rights.

Use the extension as its users do, on each of its pages, macros and forms, with content of your own. Look for: an error in the page, in the console or in the network log; a text that is not translated or that shows code; something cut, overlapping or out of place, also in a narrow window; what cannot be reached or used with the keyboard alone; what a screen reader could not name, such as a button or a field without a label; a page that says nothing after an action, or loses what was typed; what works otherwise than the rest of XWiki does for the same thing.

The proof is the steps from a new page, exactly enough for someone who cannot ask you, what you saw and what you expected, and a `picture` that shows it. Do it twice. When XWiki itself does the same without the extension, it is not a finding.

Source `~/env.sh`, then use `agent-browser`, whose `skills get core` explains it. Read `references/agent-browser-xwiki.md` and `references/tours.md` of the `xwiki-manual-test` skill first. Load `xwiki-rest-api` before you create content over REST: a write needs its form token. Look at a picture only when what you judge is how something looks.
