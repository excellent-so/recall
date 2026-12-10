# Excellent Recall

Your agents already solved this. Recall lets them find it.

Claude Code and Codex keep a log of every session. Recall indexes those logs on your computer and lets the agents
search them, so the reason for a decision, the fix that was tried and dropped, or the command that finally worked is
one question away. Every answer cites the session and turn it came from.

```bash
npx excellent-recall
```

- **No account and no AI model.** The index and the search run on your computer. Nothing is summarized or rewritten:
  results are the words your agents wrote, with a citation such as `claude:4f1c…#12`.
- **Starts from the history you already have.** The sessions already on disk are indexed, newest first.
- **You choose who searches.** Only the agents you turn on can search, and they start in the project they're in.
- **Keys stay out.** Recall replaces the keys it recognizes before anything is stored.

Mac (Apple silicon, macOS 14 or later) and Linux (x86_64 and arm64). Node 18 or later to run the installer.

## What the installer does

1. Finds Claude Code and Codex and says how much history it found and how much disk the index will take.
2. On a Mac with [Excellent](https://excellent.so), the free Mac app, it uses the app's engine and index. Otherwise it
   downloads Excellent's engine from excellent.so, checks the release's signature against the key written in this
   package, checks the engine's checksum, and installs it as `~/.local/bin/excellent-engine`.
3. Adds Recall to Claude Code and Codex, and indexes in the background at low priority: a login item on a Mac, a
   systemd user timer on Linux (where systemd user units are available; otherwise `npx excellent-recall index`).
   `uninstall` takes Recall out of both agents' settings; a setting you changed by hand since is left for you to check.
4. Indexes for up to a minute while you watch, then keeps going in the background.

Then restart Claude Code or Codex and ask something like "What did we decide about the retry limit last month?"

## Commands

```bash
npx excellent-recall              # set up (asks first; --yes skips the question)
npx excellent-recall status       # what is indexed and which agents search it
npx excellent-recall agents       # which agents search Recall; agents on|off codex
npx excellent-recall search retry limit
npx excellent-recall index        # index new sessions now
npx excellent-recall update       # get the newest engine (signature checked); never goes back a version
npx excellent-recall update off   # status stops asking excellent.so for the latest version (update on: back on)
npx excellent-recall uninstall    # turn Recall off and remove what this installer added
npx excellent-recall doctor       # what the installer sees on this computer
```

`--agent claude|codex|all` limits setup to one agent.

## Other MCP clients

Setup connects Claude Code and Codex for you. For another client, add Recall's MCP server after setup:

```json
{ "mcpServers": { "excellent-recall": { "command": "npx", "args": ["-y", "excellent-recall", "mcp"] } } }
```

It searches the project the client runs in.

## What leaves your computer

- **The installer** downloads the engine from excellent.so: one HTTPS request per file, with no identifier. `status`
  asks excellent.so for the latest version number at most once a day; `npx excellent-recall update off` stops that.
- **Your agents** send what Recall finds to their own model, as with anything else they read. That is the point of
  connecting them; turn it off with `uninstall`.
- Recall itself sends nothing: no index data, no queries, no usage counts.

## Limits

- Keyword search: Recall matches words, not meanings.
- Claude Code and Codex can search it today. Recall indexes other agents' logs too, but connects only those two.
- The first index of a very large history (10,000 sessions) takes about 20 minutes; nothing is searchable for the
  first few minutes. The index takes about two thirds of your logs' size on disk, and Recall stops adding sessions
  when less than 10 GB is free.
- No Windows, no Intel Macs.

## Uninstall

```bash
npx excellent-recall uninstall
```

Turns Recall off, takes it out of Claude Code and Codex, and removes the background indexing and the engine this
installer added. If Recall was already in use before this installer (from Excellent's server installer, say), it
takes out only the agents it connected and leaves the rest as it was. Your index stays where
`uninstall` says, until you delete it. With the Excellent app installed, Recall belongs to the app: turn it off in
Excellent, Settings, Recall.

## Licence

This installer is MIT licensed. The engine it downloads is Excellent's, under Excellent's terms
(https://excellent.so/terms).
