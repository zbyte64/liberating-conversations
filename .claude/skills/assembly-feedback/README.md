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
node ~/.claude/skills/assembly-feedback/scripts/setup.mjs --roster  # picks models that answer here
```

It needs Node 22.17+, pnpm, the `omp` CLI logged in to at least one provider, and a checkout whose
`pnpm assembly` has `--caller`. Outside the checkout, set `repo`. Update with `--install --force`;
settings are stored elsewhere and survive it.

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
