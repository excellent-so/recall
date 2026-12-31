---
name: excellent-recall
description: Search the user's past Claude Code and Codex sessions on this computer, with a citation for every answer, using Excellent Recall. Use when the user asks what was decided, tried, fixed or said in an earlier session ("what did we decide about the retry limit?", "how did we fix this last time?", "which command finally worked?"), or before redoing work that an earlier session may already have done. Also sets Recall up if it isn't installed.
---

# Excellent Recall

Recall indexes the session logs Claude Code and Codex already keep, on this computer, and lets you search them. No
account, no AI model and no server: results are the words the agents wrote, each with a citation such as
`claude:4f1c…#12`.

## If Recall isn't set up

You'll know because no `recall_*` tools are available. Tell the user what setup does, then ask before running it:

```sh
npx -y excellent-recall
```

It finds Claude Code and Codex, says how much history it found and how much disk the index takes, adds Recall to both
agents, and indexes in the background. It asks first; `--yes` skips the question. The user then restarts the agent.
`npx -y excellent-recall doctor` explains what it sees; `npx -y excellent-recall uninstall` removes everything it added.

Without restarting, `npx -y excellent-recall search <words>` searches from the shell.

## Answering from past sessions

1. Call `recall_search` with the question's most distinctive words (names, error text, file names), not the whole
   sentence.
2. If a hit and the turns next to it answer the question, answer and cite each fact as `session#turn`.
3. Otherwise call `recall_read` around the best hit to read the surrounding turns.
4. If the answer can change over time (a count, a status, the latest value), prefer the newest matching session;
   `recall_sessions` lists sessions by date.
5. Use `recall_grep` only for exact text, such as an error message or a command. If it finds nothing, go back to
   `recall_search`.
6. Spend about five calls per fact. If you still haven't found it, say you don't know rather than guessing.

Quote what the sessions say; don't present a guess as something an earlier session decided. Recall replaces the keys
it recognizes before storing anything, but if a result still shows something secret, don't repeat it.

## Teams

Excellent Teams commands run through the same package, which hands them to the engine:
`npx -y excellent-recall team create --name <name>`, `team invite`, `team join`, `team status`, `team members`,
`team leave`, `team web-login`, `team memory enable --yes`, `team memory status|sync|share|search`,
`team billing checkout`, and the rest listed by `npx -y excellent-recall team --help`.

Never put an invite code on the command line: pipe it to `team join` on standard input, for example
`printf '%s' "$INVITE_CODE" | npx -y excellent-recall team join`. `team memory enable --yes` shares the repositories the
user chose with the team. Two steps stay with people: each teammate agrees for themselves (no agent can approve it for
them), and an owner pays at Stripe (`team billing checkout` returns the link; the MCP tool is `team_billing_checkout`).
The same steps are MCP tools: `team_create`, `team_invite`, `team_join`, `team_status`, `team_memory_enable`,
`team_memory_remove`, `team_billing_checkout`. Add `--team <name or id>` when the user is in more than one team. The engine answers
in JSON. Creating, inviting, enabling shared memory, removing or leaving changes the team for other people: run those only when the user asks.
To search what the team shares, call `recall_search` (also `recall_read`, `recall_grep`, `recall_sessions`,
`recall_context`) with `"scope": "team"`; `recall_team_status` says whether the team index is ready.

Source and docs: https://github.com/excellent-so/recall
