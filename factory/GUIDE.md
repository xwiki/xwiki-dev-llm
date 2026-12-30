# Start with the software factory

This guide takes you from nothing to your first fixed issue. The [README](README.md) explains everything else. The factory is experimental: today it is made for one developer on their own computer.

## What you need

- **A computer that can stay on.** 24 GB of memory is comfortable. Keep 35 GB of disk free: about 20 for the factory, and 15 that it waits for before it builds. It has only run on a Mac with Apple silicon. An Intel or AMD computer should work, but nobody has tried.
- **Node 20 or later, git, and [`gh`](https://cli.github.com/)** 2.99 or later, logged in to an account that can push to the repositories that you fix.
- **A Docker account and Docker**, with [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/install/) (`sbx`): each session of Claude works in a closed sandbox.
- **Claude.** Most of the first fixes cost what $4 to $8 of API use would, and *Past issues* on the board shows what yours cost. A run stops at $25 unless you extend it.
- **A JIRA token**, so that the factory corrects and closes issues for you. Without one, it tells you what to change. [setup.md](../docs/setup.md) says how to create it, and those of OpenProject and of the forum, which are optional.

## Set up your machine

```
git clone https://github.com/xwiki/xwiki-dev-llm.git
cd xwiki-dev-llm
node factory/factory.mjs setup
```

The last command says what is missing, from the top, and how to get it. Do the first thing that it asks, run it again, and go on until it says that the factory can start. **It changes nothing itself**, as some of these settings also apply to the other sandboxes of your machine. When `sbx` offers to import secrets, refuse.

Then check once that a sandbox is really closed:

```
node factory/factory.mjs check
```

It must say that the sandbox is isolated. If not, do not start the factory: [Check the isolation](README.md#check-the-isolation).

## Your first issue

Choose a small bug that you know well, so that you can judge the result. It must be open, assigned to nobody or to you, and public.

1. Run `node factory/factory.mjs`. The board opens in your browser. Keep the terminal open: Ctrl+C stops the factory, and the same command goes on where it was.
2. Open *Start something new*, type the key of the issue and click *Start*. The first issue of a repository takes longer, as its dependencies are downloaded.
3. Do something else. **A card turns orange when it waits for you**, and a notification tells you.
4. Open the card. The top of the page says what is asked, and what each answer does. When you hesitate, *Discuss* asks Claude, and *Decide later* is always there.
5. On the finished fix, read the page from the top: what users get, what to know before you merge, what proves it, and the code. *Try it yourself* opens XWiki without the fix and with it.
6. For this first one, choose *Leave the merge to me*: it opens the pull request, and you merge it yourself.

**Nothing is published without your click**, with [a few exceptions](README.md#what-it-does-by-itself) that you can read before you start. Everything goes out under your name: you are the author of the fix, and responsible for it.

## A day with it

1. **In the evening:** open *Start something new*, say how many bugs you want fixed and of which projects, and click *Fix them*. Or type the keys of the issues you want. Leave your computer on.
2. **In the morning:** the cards that wait for you are orange, and the board names the quickest. Open that one.
3. **Decide:** *Merge it once its checks pass* does all the rest: the pull request, the merge, the issue in JIRA. *Send back* has it corrected with your comments. *Ask someone to review it too* waits for the approval of a person that you choose before that merge. The page then leads to the next fix.
4. **Something else is wrong there?** *Have Claude prepare the issues* writes them. You read and create them, then *Have the factory fix it*, beside each one, starts on it.

A usual fix takes less than five minutes of your time. A bigger one, or a new feature, asks for you earlier, on its plan. [One decision for a usual fix](README.md#one-decision-for-a-usual-fix) says which is which.

## Make it yours

`config.json` has the choices, and the README explains each where it applies. Those to look at first:

| Setting | What it does |
|---|---|
| `repositories` | The projects whose bugs it suggests by itself. Put yours there. |
| `intake` | How often it looks for new bugs. Remove it to only have the issues that you type. |
| `maxUnderWay` | How many issues can be under way. |
| `run.budgetUsd` | What a run can cost before it asks you. |

## When something goes wrong

- **A step stopped:** its page says why. Ask Claude about it there if you want, then *Go on* tries again. What was done is kept.
- **A session needs a site that is closed:** the page asks you, and says [what it means](README.md#when-a-stage-needs-a-site-that-is-closed).
- **You no longer want it:** *Take it off the board* leaves what is on GitHub.
- **The factory itself is wrong:** say so on the [forum](https://forum.xwiki.org/c/development/13), or open a pull request on [xwiki-dev-llm](https://github.com/xwiki/xwiki-dev-llm). The board tells you when a newer version is there, and installs it when you click.
