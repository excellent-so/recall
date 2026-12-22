# Excellent Recall

Your agents already solved this. Recall lets them find it.

Claude Code and Codex keep a log of every session. Recall indexes those logs on your computer and gives your coding
agents a search of them, so the reason for a decision, the fix that was tried and dropped, or the command that finally
worked is one question away. Every match cites the session and turn it came from.

```bash
npx excellent-recall
```

One command. It finds the agents on your computer, shows you every file it will change, asks once, then connects them,
indexes the history you already have and runs a first search to prove it works. It waits at most a minute for the
index, then keeps going in the background.

- **No account, no API key, no AI model.** The index and the search run on your computer. Nothing is summarized or
  rewritten: results are the words your agents wrote, with a citation such as `claude:4f1c…#12`.
- **Useful on day one.** The sessions already on disk are indexed, newest first.
- **You decide which agents search.** `--dry-run` shows the plan and changes nothing. `--agent` picks agents.
  `uninstall` puts every file back.
- **Keys stay out.** Recall replaces the keys it recognizes before anything is stored.

Mac (Apple silicon, macOS 14 or later) and Linux (x86_64 and arm64). Node 18 or later to run the installer; the agents
start Recall's engine directly and don't need Node.

## What it connects

| Agent | File it changes |
|---|---|
| Claude Code | `~/.claude.json` |
| Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |
| Gemini CLI | `~/.gemini/settings.json` |
| Antigravity | `~/.gemini/config/mcp_config.json` (and `~/.gemini/antigravity-cli/mcp_config.json` when your agy reads that one) |

Each file gets one entry, `excellent_recall`, and nothing else changes. A file that is a link (or sits in a linked
folder), has comments or isn't plain JSON is never written: the installer prints the lines to paste instead. An
`excellent_recall` entry it didn't write is left alone.

Recall indexes Claude Code and Codex sessions; Cursor, Gemini CLI and Antigravity search that history. So setup needs
Claude Code or Codex too: `--agent cursor` on its own works once Recall is on.

Every agent searches the project it is working in, by default. Claude Code and Codex can be allowed to search all your
projects in Excellent, Settings, Recall. Cursor, Gemini CLI and Antigravity search only the folder they start Recall in.

## What setup does

1. Finds your agents and says how much history there is and how much disk the index will take.
2. Shows every file it will change, then asks once (`--yes` skips the question; `--dry-run` stops here).
3. On a Mac with [Excellent](https://excellent.so), the free Mac app, it uses the app's engine and index. Otherwise it
   downloads Excellent's engine from excellent.so, checks the release's signature against the key written in this
   package, checks the engine's checksum, and installs it as `~/.local/bin/excellent-engine`.
4. Connects each agent, and indexes in the background at low priority: a login item on a Mac, a systemd user timer on
   Linux (where systemd user units are available; otherwise `npx excellent-recall index`).
5. Indexes for up to a minute while you watch, then keeps going in the background.
6. Starts Recall's MCP server in the folder you ran the command from, exactly as an agent working there would, and
   lists that project's sessions through it, so you see them before you open an agent. Run it from a project you've
   worked on. From a folder with no sessions, it checks the server answers, shows your newest sessions, and says that
   is all it checked.

Then restart Claude Code, Codex or Gemini CLI (Cursor picks it up on its own; in Antigravity, refresh Manage MCP
Servers) and ask something like "What did we decide about the retry limit last month?"

## Commands

```bash
npx excellent-recall                  # set up every agent it finds (asks first)
npx excellent-recall --dry-run        # show what would change; change nothing
npx excellent-recall --agent cursor,codex
npx excellent-recall status           # what is indexed and which agents search it
npx excellent-recall agents           # which agents search Recall; agents on|off <agent>
npx excellent-recall search retry limit
npx excellent-recall index            # index new sessions now
npx excellent-recall update           # get the newest engine (signature checked); never goes back a version
npx excellent-recall update off       # status stops asking excellent.so for the latest version (update on: back on)
npx excellent-recall uninstall        # turn Recall off and put every file back
npx excellent-recall doctor           # what the installer sees, and a test over MCP
npx excellent-recall team --help      # Excellent Teams: the team commands below
```

### Team commands

`team` passes everything after it to the Excellent engine's own `team` command, and prints what the engine answers
(JSON). Nothing about teams is done in this package. Options such as `--team <name or id>` go through as typed, and
`team rules set -` reads standard input.

```bash
npx excellent-recall team create --name "Acme" --preset standard --repo github.com/acme/api
npx excellent-recall team invite            # an invite code for a teammate
npx excellent-recall team join <code>       # on the teammate's Mac; an admin approves with team pending / approve
npx excellent-recall team status            # this Mac's state in the team
npx excellent-recall team members           # who is in the team (also: devices, list)
npx excellent-recall team leave
npx excellent-recall team web-login         # sign in to the team's web page
npx excellent-recall team memory status     # shared team memory: sync, share, private, search, read
npx excellent-recall team --team acme status   # pick a team when you are in more than one
```

Also passed through: `rules`, `role`, `hold`, `remove`, `repos`, `repo`, `route`, `sessions`, `search`, `health`,
`coverage`, `recovery`, `recover`, `webhook`, `alert-email`, `audit-stream`, the `export-*` commands and more;
`team --help` lists them. A command your engine doesn't know means it is older: run `npx excellent-recall update`.
Connected agents read shared team memory through the same MCP server: `recall_search`, `recall_read`, `recall_grep`,
`recall_sessions` and `recall_context` take `"scope": "team"`, and `recall_team_status` reports the team index.

Agents: `claude`, `codex`, `cursor`, `gemini`, `antigravity`, `antigravity_cli`, or `all`.

Recall doesn't add memory when a session starts unless you ask. To turn it on for Claude Code and Codex, run setup
with `--session-brief`: the agent's model then receives a short recap of the project at the start of each session.

## As an agent skill

```bash
npx skills add excellent-so/recall
```

The `excellent-recall` skill tells Claude Code, Codex and other agents that read `SKILL.md` when to search past
sessions and how to cite them, and offers setup when Recall isn't installed yet.

## Other MCP clients

For a client the installer doesn't know, add this after setup:

```json
{ "mcpServers": { "excellent_recall": { "command": "npx", "args": ["-y", "excellent-recall", "mcp"] } } }
```

It searches the project the client starts it in.

## What leaves your computer

- **The installer** downloads the engine from excellent.so: one HTTPS request per file, with no identifier. `status`
  asks excellent.so for the latest version number at most once a day; `npx excellent-recall update off` stops that.
- **Your agents** send what Recall finds to their own model, as with anything else they read. That is the point of
  connecting them; turn it off with `agents off <agent>` or `uninstall`.
- Recall itself sends nothing: no index data, no queries, no usage counts.

## Limits

- Keyword search: Recall matches words, not meanings.
- It indexes Claude Code and Codex logs. Cursor, Gemini CLI and Antigravity search that history, within the project
  they start Recall in; their own sessions aren't indexed yet.
- The first index of a very large history (10,000 sessions) takes about 20 minutes; nothing is searchable for the
  first few minutes. The index takes about two thirds of your logs' size on disk, and Recall stops adding sessions
  when less than 10 GB is free.
- Each agent may ask you once before its first Recall search; that question is the agent's, and stays yours to answer.
- No Windows, no Intel Macs.

## Uninstall

```bash
npx excellent-recall uninstall
```

Turns Recall off, takes it out of every agent it connected, and removes the background indexing and the engine this
installer added. A settings file nobody touched since setup is put back byte for byte; one you edited since keeps your
edits and loses only Recall's entry. If Recall was already in use before this installer (from Excellent's server
installer, say), it takes out only the agents it connected and leaves the rest as it was. Your index stays where
`uninstall` says, until you delete it. With the Excellent app installed, Recall belongs to the app: turn it off in
Excellent, Settings, Recall.

## Licence

This installer is MIT licensed. The engine it downloads is Excellent's, under Excellent's terms
(https://excellent.so/terms).
