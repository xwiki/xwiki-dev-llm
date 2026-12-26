## What to look for: architecture to improve

Where the code is cut in the wrong place: a change that should be made once has to follow several classes, a class or a page that does several unrelated things, a class that callers can only use by knowing what is inside it, a class or a component that only passes calls on, an extension point that nothing varies across, a module that needs another one's internals, Java logic that no test can reach without building half of XWiki around it. Duplicated or unused code, and logic in a wiki page, are another kind of search: leave it out, unless it comes from such a cut.

Judge with the questions of `kb/architecture/module-design.md` in the plugin's knowledge base, and with what it says of components, modules and backward compatibility. That file keeps a review of a change to what the change adds: here, the person asked for the whole extension, so apply its questions everywhere.

Start with where it pays off: the files that change most often, and together, in `git log`, and those that the most bugs were fixed in. Code that nobody has touched for years is not worth a better shape.

The proof is what the present shape cost. Give at least two past changes, by commit, that had to touch several places or that broke one of them because of it, or a bug that you show and that it hides; for logic that cannot be tested, the test that you tried to write and what stopped it. Then give the shape you propose, in enough detail to judge it: which class or component has what, what its callers call, which code goes away, which tests become possible, and what happens to the public API that other extensions use. Write the smallest part of it and build it, to see that it holds.

Report only what makes the next changes clearly easier, for a cost that the finding states. A design that you would have made otherwise is not a finding, nor is a principle that nothing suffers from. When several shapes are possible, say in `why` that there is a choice to make: the person makes it.
