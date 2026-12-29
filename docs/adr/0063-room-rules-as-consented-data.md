# 63. Room rules are consented data, checked by the state host

Status: accepted (implemented 2026-12-29). From `research/HORIZON.md` §2, §6 and
`research/CHEAP_MODERATION.md` §4.1 (tier T0) and §4.3. Builds on ADR 0028 (rate limits), ADR
0041 (reply stacks), ADR 0049/0051 (rule-bearing decision cards), ADR 0057 (prompt cards) and
ADR 0058 (frame step). Model-based moderation (the T2 classifier, a `moderate` capability for
agents and the bridge's decisions-only mode) is deliberately left out and will get its own
record.

**Implementation note (2026-12-29).** Implemented end to end: the closed `RoomRule` schema
(canonical in `@libcon/protocol`, re-exported from `@libcon/structures` and generated into
`spec/schemas/room-rule.schema.json`), `STARTER_ROOM_RULES`, content checks on the state host,
host-local time rules, rule-bearing Consent Round cards and ledger rows, `roomRulesOf` with
stricter-rule-wins, the frame's "How we work" section, the "Our agreements" prompt card, the
read-only `libcon://rules` MCP resource and the Markdown export. Two notes: the `flags` rule
kind now takes effect with ADR 0064 §2 (`min` distinct people naming the same need withhold a
card, default 2); and no separate frame command edits a room rule: a rule changes or drops only
through a Consent Round decision (including its `retires` list), while the frame re-adopts the
rules already in force. Carried rule and charter cards cannot be deleted, un-kept or marked
without a consent decision (cross-kind offers excepted).

**Review follow-up (2026-12-29).** Slow mode reads a host-clock `admittedAt` recorded by the
reducer on admission (kept across rekeys and identity changes; a personally invited member’s
first claim starts it), not the `joinedAt` admission counter, and a relayed content write is
charged to its valid `relayFor` author. Active rules are read from the Decisions board copy
(`@board`) only, so retiring a rule decided in the same run takes effect even though the step
copy remains as a record; lazy-consent follows the same board-only rule. Every active `words`
list is applied as a union, each keeping its own `action`, `match` and `text`, and every active
`slow-mode` rule is applied independently (the strictest applicable `perMinute` wins). The link
counter scans linearly, and `postNote` text is capped at 2000 characters like `editNote`.

## Context

A public working group needs moderation, and the room is end-to-end encrypted (ADR 0009), so
the relay can't scan anything. Production moderation is mostly deterministic: Reddit's
AutoModerator handled 29–81% of comment removals in the subreddits studied, and Discord's
AutoMod is keyword lists, mention limits and slow mode. Two governance results shape how the
rules should live:

- **Visible rules invite people in.** On r/science, showing the rules raised newcomer
  participation by 70% (Matias, PNAS 2019).
- **Rules bind best when the people they bind chose them** (Ostrom), and an explanation that
  arrives at once lowers repeat removals (Jhaver et al. 2019; Riot's 5–10 minute feedback).

What exists today: one host-local token bucket per peer (30 burst, 5 per second,
`packages/engine/src/host.ts`), a 2000-character cap on edited notes and board notes (a new
step note has none), and `rule?: 'lazy-consent'` on
decision cards, which only a consent decision can create or retire (ADR 0051). Nothing lets a
group say "no more than two links in a note" or "replies are for reflecting back what you
heard", and nothing shows a group its own agreements when a session opens.

## Decision

### 1. A rule is a small, closed data shape

`RoomRule` (in `packages/structures`, schema-generated into the spec) is one of:

| Kind | Fields | Checked |
|---|---|---|
| `length` | `max` (20–2000 characters) | On `postNote`, `editNote`, `postBoardNote`, `editBoardNote` |
| `links` | `max` (0–10) | Same commands; a link is any `scheme://` or `www.` run |
| `repeat` | `within` (1–20 of the author's own recent cards) | Same commands; identical trimmed, case-folded text by the same author |
| `words` | `list` (1–200 phrases of ≤ 60 characters), `match: 'word' \| 'phrase'` | Same commands; case-folded, Unicode-normalised; **no regular expressions** |
| `replies` | `mode: 'on' \| 'reflect' \| 'off'` | `postNote` with `replyTo` |
| `rate` | `perMinute` (1–30) | Every content-bearing command from one member |
| `slow-mode` | `minutes` (1–60), `perMinute` (1–10) | Content-bearing commands from a member admitted less than `minutes` ago |
| `flags` | `min` (2–10) | Need flags (ADR 0064) |
| `removal` | `mode: 'by-consent'`, `hearingHours` (1–168, default 24) | Kick and removal (ADR 0065) |

Every rule also carries `id`, the group's own `text` explaining it (1–280 characters), and,
for the content kinds, `action: 'refuse' | 'withhold'`. `rate` and `slow-mode` only refuse.
`flags` and `removal` carry no action of their own; their records say what they change.

There are no regular expressions because the state host evaluates every rule on every write.
A pathological pattern would stall the room, and a phrase list covers the cases groups
actually write.

`replies: 'reflect'` keeps one-level reply stacks (ADR 0041) but labels the reply composer
"What I heard" and marks the card `reflection: true`. The engine can't check that a reply is a
reflection; the label sets the expectation. `'off'` refuses `replyTo`. Polis has no reply
function by design, and in public rooms this is the cheapest lever against back-and-forth.

### 2. Rules exist only through consent

A rule is a decision. The `notes` artifact of a Consent Round may declare `roomRules: true`,
which lets a proposal card carry a `roomRule` (versioned with the card, ADR 0049).
`recordAgreedDecision` gains `roomRule?: RoomRule` and writes it onto the decision card, beside
the existing `rule` field. As with `lazy-consent` (ADR 0051):

- `postBoardNote` refuses a `roomRule` (`invalid`).
- `markBoardNote` can't retire a card that carries one. A later consent decision retires it
  through `retires`, and an amended rule is a new decision that retires the old one.
- `ledgerOf` exports `roomRule` only from a card with `decision` provenance, or from a
  ledger-carried rule record. The ledger entry schema gains `roomRule`.

`roomRulesOf(state)` returns the active rules: non-retired, rule-bearing cards on keep boards.
When two active rules have the same kind, the stricter one applies. A room with no rule cards
behaves exactly as today.

A starter set, `STARTER_ROOM_RULES` in `packages/structures/src/templates.ts`, is offered to a
new working group as a proposal, in our own words (ADR 0071). It holds a length limit, a link
limit, a repeat rule, a slow mode for new members, `flags: { min: 2 }` and
`removal: 'by-consent'`. It ships **no word list**: a list of forbidden words is the group's
to write, and a list chosen for everyone by the operator is where tone policing starts
(`research/NONVIOLENT_COMMUNICATION.md` §3).

### 3. Where each rule is checked

- **Content rules** (`length`, `links`, `repeat`, `words`, `replies`) are pure functions of
  state and command, checked during command validation on the state host. The reducer stays
  clock-free, and every replica derives the same verdict.
- **Time rules** (`rate`, `slow-mode`) are host-local, like the token bucket (ADR 0028). They
  are charged before validation, they aren't replicated, and a promoted deputy starts with
  fresh counters. `slow-mode` reads the member's host-clock `admittedAt`.
- **Agents are bound by the same rules** as people.
- **`agents-excluded` steps are checked the same way.** These checks run on the state host,
  which already holds the room's memory, so no new reader is added.

A `refuse` verdict is a refusal, `room-rule`, whose detail is the rule's `text`. It goes only
to the sender, and the sender sees it before anything is posted. A `withhold` verdict accepts
the write and emits `noteWithheld` with `{ rule: id }` (ADR 0064), so the author keeps the
card, sees the group's words for why, and can revise it.

The reason is always the group's own text, never generated. Rules never remove, kick or ban
anyone.

### 4. The group sees its rules when the session opens

When active rules exist, the frame step (ADR 0058) shows them under "How we work", and the
first step of each structure shows an "Our agreements" prompt card (ADR 0057) listing each
rule's `text`. The card can be folded but not removed. Each person sees it once per session
unless they open it again.

Rules carried from an earlier run are in force from the start of the session. The frame shows
them, and agreeing the frame re-adopts them. This differs on purpose from lazy consent, which
stays inactive until the frame agrees it (ADR 0058 §3). Lazy consent turns silence into
agreement and so can act against a person. A room rule limits what anyone can write, and
dropping it at the start of each session would let one newcomer switch off a group's
protections. A frame amendment can still change or drop a rule, and the change applies once
the amended frame is agreed.

Mid-session, a rule changes only through a consent decision, because loosening a rule doesn't
protect anyone the way narrowing lazy consent does.

### 5. Tools and exports

`libcon://rules` serves `roomRulesOf` (ids, kinds, fields, text). The MCP bridge gains no tool
that writes a rule. An agent may draft a rule proposal in a Consent Round like any other
proposal text, and only people consent. The Markdown export lists the rules in force, with
who agreed each one and its review date.

## Consequences

- Moderation for most rooms costs nothing to run and needs no model: microseconds per write on
  the state host.
- Every refusal and withheld card explains itself in the group's words, at once.
- Rules are visible, chosen by consent, reviewed on a date (ADR 0051) and carried by the
  ledger. A group that welcomes heated debate simply writes fewer rules.
- A hostile state host can skip the checks. It is already trusted with the room's memory, so
  this adds no new risk, but public groups should prefer a state host they chose.
- A word list is easy to evade. It is a floor, not a filter, and the ADR doesn't pretend
  otherwise.
- To test:
  - each rule kind's validation and limits;
  - refuse versus withhold;
  - stricter-rule-wins;
  - time rules being host-local and fresh after promotion;
  - agents bound by the same rules;
  - `replies: off` and `reflect`;
  - `roomRule` refused on plain board notes and retired only through `retires`;
  - ledger round trip;
  - the frame section and the "Our agreements" card;
  - `libcon://rules`.
