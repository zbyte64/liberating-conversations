# Steward message templates

Every template is a shape, not a script: `<…>` placeholders are filled from the engine's own
data. Rules that hold for all of them:

- **Every ask states its cost.** `<cost>` is the current `libcon://contract` `cost` line
  (for example "about 4 minutes, one proposal"); never invent minutes or asks. A digest or
  sitting lists each ask's own cost.
- **No content by default.** Pointer-only messages carry only the cost line and the person's
  own link (or, in a headless Consent Round, the Artifact page and their code, sent
  privately). Content-bearing text appears only when the group opted in plainly and the step
  is `group`/`all` (never `agents-excluded`), and then only what was recorded, verbatim.
- **Never include** anyone's code, personal link, room key, calendar details, sealed or held
  values, author-only writing, `agents-excluded` content, or a synthesis nobody wrote.
- Send through the person's chosen channel (a DM for Slack, never a channel) and record the
  reach with `record_reach` **before** sending; if refused, do not send.

## Pointer-only nudge (one per gate)

Sent once per member per gate, after `record_reach { peer, kind: "nudge" }` is accepted.
Nothing else goes in the message — no step text, no counts, no other names.

```text
There's a step waiting for you (<cost>).
<their own personal link>
```

In a headless Consent Round (`link` is null), the pointer is the Artifact page and their own
member code, sent privately:

```text
There's a step waiting for you (<cost>).
<Artifact page> — your code: <their own member code>
```

## Daily digest (at most one per person per 24 h)

Sent after `record_reach { peer, kind: "digest" }` is accepted; refused `digest-too-soon`
means do not send. One message batches every open ask across steps, each with its cost.
Re-entry lines come from `libcon://contract` `reentry` and `libcon://activity` as recorded —
quote them verbatim, never add analysis, a recommendation, or anything a person did not
write. Keep it pointer-only unless the group opted in to content-bearing messages and every
step mentioned is agent-readable.

```text
Hi <name> — here's what's waiting for you:
- <open ask 1> (<its cost>)
- <open ask 2> (<its cost>)

Where things are:
<contract.reentry lines and libcon://activity lines, verbatim; omit unless content-bearing is opted in>

<their own personal link>
```

## Re-entry opener

When someone returns to the room or a new step opens after time away. Re-entry is paid by
the system: the room's own `reentry` lines carry where they are and what came before, so the
message never asks them to reconstruct context or redo work. Pointer-only by default: the
re-entry lines go in only when the group opted in to content-bearing messages and the step is
agent-readable; otherwise the link opens the room, which shows them.

```text
Welcome back — <contract.reentry lines, verbatim; omit unless content-bearing is opted in>.
Waiting for you: <current step or structure> (<cost>).
<their own personal link>
```

## Sitting invite (sync sitting)

Sent with or before the calendar event created from the calendar MCP's `suggest_time`
results; availability is collected privately and only the agreed slot is shared. Align the
gate deadline with the sitting. If nothing is contested after the reveal, cancel the sitting
instead of sending this.

```text
<Structure or string> — a live sitting, <date and time> to <end time> (<its cost>).
Agenda (contested items only, from the revealed tallies/objections): <item — counts or ends; omit unless content-bearing is opted in, else "N contested items">
<their own personal link>
```
