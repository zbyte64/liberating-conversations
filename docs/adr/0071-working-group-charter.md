# 71. A working group's charter: founding decisions by consent, enforced by the room

Status: accepted (implemented 2026-12-29). From `research/HORIZON.md` §3. Builds on ADR 0002 (the
room cap, 40 peers), ADR 0049–0051 (consent, roles and decision cards), ADR 0058 (frame step), ADR
0063 (room rules) and ADR 0066/0069/0070 (nudges, keys and knock-only links). ADR 0072 depends
on it.

**Implementation note (2026-12-29).** Implemented end to end, with one addition from ADR 0072:
the `name` charter field (1–60 characters, the catalogue's validation) is offered in the founding
string's first sitting beside `aim`, because the public catalogue needs a consented display name.
Implemented end to end: the closed `Charter` schema
(canonical in `@libcon/protocol`, re-exported from `@libcon/structures` and generated as
`spec/schemas/charter.schema.json`), `charter: true` on the Consent Round proposals, charter
proposal cards with change-versioning and automatic same-field retirement, `charterOf` /
`activeCharterFieldsOf`, ledger and cadence carry with cross-kind provenance never activating,
the frame's "Who we are" section and adopted-charter snapshot, and the `found-a-working-group`
starter string (`starterCards` seed the seven membership defaults and the starter room rules
when the entry opens). Enforcement on the state host covers `joinRule: 'invite'` (`invite-only` on seatless knocks
and knocks whose seat is not already on the roster, re-checked by `admit`), `size` (`group-full`
on human admission and invites), the `agents` ceiling (grants, defaults, admissions and
acting-host handover never give an agent `host:*` in a chartered room, overriding host
delegation; an agent owner reclaiming its own room in `FlowHost.adopt` keeps its host duties so
an agent-created room does not brick), `oneSeatPerModel` (`seat-taken`; refused `invalid`
outside an agent assembly), and the frame's charter display; lowering a field removes nobody,
and the console reports how many members are over the agreed size. Carried rule, room-rule and
charter cards cannot be deleted, un-kept or marked without a consent decision (cross-kind
offers excepted). `identity: 'keys'` is now enforced by ADR 0069 (`key-required` on knocks and claims, with
challenge signatures). The other fields owned by later records remain recorded and exposed:
`nudges` by ADR 0066 (there is no `settings.nudges` yet; ADR 0066 reads the charter field and
locks the host setting while it decides it) and `visibility: 'listed'` catalogue publishing by
ADR 0072's client half. As with
room rules (ADR 0063), a frame amendment does not edit charter fields directly: they change
only by a Consent Round decision, and agreeing the amended frame re-adopts the fields in force.

## Context

FUTURE_DIRECTIONS has the public self-organise into working groups that decide their own
visibility, moderation rules, size and participation. The history is a warning. Occupy's
general assemblies ran for hours, a few blockers held the camp hostage, and the process
favoured people with unlimited time. Jo Freeman's "Tyranny of Structurelessness" explains why:
groups without formal structure grow informal hierarchies that nobody can hold to account.

What works keeps the structure explicit:

- Extinction Rebellion's Self-Organising System gives roles mandates and keeps roles and
  circles visible.
- Sociocracy starts a group with its aim, membership and first roles, each decided by consent
  with a term.

libcon already has most of the pieces: consent instead of agreement (ADR 0049), review dates
(ADR 0051), roles by Selection Process (ADR 0050), async gates (ADR 0036) and process changes
where silence never agrees (ADR 0054). A recurring room is already one room with one roster
and one key across runs (ADR 0048).

What's missing is somewhere to record what the group decided about itself, and a room that
acts on it.

## Decision

### 1. The charter is a set of decision cards

A Consent Round proposal may carry `charter: { field, value }` (its notes artifact declares
`charter: true`, as `roomRules: true` in ADR 0063). When agreed, `recordAgreedDecision` writes
it to the Decisions keep board with a review date. A charter decision on a field
automatically retires the earlier active decision on the same field, so `retires` doesn't
have to name it. Like rule cards, charter cards can't be retired by `markBoardNote`. They
travel in the ledger and carry through cadence runs.

`charterOf(state)` returns the active value of each field, or `null` when the room has no
charter. A room with no charter behaves exactly as today.

| Field | Values | The room enforces |
|---|---|---|
| `name` | Text, 1–60 characters | The group's public name: shown on the frame step and, if listed, in the catalogue (ADR 0072) |
| `aim` | Text, 1–280 characters | Shown on the frame step and, if listed, in the catalogue |
| `visibility` | `hidden` \| `listed` | Only a `listed` group may publish a catalogue entry (ADR 0072) |
| `joinRule` | `invite` \| `knock` | `invite`: a knock without a seat, by room key or knock-only link, is dropped as `invite-only`. `knock`: the lobby, as today |
| `size` | 2–40 human members | `admit` and `inviteMember` are refused `group-full` past it. The relay's cap of 40 peers (ADR 0002) is unchanged |
| `identity` | `names` \| `keys` | `keys`: seats and knocks need a per-group key (ADR 0069) |
| `agents` | `none` \| `observe` \| `steward` \| `facilitator` | A ceiling on agents' capabilities: `none` refuses admitting an agent (`agents-not-allowed`); `observe` allows `observe`; `steward` adds `contribute` and `relay`; `facilitator` adds `organize`, `facilitate` and `design`. A grant above the ceiling is refused `over-charter`, and no agent is ever granted a `host:*` capability in a chartered room |
| `languages` | 1–3 BCP 47 tags | Shown in the catalogue |
| `nudges` | `offer` \| `off` \| `person` | Sets `settings.nudges` (ADR 0066); `person` leaves it unset. The host can't change it while the charter decides it |

Some founding decisions are not charter fields:

- moderation rules are room rules (ADR 0063);
- roles are Selection Process records (ADR 0050);
- removal by consent is the `removal` rule (ADR 0065).

Lowering `size` below the current membership, or `agents` below a current grant, removes
nobody. It takes effect on the next admission or grant, and the console shows "4 over the
agreed size".

### 2. The charter is shown, and adopted again each session

The frame step (ADR 0058) shows the charter under "Who we are", above the room rules, with
each field's review date. Agreeing the frame adopts it for the session. The frame can amend
it, and so can a later Consent Round. Charter fields stay in force before the frame is agreed,
for the same reason room rules do (ADR 0063 §4). Otherwise one newcomer could open a hidden
group to the public, or let agents in, just by being in the room.

### 3. A founding string

A starter string, `found-a-working-group`, runs as three sittings. Each can be `async` through
personal links, so founding doesn't need everyone in one long meeting:

1. **Name and aim.** Proposal Forming, then a Consent Round on the `name` (a starter card beside the aim drafts) and the `aim`.
2. **Membership.** A Consent Round with one proposal card per field (`joinRule`, `size`,
   `identity`, `visibility`, `agents`, `languages`, `nudges`), each prefilled with a
   conservative default (`invite`, 12, `names`, `hidden`, `observe`, the browser's language,
   `person`). After it, a Consent Round on `STARTER_ROOM_RULES` (ADR 0063).
3. **Roles.** Selection Process for a facilitator and a secretary, each with a term.

The string is in our own words. Sociocracy For All's three-meeting start was studied and not
adapted, because its licence is unclear (`research/catalog/sociocracy.md`).

### 4. Size, and what's beyond it

The charter's ceiling is 40, the room cap. The founding string's help text recommends a
working group that **deliberates at 5–15** (the Stanford deliberation rooms used 8–15) and
**exists at up to 40**. A group that needs to grow splits into linked groups: the sociocratic
double link and XR's circles. That needs a delegate role and cross-room consent, which this
record doesn't decide. Invite trees, where an inviter vouches for each invitee, are left for
those groups of groups. At 40 people, a person admitting each knock is still enough.
(Proposed: ADR 0075 decides linked groups, and ADR 0077 adds join policies, the interface
that invite trees would plug into.)

## Consequences

- A group's decisions about itself are explicit, visible, reviewed on a date and enforced by
  the state host, not by a facilitator's memory. That answers Freeman's critique within one
  group.
- Founding takes three sittings, or three async gates. That's the cost of having a structure
  at all, and async tempo keeps it away from the Occupy failure of whoever has the most time
  winning.
- The `agents` ceiling overrides host delegation (ADR 0006) in chartered rooms. A host can't
  hand host duties to an agent the group didn't agree to.
- A malicious state host can ignore the charter. Charter decisions are in the replicated
  record, so every member can see the breach, but nothing in the protocol prevents it. This is
  the same trust as for room rules.
- To test:
  - charter proposal cards and auto-retire per field;
  - `charterOf` with no charter;
  - each field's enforcement: `invite-only`, `group-full`, `key-required`, the agent ceiling
    and `over-charter`, no `host:*` for agents, nudges locked;
  - lowering a field removing nobody;
  - the frame's "Who we are" and in-force-before-frame;
  - ledger and cadence carry;
  - the founding string's schema and defaults.
