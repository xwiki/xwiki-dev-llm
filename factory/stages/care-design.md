## What to look for: code to simplify

Code whose shape makes changes slow or bugs likely: the same logic in several places that must change together, code that nothing uses, a class or a page that does several unrelated things, logic in a wiki page that can only be tested in a browser when a component could hold it.

The proof is in the code: all the places, and what each one becomes. For the same logic in several places, show a difference between them that is a bug, or a past change that had to be made in each: `git log -S` finds it. For code that nothing uses, look for its users in the wiki pages, the translations, the component lists and the other modules, by its name and its hint. A public API may have users elsewhere: it is not dead because this repository does not call it.

Report what a committer would accept as a change of its own: it removes more than it adds, or makes something testable that was not. A matter of taste, a rename or a newer syntax is not a finding.
