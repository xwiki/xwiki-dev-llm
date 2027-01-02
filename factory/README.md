# XWiki software factory

A command-line tool that takes an XWiki extension's JIRA issue to a reviewed pull request, with a human deciding at fixed points.

> **Experimental, and a work in progress.** Commands, configuration and saved runs can change at any time. It has taken a few issues to a merged pull request so far, in XWiki Platform and in extensions. It takes the issues of any repository of `xwiki` or `xwiki-contrib` whose issues are in JIRA or on op.xwiki.org. It has run only on a Mac with Apple silicon. It also has the tools and the images for an Intel or AMD processor, which nobody has tried yet: `node factory/factory.mjs template`, then `check`, are the first things to run there. It works under your name and spends your Claude credits, up to $25 a run by default. It is not shipped with the plugin.

**New to it? Start with the [guide](GUIDE.md)**: what you need, the setup, your first issue and a day with it. This page is the reference.

## What it does by itself

**Nothing is published without your click**, with three exceptions: an issue it works on is assigned to you in JIRA when nobody has it; once your pull request is open, it [answers easy comments by itself](#after-publishing); and once it is merged, a [backport that you already agreed to in it](#after-the-merge) goes out. The factory merges only a fix that you told it to merge. It works in this order: Triage reads the issue, Reproduce writes a test that fails because of the bug, Fix corrects it, Verify builds and tests it, other sessions review it and try it in a running XWiki, and Publish sends it. Respond then watches the pull request, and once it is merged the factory follows CI on each branch that has the fix.

## Run an issue

```
node factory/factory.mjs template   # once, and when it says the template is out of date
node factory/factory.mjs
```

A board opens in your browser. Every issue is a card in the column of its stage. The first column, **Before an issue**, has what has none yet: a forum topic that you work on with Claude, a spec, a search for problems. A pull request that you work on with Claude is under *Review*, with or without an issue. **An orange card waits for you**, and says what for: these come first in their column, those that stopped before the others. What you put off is folded under *For later*. Above the columns are how many cards wait for you, the quickest one, and how much is **not started**: what waits for you elsewhere and is not on the board, which [everything that waits for you](#everything-that-waits-for-you) shows. To start an issue, open **Start something new** at the bottom and write its key or its address. The same field takes the address of a pull request, which the factory finishes or that you work on with Claude, the address of a topic of the forum, and an idea in your own words. It says what it understood before you start. Click a card for its page: each step of the run, what Claude and the builds are doing at this moment, and the questions as buttons. A notification tells you when one needs you.

**The factory also suggests issues.** While nothing on the board waits for you or for Claude, it looks in JIRA every hour for new bugs that nobody has, in the projects of `repositories` in `config.json`, and gives each one a Triage: what you have started comes first. The bugs reported meanwhile are not lost. *Suggest issues* does the same at any time with some of the backlog, starting with those that people voted for. A suggested issue then waits for your decision, whatever its risk, and only counts as under way once you accept it. At most three come at once, so nothing is spent on what nobody reads. `intake` in `config.json` sets this; without it, the factory only takes the issues you type.

**It fixes the easy ones without you.** Before you leave for the night, say how many fixes you want to find and of which projects, then click *Fix them*. A session reads the last 200 open bugs that nobody has and chooses those that look the easiest to fix and to review. Each goes from Triage to a fix that waits for your review, without a question. One that is high-risk, to be discussed on the forum, already fixed or impossible to reproduce waits for you, and another takes its place. `easy` in `config.json` sets the most you can ask for.

Claude builds and tests one issue at a time, as that takes much of the machine. Meanwhile, it can read another one: the Triage, what you read first, the texts of the pull request and the closing of an issue need little, and have a line of their own. The answers of a discussion, on the issue or on [the fix](#review-the-fix), come at once. The others wait for their turn, for you or for their pull request. The Triage of an issue you started goes first, then the issue that is nearest to its end, and the suggested ones last. The board is served by the command itself, to this machine only, so it stops with it. Run the same command to pick up every issue where it was, but for those that you stopped.

`node factory/factory.mjs run BLOG-272` shows that issue alone.

It reads the issue without logging in; a confidential one is worked on privately, as said below. It refuses one that is closed, assigned to someone else or named by an open pull request, unless that one is for another issue and only mentions it in its text: Triage then reads it. The first time an issue is assigned, it asks whether that is you, and remembers your JIRA username. Then a Claude session reads the code in a sandbox, and explains the bug to a developer who does not know the extension: the background, what goes wrong, an example drawn as a table or as steps, the cause, who is affected, the planned fix and what must be true once it is done. You decide, with its evidence at hand. The plan and the fix are explained the same way, by the rules of `stages/writing.md`. Instead of deciding, you can discuss it, for example to say that the issue is a duplicate or that the risk is not right: Claude answers, and corrects its explanation and what it proposes for JIRA. When you both agree that another issue should be closed, such as a duplicate of this one, a button closes it, after you see what changes in it. You can answer later: the same command asks again. `run <KEY> --restart` starts afresh, as does *Start again* on its page, while the factory asks about the Triage or once the issue is refused.

Triage also checks the fields of the issue: type, priority, affects version, component, labels, links, and whether the description is enough to reproduce the bug. It also says when a proposal on the forum is recommended before the change, and whether it found one: you decide whether to go on without. **Prepare the proposal** has Claude show you the possible designs, with mockups when users would see the change, and write the text. **Post the proposal** then shows its title, its tags and its text, which you can edit, and posts it on forum.xwiki.org under your name, with the pictures, when you click *Post it*. That needs the forum credentials of `docs/setup.md` in the terminal where you start the factory; they never enter a sandbox. The issue then shows **Waiting for the forum** and leaves what waits for you. The factory looks at the topic every 30 minutes, without a Claude session, and asks you again when someone else answers, or after 7 days (`forum` in `config.json`). **Have Claude read the answers** tells you who agrees and what is asked, and corrects what it proposes; you then accept, or wait more. You can also accept without waiting. Once you accept the issue, it shows each correction with its reason, and you choose which ones to make in JIRA. That needs `JIRA_API_TOKEN` in the terminal where you start the factory: it makes them under your name, and the token never enters a sandbox. Without it, you get the list to correct yourself.

When there is nothing left to fix, for example because another issue already fixed it, Triage says so and why, and offers to close the issue: the resolution, a link to the issue that settles it, the fix version, the documentation fields and a comment, as the knowledge base says. You see all of it first, and choose what to do. An issue that the factory does not take is listed with the reason under *Just ended* on the board, then in *Past issues*.

Once you accept, the factory assigns the issue to you in JIRA when nobody has it, with `JIRA_API_TOKEN`, so that the team sees it is taken. When that fails, it tells you why once, and tries again at each start and before it opens the pull request. If you end the run before a fix, it is nobody's again. A second session then writes the test. The factory runs it on the unfixed code, in a clean sandbox where no session ran: with the other tests of its module, then alone. It counts only if it fails both times on an assertion, no other test fails, and only tests or a `pom.xml` changed. Otherwise the session gets the reason, up to three attempts. The run's folder then holds `reproduce.md` and the test, as `reproduce.patch`.

An issue can also ask for **a test that is missing**, for code that is right. The second session then writes it, and makes a deliberate mistake in the code. The factory checks that the new test catches the mistake, that no other test of its module fails because of it, and that everything passes without it. For a test with a browser, the module with the mistake is built first, the test must fail twice, and only the older tests of its class are looked at to see whether they catch the mistake too. The mistake is kept in `mistake.patch` and goes nowhere. There is nothing to fix, so the test goes straight to the review, then to you.

A high-risk change then gets a plan, which you approve, send back or refuse before any code is written: one to a public API, a legacy module, a data migration, how the UI is meant to work, or what protects XWiki, such as rights or escaping, when the change makes it looser. The plan says what could go wrong and what protects from it, and is kept as `plan.md`. A vulnerability in a public issue stops the run, as said below. A change that needs several repositories or a refactoring first, is refused.

**An issue can also ask for something new.** There is then no bug to reproduce, so the factory never starts it by itself, and its plan always waits for you, high risk or not: it says what will be built, and draws each page that changes, next to the one of today. The tests are written with the code. The factory runs them without the change too, where they must fail or not even build. At the end, the review page has a mark for each thing that Triage said must be true, and the decision needs your full review. An issue that leaves open what to build, or that is too big for one pull request, is refused with what to decide or cut first.

The next session makes the fix, following the plan if there is one. The factory then checks, in this order, and sends what is wrong back to the session, up to five attempts:

1. **No check got weaker.** It refuses a change to the test that proves the bug, a deleted or disabled test, a lower coverage ratio, a silenced rule or a skipped check. An existing test can change only with a reason, which you see.
2. **Each new unit test fails without the fix.** One that passes there says nothing about the fix. It is refused, unless the session says what existing behaviour it keeps, which you see.
3. **The build, unit tests and quality checks** of the changed modules, in a clean sandbox. The Reproduce test must be among those that pass.
4. **The functional test** that covers the change, with a browser, when the change shows in the UI or is high risk. A red one is tried once more. When it needs a Docker image that the Java code of the main branch of an `xwiki/*` repository names, or another version of one that the tests already use, as after XWiki upgrades its test framework, the factory loads it by itself. Any other image missing from `images` in `config.json` stops the test, and the fix then needs your full review. It is not run again when a correction only changes unit tests. When only a browser can show the bug, the test that proves it is one of these: its class runs twice without the fix, where that test must fail, then with it.

A change that only now turns out to be high risk goes back to a plan, and so does one whose approved plan did not work. At the end, the folder holds `fix.md` and `fix.patch`.

A Mac does not go to sleep by itself while a sandbox works. When you close the lid, the work waits, and goes on when you open it: the time asleep does not count against a stage. When the screenshots or the manual test could not be done, *Try it in XWiki again* does them again.

## One decision for a usual fix

Your time is what limits how many issues get fixed, so a usual fix asks for it once. The factory starts a low-risk issue without asking, unless a proposal on the forum is recommended first or something is to be settled, such as an open pull request for another issue that already fixes it, and goes on up to a fix that passes every check and the reviewer. Then its page shows what the fix changes, what proves it, the code, and the texts that would go out. **Merge it once its checks pass** lets the factory do all the rest:

1. It corrects the issue in JIRA as shown, and opens the pull request under your name, assigned to you.
2. It merges the pull request once ci.xwiki.org has built its last commit and every check passes, and only that commit. A comment or a red check that needs something, and a commit by someone else, cancel this. Once that is dealt with, you merge it yourself or click *Merge it once its checks pass* again. *Leave the merge to me* cancels it too.
3. It fills in the issue in JIRA and closes it. It still asks when there is a choice of version, when JIRA lacks the version, or before replacing what a person wrote.

**Ask someone to review it too** is for a fix that a person who knows the code should see. It is offered for any fix, and for a pull request that is open already:

- The page suggests who made most of the last changes to the same files, with the person who reported the issue first when they are one of them. Or you type a name on GitHub. Someone that GitHub cannot ask is refused before anything is sent.
- When you choose a person, the pull request opens under your name, and GitHub notifies them. The factory sends no reminder. It tells you once when they have not answered after `days` in `askedReview`, when their review is dismissed, or when they are not a reviewer any more.
- What they write comes to you as [any other comment](#after-publishing). The factory [answers what is easy by itself](#after-publishing), and you agree to the rest before it goes out. It then asks them to look at the new commit.
- The factory merges only the commit that they approved, once its checks pass. A comment or a red check does not cancel this merge, since it waits for their approval anyway. When you decide about one, *leave it as it is, and do not merge it* takes the merge back. You can stop waiting for them (you then merge a fix that is not usual yourself), ask someone else, or take the merge back. If you ask someone else, GitHub still shows the first person as asked.

**Leave the merge to me** sends what the page shows, and you merge when you want. Besides asking someone else to review it, it is the only choice, with the reasons, for a fix that is not usual: high risk, more than `codeLines` lines of code outside the tests, without the comments, a changed existing test or build file (new tests in an existing file with the functions and types they use, whole statements added to an older test whose code all stays and still runs, new methods in a page object, a higher coverage ratio, and an XWiki module used only by the tests do not count), an important finding that is still open, a visible change without a screenshot, a fix that could not be tried in a running XWiki, something that still looks wrong in XWiki, or replies to people. Remove `oneDecision` from `config.json` to be asked before each step instead.

**What asks for your full review can follow your results.** *Past issues* counts, for three of these reasons, the merged fixes that you reviewed because of it, and which of them you had changed or went wrong after the merge: a fix of up to twice `codeLines`, an older test that changes and keeps all its checks, and something that changes and that nobody asked for. Once ten in a row changed nothing, *Stop asking for it* makes such a fix a usual one. The factory never decides that by itself, and asks again after the first fix that shows it was needed. The other reasons always ask, as they say that something is wrong, was not checked or makes a check weaker.

The project's [AI Policy](https://dev.xwiki.org/xwiki/bin/view/Community/AIPolicy) wants a human to review and merge what an automated agent proposes. This button is your decision to merge one commit that you have reviewed, carried out later under your account, so read what the page shows before you click. The policy does not say whether such a delayed merge is enough: if you doubt it, use *Leave the merge to me*.

The page and the board also count your time and your answers on each issue. The time is what you spend on a page that asks you something, and in the diff viewer, but not on GitHub or in your editor. It shows whether the factory really saves you work.

**At most `maxUnderWay` issues at once**, five by default. An issue counts from its start until it is merged, refused or taken off the board; an easy one, whose number you chose, only once it has a pull request. One that waits for the forum, or for the review of someone whom you asked, does not count meanwhile. Beyond that, the factory starts nothing new: more pull requests than you can look at help nobody.

## Review the fix

A session that did not write the fix reads it first. It gets the issue, the code and what the checks measured, but not the author's explanations. What it finds, small remarks included, sends the fix back once by itself. The author can also refuse a finding, with a reason. You then see what is still open and why: on the page, in `fix.md` with the details, and on the lines themselves in the browser.

In a column, the fixes that wait for you come **the quickest to review first**: those with nothing left to decide, then those that change the fewest lines of code, tests apart. Each says how many lines and points there are to read, and how many of the things expected are true. Once you have answered, the page of an issue leads to the next one that waits. The page is made to be read at a glance. It starts with one sentence on what users get and **what was expected**, the few things that Triage wrote before any code, each with a tick when it is true: seen in XWiki by the session that tries the fix by hand, or else found by the reviewer. They are one line to open when all were seen in XWiki and there are screenshots. Then comes **what differs on the screen**: only the part of the two screenshots that changed, side by side and framed; what something new only pushed down is not framed, and nothing is when most of that part changed. Buttons show one of them alone, always in the same place, and *Whole pages* shows them entire. Without a screenshot, a table of examples takes that place. Then come what to watch out for and **what was checked**, a few words each. Green is all right, and orange means that you have something to decide. The rest is grey: a small remark that stays open, or what was wrong without the fix too, for another issue. When the factory offers to merge at once, what to watch out for is grey too, as *Good to know*. Each opens on its details. Last is **the code**. When it is long, the reviewer, which did not write it, says **where to look**: up to five places in the order to read them, each with what to check there, on its line too. Then comes the file with the most to read first, with the words that changed in a line marked, and the tests at the end. Each new test is one line, its name as a sentence, that a click opens; one that passes without the fix too says so. What changes in an existing test is always in view. What only changes imports is folded. In a new file, the license, and the copy of the xclass that each xobject of a wiki page has, are one line that a click opens. The background, the texts that go out and the discussion are folded.

One of these lines opens a table of **what the reviewer checked**: behaviour, tests, security, performance, compatibility, accessibility, layout, translations, design and XWiki conventions. For each one, it says whether that was checked by running something or by reading the code, and what it showed, or why it was not checked. The reviewer fills it in, so it tells you what it claims to have done. It works before XWiki runs with the fix: the layout and the translations that it could not see count as checked once another session tried the fix in XWiki. The builds and tests that the factory ran itself are listed apart.

To know what the tests are worth, the reviewer makes **up to five mistakes on purpose in the new code**, one at a time, and runs the tests each time. The page says how many they saw, and lists those that no test saw first.

The reviewer also names **what else uses what the fix touches**, up to six things, such as editing a comment with another editor. When a functional test covers one, the factory runs it with the fix, up to `most` of them, and without it when it fails: a fix that breaks another feature goes back to its author before you see it. The page lists each one with how it was checked. What was not checked, or still breaks, asks for your full review. A functional test of the fix that could not run is tried again then, and at the next start of the factory a day later, or once another Docker image is known, as what it missed may be there. It is set by `uses` in `config.json`.

When users may see the change, the page also shows **screenshots without the fix and with it**. In one more sandbox, the factory builds the extension both ways, installs each in an XWiki of the version it is made for, and checks that each XWiki has the right build. A session then creates the same content in both and takes the same picture, after reading in the page that what must differ does. When the change only shows after users do something, such as typing in a field or opening a menu, it also takes a picture of both after each step: buttons above the pictures go from one step to the next. For a movement that no picture shows, such as something dragged, it records a short video of both, which *Play both* starts together. The videos stay on this page: the pull request has the pictures. This takes about four minutes.

The session also looks at each picture for anything wrong, and compares with the XWiki without the fix. What the fix causes goes back to the session that wrote it, with the pictures. The corrected fix is then checked, reviewed and shown again, up to `rounds` times (two by default). When the review of what was written because of this finds something important, it goes back once more, beyond the usual number of reviews. You only see what is left, with the author's answer. What was already wrong is not corrected in the same pull request: the page lists it, and you can create an issue for it from the discussion.

In the same sandbox, once the pictures look right, or at once for a fix that changes no page, a session that has never seen the code then **tries the fix by hand**, as an expert tester would: first what the issue says, then what the fix may have broken around it. The code is removed from the sandbox first. The page opens with **what changes for users**: each case, without the fix and with it, with what differs marked. A change that the issue does not ask for comes first and asks for your full review. The other things it tried are a line to open, with what it did not try, and what is wrong with the steps to see it. Another line says whether it was tried from the angles that testers forget: with few rights, in another language, on a narrow screen, with the keyboard, in a subwiki, with older content, and when what the user does fails, which the server's log must then tell. What the fix causes goes back to its author, as for the pictures. It is set by `try` in `config.json`; without that part, nothing is tried by hand.

**Try it yourself** opens these two XWikis in your browser, without the fix and with it, already logged in as `Admin`. No session works in them, so they cost no tokens. They start in a minute or two from what was built for the screenshots, which the factory keeps with the issue until it ends; otherwise it builds them again. Only this machine can reach them, one issue has them at a time, and they close after an hour or when the factory stops; what you did in them is then lost.

Last, a session **checks what you read first**. The author of the fix wrote it before the reviews and the trials, so it can say more than what was seen. This session compares each sentence with the code and with all that was found since, corrects it, and warns you of what could change your decision: a part of the issue that is still wrong, a question that nobody answered in it, or what nobody checked. When a session can check it, with the real extension that the issue names or a database that fails, the factory has it checked at once, one time for each issue: the fix goes back when it is wrong there, and what you read is corrected otherwise. That costs about $3. It has as much of the machine as a stage that builds, so it waits for its turn; `check`, under `discuss` in `config.json`, caps its cost and its time. The first session also says where XWiki already does the same, or which simpler way was left out. And it says what follows if the change turns out wrong once merged: who would meet it, and whether a revert is enough. It ends with **what it would do in your place**, and why:

- *merge it*: you read the reason first, next to the button.
- *correct it first*: the factory has it corrected at once, one time, before you see the fix. When it says so again, the page proposes it to you.
- a question, when only you can settle it. The page then proposes no answer, and says what Claude would answer.

*Past issues* counts how often you decided the same, so that you know how far to trust it. *Summary* on the page shows what it corrected, and why. It usually costs $0.50 to $0.75, and `sum` in `config.json` caps it.

Without a picture, for example because the build failed, the page says why and the fix gets your full review. Publishing adds the screenshots to the pull request, which needs `gh` 2.99 or later, and to the issue in JIRA, which needs `JIRA_API_TOKEN`. They are taken again when a correction changes more than tests, but the pull request and the issue keep the first ones.

The folder `review` of the run then holds the whole code with the fix applied, uncommitted. Read it with any tool you like, or from the factory's page:

- **See the full code and comment** shows the changes with [difit](https://github.com/yoshiko-pg/difit). Comment on lines, then close the page. It is installed on first use, from the versions and checksums in `review/package-lock.json`.
- **Open it in your editor** opens the whole project: set `XWIKI_FACTORY_EDITOR` to its command, such as `idea` or `code`. Comment by writing `REVIEW: your remark` in a comment of the code, or correct the code yourself. The factory warns you first when the fix changes a build file, which an editor may run.

A page of an issue has its steps at the left, each with its state. It opens on the step where the issue is, which starts with what is asked and all the answers, or with what the factory is doing. Under it, tabs keep each part short: what changes, the checks, the code, the texts that go out, the discussion. A step that is over shows only its own content. The address of the pages stays the same after a restart, and what was at work goes on by itself. When `master` has a newer version of the factory, the board says so. *Update it once the current steps end* then starts nothing new, waits for what is at work, and restarts with that version. A step that waits for your answer is done again afterwards, if you did not give it. It leaves alone a checkout on another branch, or with commits of its own.

While Claude works, **Stop here** ends the stage at once: what earlier stages did is kept, and the issue waits until you click *Go on*. **Take it off the board** does the same and removes it from the board.

**When an issue stopped,** by you or because a stage could not go on, its page says why, and you can ask Claude about it there, or say what to do instead: the stage reads that when you click *Go on*. A stage that finds that the issue or its fix is about a vulnerability also stops, as a public pull request would reveal it. You then choose: **Go on privately**, or **Go on in public** when you judge that it is no vulnerability, or that anyone may know of it.

**Only a committer who can read the private repository `xwiki/xwiki-dev-security-llm` can have the factory work on a vulnerability.** The factory asks GitHub each time such a run starts: whether you can push to the repository to fix, and whether you can read that one. Anyone else is told to report it to security@xwiki.org.

**A vulnerability is worked on privately:** a confidential issue whose key you give, which is read with your `JIRA_API_TOKEN`, or a run that you had go on privately. It has the same steps, and always a plan, with these differences:

- It stays private when you start it again. A run that stopped at a vulnerability before you chose also starts again privately, unless it cannot be private.
- Its sessions have no web, and use the skills of the private plugin `xwiki-security`, which must be installed where you start the factory.
- Nothing of it is public: no pull request, comment, forum post nor reviewer, and nothing on its issue when that one is public, but for who has it. When you review the fix, a button has Claude prepare the confidential issue of a vulnerability that has none. You read it, then create it.
- The board and the past issues only show its key and "Private work", and no lesson is drawn from it.
- When you approve the fix, **Send it to a private fork** has Claude write a draft security advisory, and a commit message that does not tell of the vulnerability. You read and edit both. On your click, the factory then creates the advisory on GitHub with its private fork, lets the security team read it, opens the pull request in that fork, and puts the address of the advisory on the confidential issue. An advisory that is already there is used. GitHub needs an administrator of the repository, or a security manager, for that.
- GitHub runs no check in a private fork: those of the factory, before your review, are the only ones.
- The page then lets you ask for a correction, which goes to the same pull request, or **Merge it**: never from GitHub, whose message would tell of the vulnerability. You read the message of the public commit first. The factory puts the fix on the main branch as one commit, over what is there now, and refuses if someone changed the pull request since you read it.
- After the merge it follows the builds, closes the issue and prepares the backports, as for any fix. Each backport is a commit on its branch once you agree, without a pull request. On an issue that is public, only the fix version, the resolution and who has it change.
- What GitHub and XWiki do not let it do is listed at the end: delete the private fork, import the advisory in the Security Advisory Application, then publish it at the date of the security policy.

The **Discussion** tab (**Discuss**) lets you talk about the fix before you decide: ask why it is done that way, or suggest something else. The session that wrote the fix answers, with all it knows, in as many messages as you want. It changes nothing meanwhile. The page lists what you agreed on, and **Apply what we agreed** sends the fix back with that. When Claude recommends a change, you need not answer "yes": the button is then **Do what Claude proposes**, with what you agreed on before.

The Triage and the plan of a high-risk change have a discussion too. The session that wrote the plan answers, looks again in the code when needed, and changes the plan where you agree: *The plan* shows it as it is now, and you approve that one. *Send back* has another plan made from the start.

When your message on the forum says from which day the fix can be merged unless someone objects, the fix **waits for the forum**: its page and the board say that day. The factory looks at the topic every 30 minutes, and does not merge the fix before that day. When someone answers, a session without any tool reads it (`read` of `forum` in `config.json`). An answer that asks for nothing, such as a "+1", changes nothing, and the page tells who said what. You are asked, with a summary, about an objection, a request, a question, or when Claude hesitates or cannot read it. You can review the fix and open its pull request meanwhile, but nothing presses: the board has it under *Waiting for the forum*, not in what waits for you, until that day or an answer that needs you.

Claude also **prepares what goes elsewhere**: a message for the forum or for an issue, with its pictures, and the other issues that the same fix solves. So you can write all that you want at once, such as "post it, take XWIKI-2 too, then change the code". The end of the discussion then shows each thing whole (**Read what is ready** goes there), and nothing is sent or changed before you click:

- **Do all of this** posts the messages under your name, assigns the other issues to you and links them, then has the fix changed. When something cannot be done, it stops before the fix changes, says why, and keeps what is left.
- **Read the message again, then post it** lets you edit a message first, or drop it. A message is not posted when someone wrote in the topic since Claude read it: you are told, so that you can read that first.
- **Solve the other issue with this fix too** only takes that issue. The pull request names it, and it is closed as Solved By this one after the merge.

The usual answers, such as **Approve**, are beside it.

The reviewer is told of what you agreed on. When the page lists what nobody checked, **Have Claude check this** asks for it in the same way, and Claude tries in an XWiki what shows there. What you read first is then corrected from its answer. Under the older problems, **Have Claude prepare the issues** asks for the issues of those that nobody reported. Once such an issue is created, **Have the factory fix it** starts on it. When something belongs in another issue, such as an improvement, ask Claude to prepare it. **Create the new issue in JIRA, after you check its text** shows its text, which you can edit. The factory then creates it in JIRA under your name and links it to this one, which needs `JIRA_API_TOKEN` as above. An answer is cheap within an hour of the previous one. After that, Claude reads the whole session again, which costs more.

In these discussions, Claude can show you more than text. Ask for mockups, a diagram or a comparison: it makes them in its sandbox, looks at them in a browser, and the page shows the pictures and HTML pages under its reply. Other files can be downloaded. They are kept in the folder of the run, and Claude can change them when you ask. Because a session may have read texts that anyone can write, an HTML page is shown without its scripts, loads nothing from the web, and cannot reach the page of the factory. A mockup is a drawing: only the screenshots of the fix come from a running XWiki.

Then **Approve**, or **Send back** with all you wrote. On the page, comments that you made on the code wait above these buttons, which then start with *Send back with your comments* and *Get an answer first*. The session of the fix goes on from your copy, or a new one that reads what was kept when that one is long and waited for more than 50 minutes (`longSession`): Claude would read all of it again, for several dollars. It answers each comment, and the result passes every check again before you review it. If a test that proves the bug changed, it must fail again on the unfixed code.

## After publishing

The factory reads the pull request, without Claude, until it is merged or closed: every minute while its checks run, then every five minutes. While it only watches, you can run another issue. If you click **stop watching**, it stays so when the board is started again, until you click **go on**. A Claude session starts only for something new, and proposes one of these for each red check or comment:

- **Correct the fix.** It goes back to the Fix stage, passes every check and both reviews again, then it goes out as one more commit. A finding of SonarCloud is settled this way too, even when it is older than the fix or wrong: merged as it is, it could turn the build of the main branch red. A rule that is wrong there is silenced in the code with its reason, which your review shows first, and never on SonarCloud.
- **Leave it, and say why:** the failure is not caused by the fix, the code is right as it is, or it belongs in another issue. The page shows the evidence and the reply, and its buttons say what goes out.
- **Nothing to do:** a comment that asks for nothing, such as *LGTM*.

**Ask Claude for a correction**, at any time while the pull request is watched, sends the fix back with what you write. You review the result before it goes out.

You are not asked when nothing is to correct, to answer nor to decide: only such comments, and red checks that are proven not to come from the fix. The page still shows them, and you are told about a red check, and about such a comment when the factory is to merge.

**What is easy goes out without asking you**, under your name: the reply to a comment, and the correction that it asks for. You are told afterwards, and the page shows what was sent. You answer for these as for anything else that you publish. It takes all of this:

- The comment is from someone who can commit, and holds nothing from anyone who cannot.
- The Claude session that reads it has no doubt about it, and sees nothing to decide: no choice of design, behaviour, text for users or API, no disagreement.
- The correction changes at most `correctionLines` lines of code outside the tests, and takes no line of code out of a test. It passes every check and both reviews, Claude would merge it, and it brings no new reason to [show you the whole fix](#one-decision-for-a-usual-fix).

Otherwise you are asked, and the page says why. A red check or a conflict always comes to you. A fix is still merged only after your click or the approval of the person that you asked. Remove `correctionLines` from `config.json` to be asked every time.

The [AI Policy](https://dev.xwiki.org/xwiki/bin/view/Community/AIPolicy#HAutomatedagents) wants a forum agreement for automated agents. The factory takes this to be about agents that act under an account of their own, such as `xwikiorg-llm-bot`. What goes out here is under your name: whether you check it first is your choice, and you are responsible for it.

**A conflict with the main branch** is solved the same way, before the pull request opens or while it is open. The factory merges the main branch into the fix, the session that wrote it solves what git could not, and the fix passes every check again: also that the bug still exists on the main branch without it. You then review it once more, and it goes out as a merge commit, which the final squash removes.

When an analyser such as SonarCloud finds a real defect in the older code, which needs more than a few lines, the first choice is to **correct the older code first, in its own pull request**: you check the text of an issue, the factory creates it and works on it, and this pull request waits. Once that issue is solved, the fix gets the main branch, and is checked and shown to you again. *Do not wait for* that issue stops the waiting.

A build where nothing but tests fails, all of which also fail on the main branch, is reported without a session. The factory cannot restart a build on Jenkins. After two corrections for red checks, or three for comments or conflicts, it asks you before making another.

Anyone can comment on a public pull request, so Claude reads only the comments of people who can commit there. One whose words change later is read again. The reports that applications add below it, such as those of Socket Security, are left out: their check says the same. You get the others as one list, and choose which ones it may read, if any; you can also ignore all of them for good. A committer's comment that quotes or answers one is in that list too, since it carries it. The pages of the pull request are closed to the sandbox, but a web search or another page could still show parts of them, so your review of what is not easy, and the rule that only committers get an easy answer, remain the real protection. After five sessions that read what is new, the factory asks before each other one.

If someone else pushes to the branch, the factory stops and leaves it to you.

Everything about the run is kept in its own folder of the plugin's work directory; the command prints the path. Its copies of the code go when the issue ends, and come back if someone comments the fix before its release. Models, caps and the projects whose issues it suggests are in `config.json`.

The sandboxes start from saved ones, the templates. A common one has Java, Maven, Node and a browser. Each repository then has its own, made on top of it the first time that an issue of that repository is accepted: it adds what the build of the main branch downloads, and the XWiki that its functional tests run on. That takes from a few minutes to half an hour. It is done again after two weeks, or each functional test would download more and more of what the main branch now uses. One that no issue used for four weeks is removed. To do it in advance: `node factory/factory.mjs template <owner/repository>…`. The name of a template follows the files in `template/`, so a change there asks for new ones. Tools are pinned by checksum: in `template/tools.json` for ARM, and in `template/tools.x64.json` for what differs on Intel and AMD. It has several versions of Java: each sandbox uses the one that the branch in it is built with, which `template/java.sh` asks its `pom.xml`, as `xmvn` of [xwiki-dev-tools](https://github.com/xwiki/xwiki-dev-tools) does.

## Which repositories

You give the key of an issue, and the factory finds the repository: the one of `xwiki` or `xwiki-contrib` whose root `pom.xml` names that project of [JIRA](https://jira.xwiki.org) or of [OpenProject](https://op.xwiki.org). It keeps the answer. When none does, or several do, give it in `repositories` in `config.json`; the projects there are also those whose issues it suggests by itself.

```
node factory/factory.mjs ready xwiki-contrib/application-faq
```

says how well the factory can work on a repository, before you give it an issue: how many bugs nobody has, how it does on CI, and which tests it has.

What to expect:

- Issues on GitHub are not supported.
- For an issue of OpenProject, set `OPENPROJECT_API_TOKEN` where you start the factory, as `JIRA_API_TOKEN` for the others. Where this page says JIRA, it is then OpenProject. It does not show the pull requests of an issue, so the factory adds the address of its own as a comment. Each change is tried in a form of OpenProject first, which saves nothing, and nobody gets a mail.
- A build only downloads from `nexus.xwiki.org`, `nexus-snapshots.xwiki.org`, Maven Central and, for JavaScript packages, `registry.npmjs.org`, which it can only read. When the template of a repository cannot be made, the factory names any other site that was refused.
- A test that fails in a sandbox without any change, for example because it needs the network, is left out of the builds of its repository, at most ten of them. A module that lacks coverage without them is not checked for it; the others are. The checks of each fix name both.
- Commons and Rendering are a part of XWiki, so the screenshots and the manual test run on the last snapshot of XWiki, with the built jars in place of its own.
- The main branch must build in a sandbox. When its functional tests do not pass there, only the fixes that need one are affected.
- Platform is too big to be built whole for each check. The factory builds the modules that a fix changes, and takes the others from the last snapshots of ci.xwiki.org. Each sandbox first replaces those of its template that were published again since. Then it builds the modules that depend directly on these: the legacy ones first, then those whose code names a changed class, 15 at most. The checks of the fix say how many were left out, and CI builds them all. As these snapshots follow the main branch, a fix that goes back starts again from the tip of that branch. When a test fails there, the factory runs it without the fix too, and counts only what the fix broke. The main branch can also change while an issue is worked on, and an older commit may then no longer build with these snapshots. So when a check fails and the main branch is newer, the factory first repeats it there, and moves the fix to it when it passes and the bug still exists. When it fails there too, the factory names the modules that ci.xwiki.org has not published since they changed, as its build takes hours and the snapshots may not work together until it ends. `large` in `config.json` lists such repositories, with the modules that their template is made from. *Look for problems* does not take them.
- For the modules made with Node.js, the factory downloads the version that the build asks for from `nodejs.org`, on this machine, and checks it. Tests that drive a browser through Playwright use the Chromium of the sandbox, not the version that Playwright would download. A test for Vitest can prove a bug, as one in Java does; one for Playwright cannot.

## After the merge

- **In JIRA**, a short Claude session says what is left to fill in: the fix version of each branch, the kinds of tests, the documentation fields, the assignee, then whether the issue can be closed. The factory gives it the facts, such as the version in each `pom.xml` and what else that release will contain. The rules come from the plugin's knowledge base, so they are the ones that every developer gets. You choose what the factory writes, as after Triage. When there is a choice between two versions, such as 9.15.18 and 9.16.0, or when JIRA does not have the version yet, it asks you, and offers to create it: your account must be allowed to do that in the project. The issue is not closed without a fix version.
- **On ci.xwiki.org**, the factory waits for the first complete build that has the fix, on each branch, for at most 48 hours. A build that passes without running the tests of the fix proves nothing: the factory waits for one that runs them, for 48 hours at most again, then tells you that none did. When the build is red, a session without any tool compares what fails with the fix and with the other commits of that build (`cause` in `config.json`), and the page says whose it is and why. **When it is not the fix**, you are asked nothing: the factory waits for the next build, unless the tests of the fix passed there already. **When it is the fix**, the factory prepares a correction at once, unless someone corrected it since, and you read it before it goes out. **When the cause is not clear**, it waits for the next build, as a test can fail by chance. You choose only when that one is red too, or when a first correction did not suffice: have the factory correct it, have it prepare the revert, wait for a later build, or take over.
- **Backports**: the session of the *In JIRA* part says which maintenance branches should get the fix, by the rules of the knowledge base. Once CI is green with the fix, the factory prepares each backport. One that you make yourself is followed too, from its commit title, which starts with the issue's key, on `master`, `main` or a `stable-` branch.
- **A backport, a correction or a revert** is prepared on the tip of its branch and checked in a clean sandbox, like a fix. git alone makes a revert without conflict: no session is used. The new tests of a correction must also fail without it, and you read first whether it changes older tests, a legacy module or a data migration that you had not approved. You then decide once, with the change, its checks and its texts in front of you: have it sent and merged once its checks pass, or leave the merge to you, say what to change, or drop it. **A backport that the text of your pull request already named goes out without asking**, and is merged once its checks pass, when it is the very change that was merged, everything passes on that branch, and nothing was asked about the fix since the merge. Each one is a pull request of its own. When someone comments there, Claude answers and corrects the change when it must, by itself when the comment is easy: you read it first when it needs a decision, when its author cannot commit, or when the correction is not small. A red check or a conflict there is told to you, and yours to finish. After a revert, the factory reminds you to open the issue again.
- **Questions and comments**: use **Ask Claude about the merged fix**, also once everything is done, to ask something or to say what should change. The factory also reads what others write on the pull request and in the issue until the fix is released, for at most 120 days (`remarks` in `config.json`). A session without any tool first says whether a comment asks for anything: thanks do not reach you. Otherwise a session that has the code of the fix answers on the page, and prepares what follows. The comment of someone who cannot commit is given to it only once you agree. You then choose: have it make the change, read and post an answer, create an issue, or nothing. Before a release, a change goes out as a second pull request for the same issue, which is opened again until that one is merged; the branches that already have the fix get it too. You read each one before it goes out, as any correction. After a release, nothing is added to the fix: what is wrong goes in an issue of its own. What you asked just before someone merged the pull request is answered there as well.
- **A change that the developers must agree on first**, such as a new public API: ask Claude to propose it on the forum. You check the text, the title and the day until which people can object, then the factory posts the topic, opens the issue again with a comment that gives its address, and looks at the topic every 30 minutes. When a moderator must approve the topic first, the factory waits for that, finds the topic by itself, and then gives people as many days as you meant to. A "+1" does not reach you. When someone objects or asks something, and on that day, Claude reads the topic and prepares the answer or the change. The backports wait too, so that they have the change. You can also have the issue opened again without a topic.
- **Lessons**: `lessons.md` lists what had to be corrected during the run, by you, the reviewer, a check or someone who can commit. Comments of anyone else are left out. The [review of the past issues](#what-the-factory-learns) reads it.

## From an idea to its issues

For something that has no issue yet, write it in **Start something new** on the board: what you want, and for whom. You can name the repository, any public one. Otherwise Claude finds where it belongs, and asks you when it could go in several. Its card is under *Before an issue*. Nothing is created before you say so.

1. A Claude session, beside the issues under way, reads the code, the knowledge base, the documentation and the forum, then asks you what only you can decide. Each question has two to four options, the one that it recommends first, with what each brings and costs, and a mockup when users would see it. Its recommended answers are already chosen: change what you want, or answer in your own words, then send them all at once.
2. Your answers bring the next questions, until nothing is left to decide. *What we agreed* keeps what is decided and why, what comes later and what was left out.
3. It then writes the spec, which you can download, and the issues that make it, in the order to do them. Correct their texts, create them one by one or all at once, under your name, each linked to those it needs, and start one in the factory at once. An issue that you start keeps what you agreed as its first step, *Before the issue*, also when you start it later by its key, and the sessions that work on it follow it. You can also ask for something else: it asks again, or writes the spec anew.

A change too small for an issue has **Start without an issue** instead. It goes through the same steps, from Triage to the build after its merge, and its pull request starts with `[Misc]`. Nothing is read nor written in JIRA, and the page tells you when no test proves it.

The step **Forum** is there when you want the agreement of the others first. Claude writes the proposal, beside its questions, and you change it and post it under your name. The factory then looks at the topic by itself: an hour after the last answer, Claude reads what people said and comes back to you with what is left to decide. Without any answer, the card comes back to you after `days` of `forum` in `config.json`.

**Turn it into issues**, on the page of a forum topic that you work on, starts the same way from what was agreed there and from what you and Claude said of it. The card of the topic becomes that of the idea.

An idea that you give up leaves the board with *Take it off the board*, where you can say why. *Past issues* keeps it, with your reason, and can put it back. It also lists the ideas that are finished, with the issues that they became.

It is the way of working of the `grilling`, `wayfinder` and `to-tickets` skills, without having to install them. An issue whose text may tell of a vulnerability is only shown to you. `spec` in `config.json` holds the model and the limits of each round, and the files are in `specs/`, beside the runs.

## Look for problems

*Look for problems*, on the board under *Start something new*, has a Claude session search a repository, any public one, for one kind of problem, each with a proof. You can limit it to a part, such as a module, which Platform needs, as it is too big to be searched whole:

- **Tests that miss errors:** a wrong change to the code with which all the tests still pass.
- **Code to simplify:** the same logic in several places, code that nothing uses, logic in a wiki page that only a browser can test.
- **Architecture to improve:** classes and modules cut in the wrong place, with the past changes that it made harder, and the shape proposed instead.
- **Problems of the pages:** what is wrong in an XWiki that runs the extension, with a picture.

A second session does each proof again and tries to refute it. You then read what is left, at most five: have its issue created in JIRA, after you correct its text if needed, and fixed as any other when it is a bug or a missing test, or drop it and say why, so that it does not come back. What may be a vulnerability is only shown to you: its issue must be restricted, so you create it yourself. A search starts only when you ask, and waits for the issues under way. The next one starts with what the last one could not look at. `care` in `config.json` holds the models and the limits.

Before the factory proposes an issue, here or in a discussion, or stops at what may be a vulnerability, it looks for one that says the same, in JIRA or OpenProject. It reads the issues of the project with your token, closed and restricted ones included, and has a Claude session without any tool compare them: a session that can only answer cannot send a restricted issue anywhere. What it finds is shown to you, and given to no other session.

## Everything that waits for you

Some sessions run on this machine, without any tool: they judge the answers on the forum, look for what makes CI red, and compare an issue with those that exist. When the login of `claude` is refused, the board says so at the top, with the reason, and you are notified: until then each of them would fail on its own, and what it judges would come to you. The sandboxes have a login of their own. When that one is refused, every page of the board says how to sign in again, and you are notified: the sessions wait meanwhile, and go on where they were.

**Everything that waits for you**, at the top of the board, shows what is left for you everywhere, with links: what the factory asks, the pull requests and issues to finish or to review, and the forum topics to answer or to close. **Start here** is what to do first, with why. The rest is in boxes: *Stopped until you answer* (issues of the factory), *Someone waits for you*, *Quick to finish* (it is ready, or the factory asks one thing or has a fix of at most 30 lines and 2 points to look at), *Needs some thought* and *Can wait*. In each, what the factory asks comes first, the issue nearest to its end before the others, then who wrote to you and waits, what is ready, what has the fewest steps, and the most recent. An issue whose fix is not started comes last, as it finishes nothing. Rules in the code decide it, not a session. **Have the factory fix it**, on an issue that has no code yet, puts it on the board. **Have the factory finish it**, on a pull request of yours, does the same from your change: builds alone check that its tests fail without it and that all passes with it, and Claude only writes a test or corrects it when they find something, or when something is missing. After the second opinion and the test in XWiki, the factory shows you the result, and sends what it added as one commit on your pull request, or nothing. It then watches it until its end, as any other. It cannot do this yet for a draft, or a pull request from a fork or into a maintenance branch. One whose title starts with `[Misc]` has no issue: the pull request says what the change is for, nothing is read nor written in JIRA, no test has to fail without it, and the page tells you when none does. The rules of an analyser that it silences stay silenced, as you chose it. For one that only adds tests, Triage names a small mistake to make in the code: builds check that the tests fail with it, and pass without it. **Not today** puts one aside until tomorrow. What is on the board is not listed a second time. Nothing is sent or changed elsewhere from this page.

**Ask Claude**, in a box, opens a conversation about what waits there. It then is a card of the board, no longer a box here, until you take it off the board. Once you posted its texts, it waits for you again only if the next daily reading still finds something for you there; for a pull request, see below. What is private never goes on the board: its box stays here. The card, or that box, says how far it is and changes by itself: *In the queue* with how many are before it, as Claude takes them one at a time, *Claude works*, *Waiting for you* with what is to post or to send, *Done* or *Claude stopped*. What Claude is at work on is not proposed as what to start with. One click asks for a review, what is left to do, a draft of your answer, or who thinks what; you can also ask anything in your words, or have the factory fix the issue. A Claude session reads all of it as it is now, with the code, the knowledge base and the web, and answers. The texts it writes, such as the comments of a review on their lines or an answer on the forum, are yours to correct, and go out under your name only when you post them, with a line that says they were written with Claude. On a pull request of someone else, **Is it good to be merged?** asks for a yes or a no, and **Approve** gives your approval on GitHub, with the comment when you asked for one, only when it has no other commits than those that Claude read or you sent. Claude itself never approves nor merges.

One conversation can go on with anything that has to do with it: when an answer belongs elsewhere, such as in the topic of the forum where a rule is discussed, Claude writes it for that place, and you post it from the same page. It can also correct the description of a pull request: the page shows what changes, and nothing is overwritten that someone changed meanwhile. When you ask for several things at once, such as to approve, to comment and to correct the description, one button does all of them.

It can also change the code of an open pull request, yours or that of someone else whose branch you can push to: **Finish its code**, or say what to change. Claude starts from the pull request merged into the branch it goes into, as it is now, so conflicts are solved on the way. Its change passes the checks of a fix, then the page shows it with its commit message. Without a `pom.xml` at the root of the repository, the factory cannot build it: the page says so. When the checks could not run, **Go on** starts from the same change. **Send this change** adds it as one commit to the branch of the pull request, and only when nobody pushed there meanwhile. No second session reviews it, as people review that pull request: ask for a review in a new conversation when you want one.

**A pull request stays on the board until it is merged or closed**, yours or that of someone else. The factory asks GitHub every 15 minutes where all of them are, in one request, and one more for each that you approved: it is no session and costs nothing. The card says who it waits for, and is orange only when it waits for you. When someone pushes commits or writes there, and nothing more comes for 15 minutes, Claude reads it again: it checks each of your remarks against the code, prepares your answers, and your approval once all is settled. When what came calls for nothing, you are not told. It does so at most 10 times until you say something, as anyone can write there. After two weeks of silence, the card proposes a reminder. Once you approved it, it waits for its author when they can merge it, and for you when they cannot, or after two weeks.

*Until it is merged*, the last step of the page, has the **Merge** button: it is there once you approved the pull request as it is now, its checks pass and nothing else holds it, and it says why when it is not. For your own, someone else has to approve it. You read and correct the message of the commit first. Once it is merged, by you or by anyone, the card goes under *Just ended*. Nothing is posted nor merged without your click.

A text that may tell of a vulnerability is not posted where anyone can read it, and a restricted issue or topic is refused. A private pull request, such as one in the private fork of a security advisory, gets a session without the web: it has the pull request, its code and the plugin, and its texts can only be posted on a private pull request. Its code cannot be changed there. `work` in `config.json` holds the model and the limits of each answer, and in `watch` how pull requests are followed.

It is the daily close of the plugin (`/xwiki-daily-close`), with the same tokens, so JIRA, OpenProject and the forum are there when theirs is set. The page always shows at once what was last read. The first time you open it in a day, it updates in the background, and **Update now** does so again. Only what changed since is read, and a Claude session judges only that, such as whether a discussion reached an agreement. These sessions can only read what they are given and answer: they reach no site and run no command. The first update takes the longest: about $1 for some 45 discussions. `waiting` in `config.json` has their model and limits.

## Whether it is worth it

The board only has the issues under way. One that ends is under *Just ended*, with why, until you open it or dismiss it, or all of them with *Dismiss all*. *Past issues*, a link at the top of the board, has a table of all of them, merged or not, which you can filter and search: the result and why, your time, the cost and the date. Click one for its page, which also lists the earlier runs on it, and *What failed in the sessions*: work that did not pass a check, sites that were closed, web requests that were refused, commands that are missing, and what the sessions say that they worked around. A script finds these in the files of the run, without Claude. Above the table are the numbers of every run of this machine, those that were set aside included. What became of each merged fix is read when you open that page: whether CI was red, and whether the issue was opened again or the fix reverted. Your time is that of a page that asks something, or of the diff viewer, while you look at it. A usual fix should take less than five minutes of it. How long a fix waited for your answers is apart: from the moment a question is asked to its answer.

## What the factory learns

When an issue ends and five of them wait for it, the factory reviews its own runs, those that you gave up or started again included. A Claude session reads what the others said and did, in a sandbox that also has the factory's code of today. It looks for what was told wrongly to you or in public, then for what you had to correct, then for time lost in the same way in several runs. Another session, which did not take part, then tries to refute each finding.

*What the factory can do better*, in *Past issues*, has a box for each one that is left, under what becomes of it: it waits for you, its pull request is opened, or the factory will correct it. *Details* has the words that were wrong, what shows it, the change that would prevent it and how to prove that change. **Nothing changes without you**: the factory can prepare a correction by itself, but its pull request waits for your click, and you merge it. A rule on XWiki that was missing belongs in the plugin's knowledge base, and never in the factory.

After every two of these reviews, the factory reviews its own code the same way, so that its corrections do not make it grow or decay: once for bugs, the next time for code to simplify, then for its architecture. **Review its own code now** does it at once.

**Correct it**, on a confirmed finding, has a session make the smallest change. How it is proven, always in new sandboxes, depends on what is wrong:

- **The program**: the change comes with a test. All the tests must pass, and the new one must fail without the change. It may add 80 lines of code to the program at most.
- **The shape of the code**: the program must get shorter, all the tests must pass, and none may be removed. The factory sees that by itself, so there is no new test.
- **What the session of a stage is told**, for Triage, Reproduce and Fix: the factory first runs the stage again on the same issue, as it is today. When the error does not come back, it stops there, as nothing would prove a correction. With the change, two more runs must do without the error. Another session judges each answer, without being told which one it has. A session does not make the same error each time, so **Try again** can see one that did not come back, and two good runs are a strong sign rather than a proof. Fix is run again as for its first round, from the test of the bug as it ended, and not at all when it had a plan. Nothing goes to JIRA or GitHub, and the past run stays as it was.

**Propose it for the knowledge base**, on a confirmed finding about a missing rule, has a session look for the page of dev.xwiki.org or contrib.xwiki.org that states it, and opens a pull request that adds it to `eval/backlog.json`. The weekly routine of the knowledge base takes its facts from there, and measures whether each one helps before it proposes to add it. When no page states the rule, nothing goes out, and the finding shows the text to propose to the project first. When a tool could check it, it says which one.

The pull request goes out under your name, says what was run, and warns you when the change touches a file that opens the sandboxes or judges the work of the sessions, an older test, or what a session is told. You merge it: none of its code runs on your machine before. There is one at a time, so merge or close it before the next. A change of `config.json`, of the files that keep a sandbox closed, or of a line that opens one is refused.

The factory never opens such a pull request without your click. The project's [AI Policy](https://dev.xwiki.org/xwiki/bin/view/Community/AIPolicy#HAutomatedagents) asks more of an agent that acts without a human triggering each action, a forum agreement and the bot's account among others.

**Review them now**, under *Its reviews*, does it without waiting for five. A review takes some minutes and you can go on working meanwhile. If one stops, for example at its cost cap, the page says why and the next one waits for your click. `learn` in `config.json` has the number of issues, the models and the caps, the corrections included; without its `every`, none starts by itself. With `auto` in `correct`, the factory prepares the correction of the oldest confirmed finding by itself, each time an issue ends. It is made and proven as above, and the finding then shows its pull request, with **Open its pull request** and **I do not want it**. The page says, for each finding, whether it waits for you or for the factory. Everything is kept in the folder `reviews`, next to `runs`.

## When a stage needs a site that is closed

`sbx` records each request it refuses, outside the sandbox, so a stage can neither hide nor invent one. When a stage cannot go on without a site, or says that it needs it, you are asked: allow for this run, always allow, or refuse. A site that it did without is only listed in *What failed in the sessions*, such as the one to which `npm install` sends the list of its packages. Only the methods that were refused are opened. A stage that cannot go on without the site then continues where it was.

*Always allow* adds the site to `allowedAccess` in `config.json`: commit it so that others can review it. Your machine, its network and Claude's own sites are never offered. Requests that Chrome makes by itself are only recorded. An XWiki started for a test never reaches the page of extensions.xwiki.org that counts the installed ones, even when you open that site.

## The sandbox

An agent working on an issue reads text that anyone can write, so it never runs directly on your machine. The one exception has no tool at all: the short session that compares a problem with the existing issues, which can only answer you. Each stage gets a virtual machine of its own, made by [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) (`sbx`):

- **No shared folder.** Commits go in as a git bundle. A patch comes out, and is refused when it touches a symbolic link or a submodule.
- **Network closed by default.** The Maven repositories, `nexus.xwiki.org` included, and Claude's message calls are open. Any other site can be read over https but not written to: a public repository of GitHub can be cloned, and nothing can be pushed. This machine and its local network are closed. The rest of your Claude account and your claude.ai connectors are not reachable.
- **No credentials.** The Claude login stays on your machine; the sandbox only holds a placeholder.

The agent is administrator inside its virtual machine, so nothing inside it, the plugin's hooks included, counts as protection.

## The web is open to a stage, so keep secrets out

Stages need web research, and Claude can search the web or connect to a tool server from Anthropic's machines, which `sbx` cannot see. So a hijacked stage can send out whatever its sandbox holds. That is acceptable only because it holds nothing secret: public code, a public issue and no credentials. Never put private code or a restricted issue in one.

There are two exceptions, **Ask Claude** on a private pull request and the runs on a vulnerability. Their sandboxes reach only Claude and the sites that the builds download from, and their sessions cannot search the web. The way through Anthropic's machines stays: a session that was hijacked could still use it. What makes this acceptable is who could hijack it: it reads the code of the project, and the words of those who can open the private repository or the confidential issue, who know the secret already. When a public issue turns out to tell of a vulnerability, a stranger can have written in it: the closed web is then all that protects what the run found. As the [AI Policy](https://dev.xwiki.org/xwiki/bin/view/Community/AIPolicy) says, a vulnerability that is not public may only be given to an AI tool that does not train on your inputs: use this with a commercial plan, or with training turned off in the settings of your Claude account. The factory cannot check it.

A program in a sandbox can also learn whether an address of the local network answers on port 443: `sbx` connects before it refuses. It gets no content.

## Check the isolation

```
node factory/factory.mjs check
```

It needs `sbx` installed and logged in, with network access denied by default (`sbx policy init deny-all`). It creates a sandbox, tries every route a stage must not have, removes the sandbox, and exits with 0 (isolated), 1 (not isolated) or 2 (could not check). It also opens one route on purpose to prove that the probe can see an open one.

`--template <name>` checks a sandbox made from a saved `sbx` template.

## Code

**No XWiki rule here.** A rule that holds beyond the factory, such as which version comes next or how a commit message is written, belongs in the plugin's knowledge base or skills, so that every developer gets it. A stage's prompt says to look it up there. The code holds the facts it measures, what the factory itself requires, and what the operator decides.

| File | Holds |
|---|---|
| `lib/known-issues.mjs`, `stages/known.md` | The issues that already say the same, before one is proposed |
| `lib/waiting.mjs`, `stages/waiting.md`, `web/waiting.js` | What waits for the operator everywhere |
| `lib/work.mjs`, `lib/entry.mjs`, `stages/work.md`, `web/work.js` | The work with Claude on what waits: what it says now, the answers, and what is posted |
| `lib/goes-on.mjs` | One session that goes on each time the operator answers |
| `lib/care.mjs`, `stages/care*.md`, `web/care.js` | Looking for problems in a repository |
| `lib/spec.mjs`, `stages/spec.md`, `stages/where.md`, `web/spec.js` | The specs of what has no issue yet: the rounds of questions, the spec and its issues |
| `lib/idea-forum.mjs` | The proposal of an idea on the forum, and its answers |
| `web/frame.js` | The steps at the left and the tabs of a step, for the page of an issue and that of an idea |
| `stages/learn-code.md` | The review of the factory's own code |
| `lib/knowledge.mjs`, `stages/learn-knowledge.md` | A missing rule, proposed for the knowledge base |
| `lib/only-tests.mjs`, `stages/only-tests.md` | An issue that asks for a missing test |
| `lib/feature.mjs` | An issue that asks for something new |
| `lib/setup.mjs` | What the factory needs on a machine, and how to get what is missing |
| `lib/sbx.mjs` | The only code that starts `sbx` |
| `lib/patches.mjs` | Work on patches without touching the files of a checkout |
| `lib/schema.mjs` | The parts of what a session may answer |
| `lib/policy.mjs` | What a sandbox may reach, and the `sbx` settings required |
| `lib/sandbox.mjs` | Creating a sandbox, commits in, patch out |
| `lib/isolation.mjs` | The isolation check |
| `lib/issue-run.mjs` | A run: its stages in order |
| `lib/run/` | The steps of a run, and what the operator is asked: `triage.mjs`, `write.mjs` for the test, the plan and the fix, `check.mjs`, `show.mjs`, `publish.mjs`, `discuss.mjs`, `stopped.mjs` for the questions about a stop, `pull.mjs`, `after.mjs` once it is merged, `common.mjs` for what they share, and `world.mjs` for what is outside |
| `lib/stage.mjs` | What every stage does: its session, its caps, and trying again |
| `lib/sum.mjs`, `stages/sum.md` | What you read first about a fix, corrected once everything was checked |
| `lib/images.mjs` | The Docker images of the functional tests |
| `lib/one-decision.mjs` | When a fix is usual enough for a single decision |
| `lib/usual.mjs` | Which of its reasons the operator left out, from what the past reviews changed |
| `lib/triage.mjs`, `stages/triage.md` | The Triage: facts, prompt, and the reasons to refuse |
| `lib/reproduce.mjs`, `stages/reproduce.md` | The Reproduce stage, and what counts as a failing test |
| `lib/plan.mjs`, `stages/plan.md` | What is high risk, and the plan of such a change |
| `lib/fix.mjs`, `stages/fix.md` | The Fix stage |
| `lib/reviewer.mjs`, `stages/review.md` | The Review stage, by another session, and its findings |
| `lib/review.mjs`, `review/` | The operator's review, and the diff viewer it installs |
| `lib/show.mjs`, `stages/show.md`, `show/` | The screenshots: XWiki without the fix and with it, and what counts as a picture of the fix |
| `lib/sites.mjs` | The two XWikis that the operator opens to try the fix themselves |
| `lib/expected.mjs` | What must be true once an issue is done, written at Triage, and who found it so |
| `lib/try.mjs`, `stages/try.md` | The manual test: what a session that has not seen the code tries in that XWiki |
| `lib/publish.mjs`, `stages/publish.md` | The texts that go out, and the commit |
| `lib/ask-reviewer.mjs` | Who can review the pull request before its merge, and what they answered |
| `lib/respond.mjs`, `stages/respond.md` | The Respond stage: what came up on the pull request, and what to do |
| `lib/pull-request.mjs` | Reading the pull request and its builds, adding a commit, replying |
| `lib/afterwards.mjs` | What people write about a merged fix, until it is released |
| `lib/after-merge.mjs` | Where the fix landed, CI on those branches, and the lessons of the run |
| `lib/ci-cause.mjs`, `lib/ci-facts.mjs`, `stages/cause.md` | Whether the fix is what made CI red after its merge |
| `lib/issue-fields.mjs` | The fields of the issue in JIRA: what to correct, and closing it |
| `lib/verify.mjs` | What a fix may not do, and the builds and tests it must pass |
| `lib/proof.mjs` | Whether a change is proven: its tests without it, then everything with it, each time in a clean sandbox |
| `lib/scripts.mjs`, `lib/script-tests.mjs` | The JavaScript tests: what a build says of them, and running the one that proves a bug |
| `lib/modules.mjs` | The modules to build for a change, and those that depend on them |
| `lib/maven.mjs` | Maven builds, and reading their reports |
| `lib/made.mjs`, `web/markdown.js` | What a session shows in a discussion, and its Markdown |
| `lib/template.mjs`, `template/` | The templates that the sandboxes start from |
| `lib/projects.mjs` | The repository of each project |
| `lib/trackers.mjs`, `lib/openproject.mjs` | Which tracker an issue is in, and what the factory does in OpenProject |
| `lib/ready.mjs` | How well the factory can work on a repository |
| `lib/session.mjs` | A stage's Claude session, and how it ended |
| `lib/access.mjs` | The requests `sbx` refused, and opening a site |
| `lib/record.mjs` | The run's files, and the locks |
| `lib/queue.mjs` | Whose turn it is to work |
| `lib/screens.mjs` | How a result is shown, on screen and as a page |
| `lib/board.mjs` | All the runs together: picking them up, starting others |
| `lib/notes.mjs` | What failed in the sessions of a run, found in its files without a session |
| `lib/report.mjs` | The past issues, the numbers of all the runs, and what became of the merged fixes |
| `lib/page.mjs`, `web/` | The operator's pages: what the board and a run show, and the questions |
| `lib/live.mjs` | What a session or a build is doing, from its output |
| `lib/text.mjs` | Texts from outside made safe to show, and the notifications |

Tests are in `tests/factory/` and need no `sbx`. Those of the pages open them in Chrome, and are skipped on a machine that has none. After changing the policy or the check, also run the real check.
