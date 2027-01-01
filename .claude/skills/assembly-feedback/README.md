# assembly-feedback: install and settings

A Claude Code skill that runs a Liberating Conversations agent assembly and collects user
feedback on the application from every seat. `SKILL.md` is what the agent follows.

## Install

The skill is part of this repository, so Claude Code finds it in any checkout. To use it from
other projects on a machine, copy it to your own skills:

```sh
git clone https://github.com/zbyte64/liberating-conversations.git
cd liberating-conversations && pnpm install
node .claude/skills/assembly-feedback/scripts/setup.mjs --install   # to ~/.claude/skills
node ~/.claude/skills/assembly-feedback/scripts/setup.mjs           # checks what a run needs
```

It needs Node 22.17+, pnpm, Claude Code (logged in), and a checkout that has
`swarm/model-assembly/agents.mjs`. Outside the checkout, set `repo`. Update with `--install --force`;
settings are stored elsewhere and survive it.

## Models

The seats are Claude models, two Sonnet and two Haiku, run by the same Claude Code as the agent
that starts the run, on the same login: they count against its usage limits. `sonnet` and `haiku`
mean the newest models that Claude Code knows; `run.json` records which answered (`answeredBy`).
Set `CLAUDE_BIN` to use another `claude`. Seats load none of your settings, hooks, skills,
`CLAUDE.md` or memory.

To change who sits in the room, point `roster` at a file shaped like `assets/roster.json`:

- `sonnet`, `haiku`, `opus` or a full Claude model id runs on Claude Code;
- `provider/model` runs on the `omp` CLI, for other providers. `setup.mjs --roster` writes a roster
  of the `omp` models that answer on this machine and uses it from then on.

Seats continue their own conversation to give feedback. Claude Code keeps those in `~/.claude` for
30 days by default, so `--feedback-only` works for that long, on the machine that made the run.

## Settings

JSON files, later ones win: `config.default.json` here, `~/.config/assembly-feedback/config.json`
(this machine), `<checkout>/.claude/assembly-feedback.json` (this project), `--config <file>`, then
command-line options. Set only what you change. `config.mjs` prints the result and its sources.
Relative paths start at the checkout.

| Setting                 | Default                                  | What                                                                                                    |
| ----------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `repo`                  | found from the working directory         | the Liberating Conversations checkout                                                                   |
| `stringsDir`            | `research/strings`                       | where LS strings are stored and looked up by name                                                       |
| `runsDir`               | `.cache/model-assembly`                  | where run directories go                                                                                |
| `prompt`                | shipped structures                       | how the agent chooses techniques and builds the string                                                  |
| `promptFile`            | none                                     | the same, from a file; replaces `prompt`                                                                |
| `roster`                | the machine's, else `assets/roster.json` | who sits in the room                                                                                    |
| `screenshots.enabled`   | `true`                                   | take pictures and show them to the seats                                                                |
| `screenshots.viewports` | `["desktop", "phone"]`                   | which watchers join                                                                                     |
| `screenshots.perSeat`   | `12`                                     | pictures shown to each seat                                                                             |
| `logging.level`         | `info`                                   | on the terminal: `quiet` (problems and results), `info`, `debug` (also build output and screen changes) |
| `logging.file`          | `run.log`                                | full log in the run directory; `null` for none                                                          |
| `caller.roles`          | `[]`                                     | your agent's part: `participant`, `co-facilitator`, both, or none                                       |
| `caller.turnMinutes`    | `10`                                     | how long the room waits for each of its turns                                                           |
| `caller.checkpoint`     | `step`                                   | ask the co-facilitator at every `step`, or once per `structure`                                         |

A machine with its own card catalog points the prompt at it:

```json
{
  "stringsDir": "~/strings",
  "prompt": "Choose techniques from the card catalog in ~/cards/. Read its README first …",
  "screenshots": { "enabled": false },
  "logging": { "level": "quiet" },
  "caller": { "roles": ["participant", "co-facilitator"] }
}
```
