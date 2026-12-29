# 78. Proposed: personal block lists, kept on the person's own device

Status: proposed. From `research/CHEAP_MODERATION.md` (shared ban lists and their governance
cost) and the public door of ADR 0077. Builds on ADR 0007 (free-text names), ADR 0010 (local
history), ADR 0065 (removal by consent), ADR 0068 (repair structures) and ADR 0069 (per-group
keys).

## Context

libcon's sanctions all belong to the group. A kick is recorded as a suspension, and removal is
decided by consent, with the person concerned heard first (ADR 0065). That's right for harm to
the group. It's wrong for a person who doesn't want to read someone, or be paired with them,
and who shouldn't need the room's agreement for that. Public doors (ADR 0077) and the catalogue
(ADR 0072) will bring strangers together, so this need is coming.

What a block list may do is limited by the rest of the system:

- **Names are free text** (ADR 0007), and per-group keys are unlinkable across groups by design
  (ADR 0069). A person in one room can't be recognised in another, and that's on purpose.
- **There is no server state** (ROADMAP §6), so a block list can't live on a server.
- **Room state is replicated** to deputies (ADR 0026), and per-viewer redaction is applied to
  the views people read, not to what the state host holds (`privacy.ts`). Anything a room
  stores, its state host can read.
- **The record must stay honest.** A blocked person still counts. Hiding their objection from
  someone's view of a consent tally would make that person agree to something they can't see.

Fediverse blocklists show what goes wrong when block lists are shared: they turn into
sanctions without a hearing (`research/CHEAP_MODERATION.md`). This record keeps them personal.

## Decision

### 1. A block is personal, local and silent

A **block** is an entry on the blocker's device:

```ts
{
  room: string;       // the room id it was made in
  seat?: string;      // the blocked member's seat hash, when they have one
  key?: string;       // their did:key in that room (ADR 0069), when they have one
  peer: string;       // the peer id at the time, for members with neither
  name: string;       // the name they used, for the blocker's own list
  at: number;
  apart: boolean;     // also keep us apart in groups (§3)
  warnByName: boolean;  // warn me in other rooms (§4)
}
```

Blocks are stored in IndexedDB next to opt-in local history (ADR 0010), at most 500 entries.
They are included in the identity export file (ADR 0069 §1, "Export identity") so they can move
to another device. They never appear in room state, events, the ledger, Markdown or JSON
exports, or anything sent to the Worker.

The blocked person is never told, and nothing in the room records the block. A block can be
made on any member, a group seat (ADR 0075) or an agent. A person can't block themselves or a
guest's single answer.

### 2. What a block changes, in the blocker's view only

| Surface | Effect |
|---|---|
| Cards, notes, replies, drawings, topic and breakout cards they wrote | Collapsed to "Hidden: someone you blocked" with a count. A tap shows them for that view only. Drawing strokes dim to 20% |
| Replies and reactions to the blocker's cards, and mentions | No notification. The reply is collapsed like any of their cards |
| Consent tallies, frame, agenda, process changes, removal questions, ballots and scores | **Unchanged, with names.** A decision is the group's, and the blocker sees exactly who agreed and who objected |
| Facilitation (steps, timers, instructions, the plan) | Unchanged. A block hides content, not the process |
| Their presence in the roster | Shown, with a "blocked" mark visible only to the blocker |

A seat or key match carries a block across sessions and cadence runs of the same room. A
peer-only block lasts until that peer id leaves. The block sheet says so.

### 3. Keeping apart in groups, without telling the room

With `apart: true`, the blocker's client sends `keepApart { peers }` to the room's **state host
only**:

- The request is sealed to the state host's box key. A state host publishes an ephemeral P-256
  public key in room state (`hostBox`, new at every migration), and the request uses ECDH,
  HKDF and AES-GCM, as the knock welcome does (ADR 0070 §2). It travels as an ordinary command
  frame, so the relay and other members see only that a frame was sent.
- The host keeps the set in memory, outside `SessionState`. It isn't replicated, sealed,
  carried or exported. A deputy that takes over has none, and each client sends its request
  again to the new host's box key.
- **A client never sends it to the person it names.** If the blocked member is the state host,
  or becomes it, the request isn't sent. The blocker sees "We can't keep you apart while they
  hold the room".
- The grouping functions (`pairs`, `groupsOf`, `merge`, `rotatePairs`, `exact`, breakout
  placement in ADR 0076) take the set as a soft constraint. They prefer a grouping that
  separates every pair named in it, and fall back to the ordinary result when none exists, for
  example in a room of two. `rotatePairs` treats the pair like `avoidRounds`. The seed and the
  rest of the rule are unchanged, so a grouping is still reproducible from the same inputs.
- When a grouping couldn't keep them apart, only the blocker's client is told (a sealed reply
  to the request), and it shows "You're with someone you blocked this round. You can step out".
  `stepOut {}` (new, the sender only) moves the sender to work solo for the rest of that step.
  Nobody else is told why.

A self-selected breakout (ADR 0076) isn't changed. The blocker's pick board marks the topics
where someone they blocked has picked, from the public picks.

### 4. Other rooms: a warning by name, never a block

Identities don't link across rooms, so a block can't follow a person into another room. With
`warnByName: true`, the blocker's client compares names in a new room's roster, and on the door
and catalogue boards (ADR 0072, ADR 0077), with its block list. It shows "Someone here uses a
name you blocked elsewhere". It never hides or collapses anything on a name match, because names
are free text and anyone can type anyone's. `warnByName` is off by default.

### 5. A block isn't a sanction

- A block never counts toward a removal, a report or a catalogue report. Removal remains
  the group's decision (ADR 0065).
- Blocks are never shared, pooled or imported from someone else. There is no subscription to a
  list.
- The block sheet names the group's options beside the button: "If this is about harm to the
  group, you can ask for a Restorative Circle (ADR 0068) or propose removal (ADR 0065)".
- An agent never blocks on a person's behalf and never reads a person's block list. The steward
  and facilitate skills say so.

## Consequences

- A person can stop reading someone, and usually stop being paired with them, without asking
  anyone and without the other person knowing.
- The state host learns who asked to be kept apart from whom, but only while the blocked person
  isn't the host. That's the minimum any grouping change needs. The block sheet says it in
  those words.
- A careful observer could infer a keep-apart pair from many rounds of groupings that never
  pair them. With soft constraints and shuffled seeds, this needs many rounds, and it reveals
  a preference, not a reason.
- Decisions stay honest. A blocker who sees an objection from someone they blocked has to
  engage with it, or step aside through the group's process.
- Name warnings across rooms are weak by design. Strong cross-room blocking would need linkable
  identity, which ADR 0069 rules out.
- The wire is additive:
  - `hostBox` in room state;
  - `keepApart` as a sealed command with a sealed reply;
  - `stepOut`;
  - a keep-apart set on the grouping functions.

  Nothing about blocks is in `SessionState`.
- To test:
  - collapsed content, notification suppression and reveal-per-view;
  - tallies and the process unchanged;
  - seat and key matching across sessions;
  - export, ledger and Worker traffic free of block data;
  - `keepApart` sealed to the host and unreadable to other members;
  - not sent when the blocked member hosts, and resent after migration;
  - every grouping kind separating a pair when possible and falling back when not;
  - the blocker-only "you're with" notice;
  - the breakout and door markers;
  - name warnings off by default and never hiding;
  - identity export and import carrying blocks.
