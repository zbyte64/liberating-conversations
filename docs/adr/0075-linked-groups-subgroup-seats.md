# 75. Proposed: linked groups, where a subgroup holds one seat in a parent group

Status: proposed. Answers the question ADR 0071 §4 left open (the delegate role and
cross-room consent). Builds on ADR 0037 and ADR 0062 (relay), ADR 0050 (Selection Process),
ADR 0058 (frame), ADR 0065 (removal), ADR 0069 (per-group keys), ADR 0070 (knock-only links)
and ADR 0071 (charter).

## Context

A working group exists at up to 40 people (ADR 0071 §4). A group that outgrows that, or
several groups that depend on each other, need to decide things together. The models in
`research/HORIZON.md` §3.2 and `research/catalog/sociocracy.md` ("Double linking,
representatives and delegate circles") agree on one thing: a subgroup takes part in the group
above it as a member, and information and influence go both ways. In XR's Self-Organising
System, each sub-circle gets equal objection power in the circle above it. In sociocracy, the
double link stops the parent from ruling over the child.

Three principles shape this record:

1. **The subgroup chooses how it is represented.** The parent group decides only whether
   subgroups may take part, and admits each one, as it admits a person.
2. **As above, so below.** A parent group is an ordinary group whose members happen to include
   groups. It agrees its own frame (ADR 0058), its agenda (ADR 0053) and its process changes
   (ADR 0054) with the same rules. A subgroup's seat has the same voice as a person's seat.
3. **Carrying is relay.** A person's answer already reaches a room through someone else's
   hands, verbatim and with `relayedBy` (ADR 0037, ADR 0062). A subgroup's decision reaching
   the parent is the same act, one level up.

What's missing is a roster entry that stands for a group, a way for the subgroup to say who
holds it, and a way for the subgroup's decisions to arrive as the seat's answers.

## Decision

### 1. A group seat is one member

`SessionMember.kind` gains `'group'`. A group seat has:

- `name`: the subgroup's charter `name` (ADR 0071) when it knocked, 1–60 characters;
- `seat`: the seat hash, as for a person (ADR 0037);
- `key?`: the subgroup's group key (§4) when the parent's charter has `identity: 'keys'`;
- `holders`: `{ peer, name }[]`, the delegates connected for it now, at most the subgroup's
  `delegates` count (§3).

The parent treats a group seat as one member everywhere:

- **Tallies.** One answer in every consent tally (`consentEligiblePeers`), on the frame,
  agenda expansions and process changes. One ballot, one set of dots, one score. One count in
  prompt answers. Quorums and gates count the seat once, present when any holder is connected.
- **Groupings.** One place in `solo`, `pairs`, `groupsOf` and the rest. The holders sit together
  in that place.
- **Size.** One member against the charter's `size` and the room cap (ADR 0002). A seat with two
  holders uses two connections, so the relay's cap of 40 peers still counts them as two.
- **Removal.** A group seat can be removed by consent (ADR 0065). The seat is "the person
  concerned": its holders are left out of the eligible answers, and the subgroup is heard
  through `respondToRemoval` like a person.
- **Attribution.** Everything a holder writes is the seat's. It shows as "Riverside (Ada)" and
  exports with both names.

### 2. The parent decides only whether subgroups may take part

The charter (ADR 0071) gains one field:

| Field | Values | The room enforces |
|---|---|---|
| `subgroups` | `no` \| `yes` | `no`: a knock asking for a group seat is dropped as `subgroups-not-allowed`. `yes`: it reaches the lobby like any knock |

A room with no charter, or no decision on `subgroups`, behaves as `no`. Once `yes`, each
subgroup still knocks and is admitted by whoever holds `host:admit` (ADR 0009), under the
parent's other charter fields (`joinRule`, `size`, `identity`). The parent never sees who is in
the subgroup, how it decides, or how it chose its holders. It can't set the subgroup's
delegation, choose its delegates or ask for a different one. Its only remedies are the ones it
has for a person: not admitting the seat, or removing it by consent.

### 3. The subgroup chooses how it is represented

The subgroup's charter gains two fields. Like every charter field, each is a consent decision
with a review date:

| Field | Values | Meaning |
|---|---|---|
| `delegation` | `delegate` \| `carry` | `delegate`: holders answer and write in the parent on their own judgement, within the subgroup's aim. This is the sociocratic delegate. `carry`: each of the seat's answers must carry a decision the subgroup reached (§5). Holders may still write notes |
| `delegates` | `1` \| `2` | How many holders may hold the seat at once. `2` is the double link's pair |

Holders are chosen by Selection Process (ADR 0050) for a role named `delegate`, with a term.
A holder's client offers the parent's seat link only while its own record shows that person
holding the `delegate` role in the subgroup. When the term ends, the link stops being offered.

The subgroup can change `delegation` or `delegates` at any time by consent. The change applies
to the seat's next answer. Holders must be human. A steward agent may relay a holder's answer
under ADR 0062, and only within the parent's own `agents` ceiling.

### 4. Joining the parent and holding the seat

1. A holder opens the parent's link (room key, knock-only or personal) and chooses "Join as
   Riverside". The knock carries `scope: 'group'` and the subgroup's charter `name`.
2. On admission, the parent's state host mints the seat secret, as a personal link does
   (ADR 0037 §1). It sends the secret in `flow-welcome` (sealed to the knocker's ephemeral key
   for a knock-only knock, ADR 0070).
3. The holder's client writes `{ parentRoomId, parentName, roomKey, seatSecret }` into the
   subgroup's room state as a **link record**. The record is sealed like the catalogue key: it
   is carried by cadence and the sealed saved record, left out of the plain ledger file and
   redacted from agents' views.
4. Any current holder opens the parent through the link record. A claim past `delegates`
   connected holders is refused `seat-taken`.
5. `rotateGroupSeat {}` (a holder, in the parent) mints a new seat secret, returns it to that
   holder only and drops the other holders' connections. The subgroup's client runs it when a
   delegate's term ends or a holder leaves the subgroup.

When the parent has `identity: 'keys'` (ADR 0069), the seat is bound to a **group key**. This is
an Ed25519 keypair the subgroup generates when it first takes a seat, kept in the link record.
Holders answer the seat challenge by signing with it. Per-person keys stay unlinkable across
groups, because the parent sees only the group's key.

### 5. Carried decisions

Under `delegation: 'carry'`, the seat's answers in the parent (`giveConsent`, `answerFrame`,
`answerExpansion`, `answerProcessChange`, `choose`, `vote` and `answerPrompt`) must include
`carriedFrom`:

```ts
carriedFrom: {
  decision: string;    // the subgroup's decision card id
  text: string;        // the decision, verbatim, 1–600 characters
  agreed: number;      // how many of the subgroup agreed
  eligible: number;    // how many were eligible
  at: number;          // when it was agreed
}
```

Without it, the answer is refused `carry-required`. The holder's client builds `carriedFrom`
from the subgroup's Decisions board (`recordAgreedDecision`, ADR 0049), and only from there.
The parent shows "Riverside agreed: '…' (7 of 7, 14 Jan), carried by Ada". The export keeps
the same line. Until the subgroup decides, the seat's answer stays unset, so it counts as not
yet: silence never agrees (ADR 0054).

The other direction is also relay:

- **Asking the subgroup.** On any open question in the parent, a holder can choose "Ask
  Riverside". This posts the parent's proposal verbatim into the subgroup, as a proposal card
  on its next Consent Round or on the side board. The card carries `carriedFrom` naming the
  parent and the proposal's version. If the parent amends the proposal (a new version,
  ADR 0049), the subgroup's card shows "changed in the parent" and its answer can't be carried
  until the subgroup answers the new version.
- **Reporting back.** A parent decision can be carried into the subgroup's Decisions board as an
  information entry (`carriedFrom`, by name, not in force). The subgroup's own rules change only
  by its own consent.

Carrying is what ADR 0037 §3 already requires of relay: the words go verbatim, with nothing
paraphrased on the way. Nothing here moves content automatically. A holder's client carries an
item when the holder chooses to, because the holder belongs to both rooms and the server
belongs to neither.

### 6. Recursion

A parent with `subgroups: 'yes'` may itself hold a seat in a higher group. Nothing limits the
depth. Each room is still one star of at most 40 peers, so a group of 40 seats over groups of
40 reaches 1,600 people without any room getting bigger. Each level decides for itself, and
only for itself, through the same structures.

## Consequences

- Equal voice between groups is structural: one seat, one answer, whatever a group's size. A
  parent that wants groups weighted by size has to decide that itself, as a published rule
  (for example a `score` structure). It never happens by default.
- Under `carry`, the parent's decisions wait on the subgroups' own decisions. Parents with
  subgroups need async gates (ADR 0036) with deadlines measured in days, not minutes. The
  founding string's help text says so.
- **Trust inside the subgroup is the subgroup's.** Every subgroup member's device holds the link
  record. A member who isn't a delegate could open the seat, or invent a `carriedFrom`, by
  changing their client. The parent can't detect this, because it can't read the subgroup. The
  subgroup can: every holder connection and every carried answer appears in its own activity
  log (`groupSeatHeld`, below). This is the same trust ADR 0072 accepts for the catalogue key.
  Signed carried decisions would need every subgroup member to hold a share of the group key.
  That's left open.
- A holder sees both rooms. Content flows between them only when a holder chooses to carry it,
  and an `agents-excluded` step's content is never carried by an agent (ADR 0062).
- The wire is additive:
  - member kind `group` and `holders`;
  - the charter fields `subgroups`, `delegation` and `delegates`;
  - `scope: 'group'` on `flow-knock`;
  - the link record in state;
  - `rotateGroupSeat`;
  - `carriedFrom` on answers and cards;
  - the refusals `subgroups-not-allowed`, `carry-required` and `seat-taken` on group seats;
  - `groupSeatHeld { holder }`, `groupSeatReleased { holder }` and
    `decisionCarried { decision, by, to }` in the subgroup's activity log.
- To test:
  - `subgroups: 'no'` and no charter both dropping group knocks;
  - admission minting a seat and writing the link record;
  - one answer per seat in every tally, and one place per seat in every grouping;
  - a seat counted once in `size` and twice at the relay;
  - `delegates` limiting holders, and `rotateGroupSeat` dropping the others;
  - the link record withheld from a member without the `delegate` role, and after the term;
  - `carry-required`, and `carriedFrom` shown and exported;
  - a parent's amended proposal invalidating the subgroup's answer;
  - removal by consent of a group seat, leaving its holders out;
  - a group key answering the seat challenge under `identity: 'keys'`;
  - the link record sealed, carried by cadence, absent from `ledgerOf` and redacted from
    agents.
