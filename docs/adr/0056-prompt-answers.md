# 56. One-tap prompt answers: counts, not names

Partly superseded by ADR 0062: a member's prompt answer may arrive by relay.

## Context

The accessibility work for the room (2026-12-23) adds a way for nonverbal autistic and
otherwise cognitively impaired participants to take part without composing text. Free writing
is not the only way to say whether a prompt works for someone: on every prompt card a person
can answer **agree**, **not sure**, **disagree** or **love it** with one tap. The room needs
that answer without turning the room into a ballot that names people, and without inventing a
second voting model beside the artifacts the engine already carries.

Two boundaries shape the answer. The participant view already shows a prompt card for the
running step and a smaller card per group (a zone, rung, column, place or slot); the engine
has to keep answers to those cards apart and scope them to the step instance that asked.
And the room sees only how many people chose each answer, never who chose which: a visible
name beside `disagree` would undo the safety the one-tap path is there to give. Existing
privacy redaction (ADR 0028, ADR 0042) is a view contract over the room key, so the same
pattern applies here: the full host state keeps who answered so a person can change or
withdraw their own answer, while every redacted view, snapshot and event carries counts and
at most the viewer's own `mine`.

## Decision

### 1. Command and event

A new `contribute` command:

| Command | Effect |
|---|---|
| `answerPrompt { target, answer }` | Give, change or withdraw the sender's own one-tap answer on the running step instance. `target` is `'step'` or `'zone:<id>'` (non-empty, at most 80 characters, one word after `zone:`); `answer` is `'agree' \| 'unsure' \| 'disagree' \| 'heart'` or `null` to withdraw. One answer per peer per target; a new answer replaces the old one, and a repeated answer or withdrawing none emits nothing. |

The answer belongs to the running step instance: the string entry (`entry`), the step id, the
round (`runningRound(state)`), and — inside a cohort span — the sender's open node id. It uses
the same `writeStep` lookup as `vote` and `postNote`, so it follows the sender's node across a
cohort span, and refuses exactly as those commands do: `no-session` before a step runs,
`invalid` when a summary is showing or the session is over, `gate-closed`/`not-yet-open` when
the sender's gate or node is closed or waiting, and `agents-excluded` for an agent on a step
that keeps its content away from agents. A guest is outside the room's prompt cards
(`guest-scope`). Any admitted member with `contribute` may answer; agents may answer through
their own `answer_prompt` tool.

The event is `promptAnswered`:

```
{ type: 'promptAnswered', entry, stepId, round, nodeId?, target, peer, answer, counts, at }
```

`counts` is the room's tally after the change (`{ agree, unsure, disagree, heart }`), carried
on the event so a redacted log still replays the counts. `peer` and `answer` are the person's
change; a redacted copy for somebody else keeps the counts and blanks `peer` with `answer:
null`. State gains an optional `promptAnswers: PromptAnswerCard[]` (absent until somebody
answers, cleared when `stepStarted`/`sessionStarted` moves to a new step instance), each card
`{ entry, stepId, round, nodeId?, target, counts, answers: { [peer]: answer } }`. A rekey
renames the person's entries (`identityChanged`); a departure or kick drops their answers and
lowers the counts.

### 2. Privacy and views

`counts` is what the room ever sees. `answers` is the host's record so the same person can
replace or withdraw their answer, and `redactPromptAnswers` / `redactStateForViewer` /
`redactForAgent` keep only the viewer's own entry beside the counts (an anonymous export and
an agent see counts with no names). `redactEventForViewer` keeps a person's own `promptAnswered`
and turns everyone else's into counts only, so an exported or fanned-out log carries the
tallies without the names and still replays to the same counts.

`FlowView.promptAnswers` is the current step instance's list:

```ts
readonly promptAnswers: readonly {
  readonly target: string;
  readonly counts: Readonly<Record<PromptAnswer, number>>;
  readonly mine: PromptAnswer | null;
}[];
```

It is empty when nobody answered, hidden in the cohort overview and on a summary, and scoped
to the viewer's node inside a cohort span. There are no names in the shape at all. The web
room provides its `PromptAnswer` context from this list, and `FlowSession.answerPrompt` /
`ResilientFlow.answerPrompt` wrap the command for the page's `flow?.answerPrompt(target,
answer)`.

### 3. Agents

The MCP bridge adds `answer_prompt { target, answer }` (`contribute`) that sends the agent's
own `answerPrompt`: agents answer for themselves here, unlike ballots where their tools relay
a member's recorded vote. `libcon://step` carries `promptAnswers` so an agent reads the
counts and its own answer like any participant. The engine does not treat agent answers
specially beyond `contribute` and `agents-excluded`.

## Consequences

- Every prompt card can offer one-tap answers on any surface without per-structure authoring;
  a structure with no artifacts still has a prompt card the room can answer.
- Answers are additive on the existing flow bodies: older peers ignore `answerPrompt`,
  `promptAnswered` and the optional state field. No protocol schema changes (the flow payload
  is opaque and validated by the engine); the spec documents the vocabulary.
- Counts survive redacted snapshots, exports and events, while names never leave the host's
  full state and a person's own replayed record. Tests cover answer/change/withdraw, target
  isolation, step/round/cohort scoping, refusals outside a running step and on excluded steps,
  rejoin/kick, redaction, the FlowView shape and the MCP tool.
- The facilitator's steering model is unchanged: this is a signal on the prompt card, not a
  consent gate, ballot or decision record. Where a structure needs a binding choice or
  consent, it still declares a `choice` artifact.

## Amendment (2026-12-25): reactions on one note card

Answers on a zone's card were ambiguous: a thumb on a zone holding six notes did not say which
note it meant. The zone target is gone. `target` is `'step'` or `'note:<id>'` (at most 160
characters), where `<id>` is a `noteId`, `<artifactId>@<owner>` for a value without a note id,
or `<artifactId>@<owner>#<n>` for one entry of a list value. An id the session does not hold is
refused `unknown-note`. A board card's answers follow the card rather than the step instance: a
note's are one card for the whole session (a `noteId` survives steps, carry-over and
structures), and a value's last until the next structure entry (the same artifact and owner
name a new value there). The web app shows them as each note's reactions in its foot, read-only
on the summary. The step's own card is unchanged.
