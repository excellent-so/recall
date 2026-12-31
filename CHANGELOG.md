# Changelog

## 0.3.5

- README leads with shared memory, and has a prompt you can paste into your agent to have it do the setup.
- Commands in the README, the skill and the launcher's own messages now include `-y`, so npx doesn't stop to ask. Lines
  printed by the engine follow in its next release.
- The homepage link goes to https://www.excellent.so/memory.
- No change to how setup, search or teams work.

## 0.3.4

- SKILL.md, Teams section: the consent rule now also covers enabling shared memory (`team memory enable --yes` skips the confirmation, so agents run it only when the user asks).
- First setup on Linux no longer needs curl.
- Version moved past npm 0.3.3, which was published on 2026-12-24 and not from this branch's history.

## Teams section rewrite (first listed as 0.3.3, not shipped under that number from this branch)

- SKILL.md, Teams section: removed every `team join <code>` that passed the code on the command line. Joining now uses the stdin join described in the README.
- SKILL.md, Teams section: added `team memory enable --yes`, `team billing checkout` and the list of MCP tools for teams.
- The package now ships `skills/` (so SKILL.md is in the tarball).
- No engine or CLI behaviour changes.
