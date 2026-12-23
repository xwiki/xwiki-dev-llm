# XWiki software factory

A command-line tool that will take an XWiki extension's JIRA issue to a reviewed pull request, with a human deciding at fixed points. It is being built step by step and is not shipped with the plugin.

**What works today:** creating a locked sandbox, passing commits in and a patch out, and checking the isolation. No stage runs yet, and none may until the hole below is closed.

## The sandbox

An agent working on an issue reads text that anyone can write, so it never runs directly on your machine. Each stage gets a virtual machine of its own, made by [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) (`sbx`):

- **No shared folder.** Commits go in as a git bundle. A patch comes out, and is refused when it touches a symbolic link or a submodule.
- **Network closed by default.** Only the Maven repositories and Claude's message calls are open. The rest of your Claude account, your claude.ai connectors, GitHub and JIRA are not reachable from the sandbox itself.
- **No credentials.** The Claude login stays on your machine; the sandbox only holds a placeholder.

The agent is administrator inside its virtual machine, so nothing inside it, the plugin's hooks included, counts as protection.

## Known hole

A message call to Claude can ask Anthropic's servers to search the web, fetch a page or connect to a tool server at any address. A program in the sandbox can use this to read public pages and to send data out. `sbx` filters by site, method and path, not by what a message contains, so it cannot stop this. The isolation check tests this route and reports "NOT isolated" for now.

## Check the isolation

```
node factory/factory.mjs check
```

It needs `sbx` installed and logged in, with network access denied by default (`sbx policy init deny-all`). It creates a sandbox, tries every route a stage must not have, removes the sandbox, and exits with 0 (isolated), 1 (not isolated) or 2 (could not check). It also opens one route on purpose to prove that the probe can see an open one.

`--template <name>` checks a sandbox made from a saved `sbx` template.

## Code

| File | Holds |
|---|---|
| `lib/sbx.mjs` | The only code that starts `sbx` |
| `lib/policy.mjs` | What a sandbox may reach, and the `sbx` settings required |
| `lib/sandbox.mjs` | Creating a sandbox, commits in, patch out |
| `lib/isolation.mjs` | The isolation check |

Tests are in `tests/factory/` and need no `sbx`. After changing the policy or the check, also run the real check.
