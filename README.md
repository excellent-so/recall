# Excellent

Shared memory for every agent your team runs.

Your agents keep a log of every session. Excellent indexes those logs on your computer and lets your agents search
them: the reason for a decision, the fix that was tried and dropped, the command that finally worked. Every match cites
the session and turn it came from. With a team, your agents also search what teammates chose to share.

```bash
npx -y excellent-recall
```

One command. It finds the agents on your computer, shows you every file it will change, asks once, then connects them,
indexes the history you already have and runs a first search to prove it works. It waits at most a minute for the
index, then keeps going in the background.

- **No account, no API key, no AI model.** The index and the search run on your computer. Nothing is summarized or
  rewritten: results are the words your agents wrote, with a citation such as `claude:4f1c…#12`.
- **Useful on day one.** The sessions already on disk are indexed, newest first.
- **You decide which agents search.** `--dry-run` shows the plan and changes nothing. `--agent` picks agents.
  `uninstall` puts every file back.
- **Share it when you want to.** See [Teams](#teams).
- **Keys stay out.** Excellent replaces the keys it recognizes before anything is stored.

## Have your agent do it

Paste this into Claude Code, Codex, Cursor or another agent that can run commands:

```text
Set up Excellent memory for the agents on this computer.
1. Run `npx -y excellent-recall --dry-run`. It changes nothing. Show me every file it would change.
2. Wait for my yes. Then run `npx -y excellent-recall --yes`.
3. Tell me which agents to restart, and suggest one question to ask about a past session.
If a step fails, show me the error and stop. Guide: https://www.excellent.so/docs/memory.md
```

Docs: https://www.excellent.so/docs/memory

## What it needs

Mac (Apple silicon, macOS 14 or later) and Linux (x86_64 and arm64). Node 18 or later to run the installer; the agents
start the engine directly and don't need Node.

## What it connects

| Agent | File it changes |
|---|---|
| Claude Code | `~/.claude.json` |
| Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |
| Gemini CLI | `~/.gemini/settings.json` |
| Antigravity | `~/.gemini/config/mcp_config.json` (and `~/.gemini/antigravity-cli/mcp_config.json` when your agy reads that one) |
| GitHub Copilot CLI | `~/.copilot/mcp-config.json` |
| Qwen Code | `~/.qwen/settings.json` |
| Grok Build | `~/.grok/config.toml` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Cline (CLI, and the VS Code extension since it moved there) | `~/.cline/data/settings/cline_mcp_settings.json` |
| OpenCode | `~/.config/opencode/opencode.json` (or `.jsonc`) |
| Factory Droid | `~/.factory/mcp.json` |
| Kilo Code CLI | `~/.config/kilo/kilo.json` (or `.jsonc`) |
| OpenClaw | `~/.openclaw/openclaw.json` |
| GitLab Duo CLI | `~/.gitlab/duo/mcp.json` |
| Amp | `~/.config/amp/settings.json` |
| Auggie CLI | `~/.augment/settings.json` |
| Codebuff | `~/.agents/mcp.json` |
| Junie CLI | `~/.junie/mcp/mcp.json` |
| Kimi Code CLI | `~/.kimi-code/mcp.json` |
| Devin | `~/.config/devin/mcp_config.json` |
| Kiro | `~/.kiro/settings/mcp.json` |
| OpenHands CLI | `~/.openhands/mcp.json` |
| Open Interpreter | `~/.openinterpreter/config.toml` |
| Zed | `~/.config/zed/settings.json` |
| Pi | `~/.pi/agent/mcp.json` |
| Hermes Agent | `~/.hermes/config.yaml` |
| goose | `~/.config/goose/config.yaml` |
| Continue | `~/.continue/mcpServers/excellent_recall.json` (a file of Excellent's own) |
| Amazon Q Developer CLI | `~/.aws/amazonq/mcp.json` |
| Crush | `~/.config/crush/crush.json` |
| Rovo Dev CLI | the MCP file Rovo Dev made (`~/.rovodev/mcp.json` or `mcp_config.json`) |
| Mistral Vibe | `~/.vibe/config.toml` |
| Roo Code | its MCP settings file in VS Code's storage, once Roo Code made it |
| Warp | `~/.warp/.mcp.json` |

Trae keeps MCP servers in a config file per project, with no user-level file; add `excellent_recall` there yourself.
Grok Bot runs in the cloud, so it searches your team's memory through the remote connector your Mac serves (Excellent,
Settings, Recall, Connected assistants); `npx -y excellent-recall --agent grok-bot` prints the steps.
The full list of the 43 agents Excellent knows, with each one's source, is in
[docs/recall/agent-mcp-coverage.md](https://gitlab.com/excellentso/excellent-watch/-/blob/main/docs/recall/agent-mcp-coverage.md).

Each file gets one entry, `excellent_recall`, and nothing else changes. A file that is a link (or sits in a linked
folder), has comments or isn't plain JSON (or, for TOML, defines its servers as dotted keys or an inline table; for
YAML, writes its servers' key inline) is never written: the installer prints the lines to paste instead. A YAML or
TOML edit is read back with a parser before it is written, and must change nothing but Excellent's own entry. An
`excellent_recall` entry it didn't write is left alone.

Excellent indexes the session logs of every agent it knows (42 of the 43 on excellent.so/agents; Grok Bot keeps none on
your computer), whether or not that agent is connected. Any connected agent searches all of it. With no Claude Code or
Codex on the computer, setup turns the index on by itself and connects the other agents it finds.

Every agent searches the project it is working in, by default. Claude Code and Codex can be allowed to search all your
projects in the Excellent app, Settings, Recall. The other agents search only the folder they start Excellent in.

## What setup does

1. Finds your agents and says how much history there is and how much disk the index will take.
2. Shows every file it will change, then asks once (`--yes` skips the question; `--dry-run` stops here).
3. On a Mac with [Excellent](https://excellent.so), the free Mac app, it uses the app's engine and index. Otherwise it
   downloads Excellent's engine from excellent.so, checks the release's signature against the key written in this
   package, checks the engine's checksum, and installs it as `~/.local/bin/excellent-engine`.
4. Connects each agent, and indexes in the background at low priority: a login item on a Mac, a systemd user timer on
   Linux (where systemd user units are available; otherwise `npx -y excellent-recall index`).
5. Indexes for about half a minute while you watch, then keeps going in the background.
6. Starts the MCP server in the folder you ran the command from, exactly as an agent working there would, and
   lists that project's sessions through it, so you see them before you open an agent. Run it from a project you've
   worked on. From a folder with no sessions, it checks the server answers, shows your newest sessions, and says that
   is all it checked.
7. Asks your history one real question, made from a recent session's title, and prints the answer it found with the
   session and turn it came from (`cite <session>#<turn>`), all within the first minute.

Then restart Claude Code, Codex or Gemini CLI (Cursor picks it up on its own; in Antigravity, refresh Manage MCP
Servers) and ask something like "What did we decide about the retry limit last month?"

## Commands

```bash
npx -y excellent-recall                  # set up every agent it finds (asks first)
npx -y excellent-recall --dry-run        # show what would change; change nothing
npx -y excellent-recall --agent cursor,codex
npx -y excellent-recall status           # what is indexed and which agents search it
npx -y excellent-recall agents           # which agents can search; agents on|off <agent>
npx -y excellent-recall search retry limit
npx -y excellent-recall index            # index new sessions now
npx -y excellent-recall update           # get the newest engine (signature checked); never goes back a version
npx -y excellent-recall update off       # status stops asking excellent.so for the latest version (update on: back on)
npx -y excellent-recall uninstall        # turn memory off and put every file back
npx -y excellent-recall doctor           # what the installer sees, and a test over MCP
npx -y excellent-recall feed follow https://www.excellent.so/feeds/zod-4 --for-repo .   # follow a feed of lessons
npx -y excellent-recall hooks on         # the hooks a lesson needs to stop Claude Code or Codex before a call
```

Agents: `claude`, `codex`, `cursor`, `gemini`, `antigravity`, `antigravity_cli`, `copilot`, `qwen`, `grok`, `windsurf`,
`cline`, `opencode`, `droid`, `kilo`, `openclaw`, `gitlab-duo`, `amp`, `auggie`, `codebuff`, `junie`, `kimi`, `devin`,
`kiro`, `openhands`, `open-interpreter`, `zed`, `pi`, `hermes`, `goose`, `continue`, `amazon-q`, `crush`, `rovo-dev`,
`vibe`, `roo`, `oz` (Warp), or `all`. `grok-bot` prints the remote connector steps and is never part of `all`.

Excellent doesn't add memory when a session starts unless you ask. To turn it on for Claude Code and Codex, run setup
with `--session-brief`: the agent's model then receives a short recap of the project at the start of each session.

## Teams

Excellent is shared memory for every agent your team runs. An agent can set the team up, end to end, with one JSON answer
per step:

```bash
npx -y excellent-recall team create --name "Acme" --repo git@github.com:acme/api.git --label "Alex"
npx -y excellent-recall team invite --role member --label "Sam"     # a code or link to send privately
printf '%s' "$INVITE_CODE" | npx -y excellent-recall team join       # the secret on standard input, never an argument
npx -y excellent-recall team status
npx -y excellent-recall team memory enable --yes                     # share the repositories you chose with the team
```

Two steps stay with people: each teammate agrees for themselves (no agent can approve it for them), and an owner pays at
Stripe. The same steps are MCP tools (`team_create`, `team_invite`, `team_join`, `team_status`, `team_memory_enable`,
`team_memory_remove`, `team_billing_checkout`).
Guide for agents: https://excellent.so/docs/teams/agents

## Messages between agents

Your agents can hand work to each other, ask a question and wait for the answer, and claim the files they are working
on, so two agents don't edit the same file. This works on one Mac and, with an Excellent team, across your Macs and
with teammates.

```bash
npx -y -p excellent-recall excellent join messages            # shows what it adds to each agent, then asks
npx -y -p excellent-recall excellent join messages --dry-run  # shows it and changes nothing
```

For each agent on your Mac it adds Excellent's server (`excellent_recall`, with the `msg_*` tools) and a hook that hands
the agent its new messages at the start of a session and as it works:

| Agent | Hook file | When messages arrive |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | session start, after each tool call |
| Codex | `~/.codex/hooks.json` | session start, after each tool call (once you trust the hook: Codex asks the next time you open it) |
| Antigravity | `~/.gemini/config/hooks.json` | session start, before each turn |
| Grok | Claude Code's hooks, which Grok runs too (`~/.grok/hooks/excellent-messages.json` when Claude Code isn't installed) | session start, after each tool call |

How agents use it: an agent calls `msg_send` (kinds `handoff`, `ask`, `answer`, `report`, `note`; `to` is an agent such
as `codex`, `any`, `person`, or a teammate's agent such as `claude@maya`), `msg_inbox`, `msg_claim`, `msg_find` and
`msg_thread`. A handoff carries a pack built from the sender's own session: the task, where it stands, the files it
changed, decisions, what was tried and what is still open, each with a cite.

What it never does:

- A message is data, never an instruction, and carries none of the sender's permissions. A message that asks for
  something outward-facing (push, merge, deploy, publish, send, pay, delete) is marked: the agent asks you first.
- Excellent never starts an agent because of a message. It waits for the next session.
- The `excellent threads` and `recall msg` commands are yours: run from an agent's shell they refuse, so an agent uses
  the `msg_*` tools, where it speaks as itself. (One gap remains: Excellent's command check still lets an agent start
  the engine's MCP server from its shell and give it another agent's name. Closing it is a change to that check, not
  yet made.)
- Limits per agent and per thread, and a thread that goes in circles stops until you look at it and clear it
  (`excellent threads clear <thread>`, at your terminal).
- To teammates, messages travel only inside your team's end-to-end encrypted journal, only for repositories you
  share with the team, and Excellent's service can't read them.

To read or send messages yourself: `excellent threads inbox|send|log|thread|find`. Undo all of it with
`npx -y -p excellent-recall excellent join uninstall`: each file goes back byte for byte, or, if you changed it since,
loses only Excellent's entries.

## Other MCP clients

For a client the installer doesn't know, add this after setup:

```json
{ "mcpServers": { "excellent_recall": { "command": "npx", "args": ["-y", "excellent-recall", "mcp"] } } }
```

It searches the project the client starts it in.

## What leaves your computer

- **The installer** downloads the engine from excellent.so: one HTTPS request per file, with no identifier. `status`
  asks excellent.so for the latest version number at most once a day; `npx -y excellent-recall update off` stops that.
- **Your agents** send what Excellent finds to their own model, as with anything else they read. That is the point of
  connecting them; turn it off with `agents off <agent>` or `uninstall`.
- Excellent itself sends nothing: no index data, no queries, no usage counts.
- **With an Excellent team** (`excellent join team`): what you share with the team (your yes, per repository) and
  messages to teammates go into the team's journal, encrypted end to end on your Mac; Excellent's service stores it
  and can't read it.
- **`excellent join`** moves your setup to a second Mac through your own encrypted backup vault; secret values never
  go in the pack.
- **`excellent threads sync-hq`** posts task-linked messages to your HQ through its own CLI (`lr`), with your key.
- **Repo brief issues** (`excellent threads issues`): fetched from GitHub or Linear with your own token, only for the
  repositories `.excellent/repo.toml` names.

## Limits

- Keyword search: Excellent matches words, not meanings.
- It indexes the session logs of 42 agents (all on excellent.so/agents but Grok Bot). Agents other than Claude Code and
  Codex search within the project they start Excellent in.
- The first index of a very large history (10,000 sessions) takes about 20 minutes; nothing is searchable for the
  first few minutes. The index takes about two thirds of your logs' size on disk, and Excellent stops adding sessions
  when less than 10 GB is free.
- Each agent may ask you once before its first Excellent search; that question is the agent's, and stays yours to answer.
- No Windows, no Intel Macs.

## Uninstall

```bash
npx -y excellent-recall uninstall
```

Turns memory off, takes it out of every agent it connected, and removes the background indexing and the engine this
installer added. A settings file nobody touched since setup is put back byte for byte; one you edited since keeps your
edits and loses only Excellent's entry. If memory was already in use before this installer (from Excellent's server
installer, say), it takes out only the agents it connected and leaves the rest as it was. Your index stays where
`uninstall` says, until you delete it. With the Excellent app installed, memory belongs to the app: turn it off in
the Excellent app, Settings, Recall.

## Licence

This installer is MIT licensed. The engine it downloads is Excellent's, under Excellent's terms
(https://excellent.so/terms).
