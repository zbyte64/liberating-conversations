# Model assembly: run an LS string with a seat per model, and audit each model

`pnpm assembly` seats one LLM per roster entry as a deciding member of an **agent assembly**
(ADR 0073), runs an LS string through the real engine, relay and MCP bridge, and writes a run
directory that shows what each model contributed. The same run doubles as a design review:
every tool refusal is logged with its step, and at the end each seat writes a structured review
of the string.

```sh
pnpm assembly                                   # the default string with the full roster
pnpm assembly --string swarm/model-assembly/strings/smoke.json --only "haiku 5.5,deepseek v4.1 flash"
pnpm assembly --entries 2                       # only the first two structures of the string
pnpm assembly:audit .cache/model-assembly/<run> # re-run the audit on an existing run
```

Requirements: `pnpm install`, the agent each roster model runs on (Claude Code for a plain model
name such as `sonnet`; the `omp` CLI, logged in to the provider, for `provider/model`), and either a running instance at
`http://localhost:4173` (`pnpm e2e:serve`) or nothing there, in which case the harness builds
the app and serves it on `--port` (default 4176). Runs are written to
`.cache/model-assembly/<timestamp>/` (gitignored); nothing tracked changes.

## How a run works

```mermaid
sequenceDiagram
  participant H as run.ts (facilitator-only host)
  participant R as Room (engine + relay)
  participant S as Seat bridge (one per model)
  participant A as agent (seat's model)
  H->>R: create assembly, start_session(string)
  loop frame, then every step visit
    H->>A: one turn per seat, in parallel ("the room is at step …")
    A->>S: MCP tools: read libcon://step, post_note, vote, choose, markDone…
    S->>R: commands, signed by that seat
    A-->>H: DONE / PASS (turn ends)
    opt a seat's own card got a reply or attached card this step
      H->>A: one reply turn for those seats (phase "reply")
    end
    opt a consent proposal is open and an eligible seat has not answered it
      H->>A: one answer turn for those seats (phase "answer", choose)
    end
    opt a process change is open and someone has not answered
      H->>A: one process turn per seat (answer_process_change)
    end
    H->>R: release held values the step allows, advance_step
  end
  H->>A: review turn (one JSON object matching review-schema.json)
  H->>H: write state, events, transcripts; audit.ts → report.md
```

- **The facilitator never decides.** The host bridge runs with `facilitatorOnly`: host duties,
  `observe` and `design`, no `contribute`, so it is never eligible for the frame, a consent, a
  gate or a group harvest (ADR 0073 §3). It only starts the string, releases held artifacts the
  step allows and advances. Loops (a Consent Round sending the room back) are just more step
  visits. Before it moves on, the facilitator gives extra turns, one batch each, in this order:
  a `reply` turn to each seat whose own card got a reply or attached card from another seat during
  the visit (not for held cards such as Consent Round reactions, nor for a routed round's
  builds); an `answer` turn to each seat that has not answered an open consent proposal (the
  turn names the proposals and their ids, and silence never counts as consent); and a `process`
  turn to each seat when a process change is still open and has members who have not answered,
  because an open process change lapses when the step moves on. A batch gives each owed seat one
  turn, and its transcript label ends in `-reply`, `-answer` or `-process`.
- **Every seat is on the same footing.** Each seat is a separate session with the same system
  prompt (`member-brief.md` plus the background in `context/`), no built-in tools (`--tools ""`),
  no memory or user settings, one MCP server (its own bridge over HTTP), and MCP tools listed one
  by one. `agents.mjs` holds the flags for both agents. Turns run in parallel and each seat
  continues its own session between steps, so it remembers what it did.
- **Blind seats.** With `"blind": true` (the default) seats are called `Seat A`, `Seat B`… and
  declare `blind:seat-a` as their model, so no member defers to a model name. `run.json` keeps
  the mapping; the report shows both.
- **The caller can take part.** `--caller participant,co-facilitator` seats whoever started the
  run (usually a coding agent) beside the roster. As a participant it is one more deciding seat,
  blind like the others. As a co-facilitator it holds `facilitate` and gets a `facilitate` turn
  before the room moves on (`--caller-checkpoint structure`: only between structures): it can move
  on, give every seat another turn at the step, or send a process note the seats read next and the
  room sees in its chat. With `co-facilitator` alone it shares the scripted facilitator's seat: it
  never decides, and it also holds that seat's host rights (admit, grant, kick, settings).
  Its turns are handed over in `<run>/caller/` (`caller.ts` documents the files), and it acts
  through its own bridge's HTTP surface; `.claude/skills/assembly-feedback/scripts/room.mjs` is a
  client for both. The room waits `--caller-time` minutes (default 10) per turn and then goes on.
  The frame is the exception: silence never agrees (ADR 0073), so a participant who does not answer
  it stops the string with `frame-not-agreed`.
- **Watching live.** The run prints the room's invite link; open it in a browser to watch as a
  watcher (people never count in an assembly).

## What the audit measures

`audit.ts` reads only the run's own record. A model's opinion of itself is reported beside the
numbers, never mixed into them.

| Signal                                                       | Source                                      | Meaning                                                                                                                                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active steps                                                 | `events.json` (each event names its sender) | Steps that asked for something new (an artifact no earlier step of the structure held) where the seat wrote; silent steps are listed by name. Assemble, mark and merge steps are not counted.                           |
| Cards, chars/card, sourced, attached, in a zone, slot pieces | first `artifactPosted` of each card         | Volume and whether the seat used the step's form (attach to the right card, pick a zone or slot, cite a source).                                                                                                        |
| Dots, marks, choices, slot wins, bundled                     | final `state.json`                          | What **other** seats did to the seat's cards: dots spent on them, statuses set on them, choice options picked for them (e.g. "fact" in a fact check), slots they won, bundles they joined. Self-dots are counted apart. |
| Consent given, frame answers                                 | final choice values, `frameAnswered` events | How the seat decided.                                                                                                                                                                                                   |
| Near-duplicates                                              | card text                                   | Cards that repeat an earlier card by another seat (word Jaccard ≥ 0.6).                                                                                                                                                 |
| Tool calls, refusals, passes, timeouts, tokens, cost         | `turns.jsonl` (from the transcripts)        | How well the seat worked the interface, and what it cost. A seat whose price is unknown reports tokens only; Claude seats report API prices, also on a subscription.                                                    |
| Influence                                                    | other seats' reviews                        | Average 1–5 rating the other seats gave this seat.                                                                                                                                                                      |
| Design issues                                                | every seat's review, plus refusals by step  | The design-review half: where the string, a prompt or a tool got in the way.                                                                                                                                            |

The report has a scoreboard, a "working the room" table, per-step refusals, the grouped design
issues, each seat's own account, and the decisions the room recorded. `cards.md` lists every
card by step and seat with what happened to it. `metrics.json` has the same numbers for
comparing runs.

## The run directory

`records.ts` documents every file. In short: `run.json` (seats, models, options, outcome),
`string.json`, `turns.jsonl`, `steps.jsonl`, `state.json`, `events.json`, `resources/`,
`transcripts/<seat>/` (each turn's full JSON stream from the agent, with stderr when there was any),
`sessions/` (omp's session files, so a seat's whole conversation can be reopened with
`omp --session-dir …/sessions/<seat> --continue`; a Claude seat's conversation is in `~/.claude`,
under the `session` id in `run.json`), `reviews/`, and the audit's `report.md`,
`cards.md` and `metrics.json`.

## Changing the experiment

- **Models.** Edit `roster.json` or pass `--roster other.json`. `sonnet`, `haiku` or a full Claude
  model id runs on Claude Code (the one that started the run, else `claude`; or set `CLAUDE_BIN`);
  any selector `omp models` lists (`provider/model`) runs on omp. `thinking` sets a seat's level.
  Rooms hold up to 40 members. The default roster holds the five requested models plus the
  available models that advertise or rank well at creative writing (each entry's `note` says why);
  `.claude/skills/assembly-feedback/assets/roster.json` needs Claude alone. Fable and Mythos are
  left out on cost. Kimi K2.5 and MiniMax M2.5 would qualify, but on 29 Dec 2026 the `alibaba-coding-plan`
  provider answered `404 model not found` or a budget-limit error and OpenRouter had no credits; add
  them back when a provider serves them.
- **Preflight.** Before seating, every roster model is asked for one word. A model that does not
  answer is skipped and listed under "Skipped" in the report (`--strict` fails the run
  instead), because a seat that never answers blocks every consent: silence never agrees.
- **Strings.** Any LS string JSON (`{ "string": … }` or the bare string) works with
  `--string`. It is validated the way `propose_string` validates it before any model runs. An
  assembly refuses `agents-excluded` steps, so strings with private 1-2-4-All steps need an
  assembly variant. `strings/only-we-offer.json` is the five-structure strategy string;
  `strings/smoke.json` is a cheap two-structure check.
- **Background.** `--context file.md` replaces `context/libcon.md`; `--context none` gives the
  seats nothing but the room.
- **Budget.** `--turn-time` (default 10m) bounds each seat's turn; `--turn-cost` caps spend per
  turn for priced providers; `--max-steps` guards a looping string.
- **Compare runs.** Hold the string, roster and context fixed and change one thing. `--only`
  and blind seat letters keep seat ids stable across runs (a seat's letter is its position in
  the roster).
