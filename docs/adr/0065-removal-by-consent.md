# 65. Removing a member by consent, and bans that stick to the seat

Status: accepted (implemented 2026-12-28). From `research/NONVIOLENT_COMMUNICATION.md` §5 and §6.5
and `research/CHEAP_MODERATION.md` §4.5 and §5. Builds on ADR 0054 (process changes), ADR 0051
(review dates), ADR 0063 (the `removal` rule) and ADR 0068 (Restorative Circle). ADR 0069 adds
key-bound bans.

## Context

FUTURE_DIRECTIONS asks for "ban voting". A majority poll on a person is the opposite of what
the rest of the room does. Sociocracy removes a member by the consent of everyone except the
person concerned, after hearing them, for a term. Ostrom adds graduated sanctions and cheap
conflict resolution. Removal is still legitimate: after Reddit's 2015 bans, hate speech from
the remaining users fell by at least 80% (Chandrasekharan et al. 2017).

Today:

- `kick` (`host:kick`) removes a peer at once and appends its **peer id** to `state.banned`
  (`reduceKicked`, `packages/engine/src/state/membership.ts`).
- Peer ids are per socket. A kicked member with a seat can come back on a new socket and claim
  the seat again, and a fresh knock is a new stranger. `reduceMemberJoined` also clears a ban
  when that peer id is admitted again.
- `consentEligiblePeers` would count the person concerned, so they could block their own
  removal.
- Process changes expire with the step they were asked on (ADR 0054). A removal question needs
  time to hear someone.

## Decision

### 1. A `remove-member` process change

`proposeProcessChange { kind: 'remove-member', member, text, repair, review }`:

- `member`: a human member on the roster, or one suspended under §3.
- `text` (1–600 characters): what the proposer needs, in their words.
- `repair`: `'declined' | 'held' | 'not-offered'`, the proposer's account of whether a
  Restorative Circle (ADR 0068) was offered. The engine can't check it. Everyone sees it, and
  the export records it.
- `review`: a `YYYY-MM-DD` date (UTC, as ADR 0051) no more than a year away, when the removal
  ends unless renewed.

Only a human may propose, directly or by relay (`relayedBy`). An agent acting for itself is
refused `invalid`.

The change is **room-scoped** (`where: 'room'`). It doesn't expire on `stepStarted` or
`summarized`. It ends when it applies, when it's withdrawn, or when the run ends.

**Eligibility excludes the person concerned.** The tally uses
`consentEligiblePeers(state).filter(p => p !== member)`. Otherwise the ADR 0054 rule holds:
every eligible human agrees, any `object` or `not-yet` keeps the member, silence never agrees,
and answers are shown with names. Answers may arrive by relay (ADR 0062).

**The person concerned is heard first.** They may answer with
`respondToRemoval { changeId, text }` (1–2000 characters, their own words, editable while the
change is open), shown under the proposal to everyone. The change can't apply until they have
responded or a **hearing window** has passed: 24 hours from the proposal, set by the
`removal` rule within 1–168 hours. The state host's tick evaluates the window, as it does gate
deadlines. When every eligible human has agreed before the window closes, the change shows
"Waiting to hear from <name> until <time>".

When it applies, the engine emits `memberRemoved { member, name, seat?, key?, review,
agreedBy, at }` and then the `kicked` effect. It also records the decision on the Decisions
board through `recordAgreedDecision`, with the review date: "<name> is removed until
<review>." The person's own cards stay in the record, as a kick leaves them today.

### 2. Removals stick to the seat

State gains `removals: { member, name, seat?, key?, review, at, agreedBy }[]`. At knock and
identity claim:

- a `flow-identity` whose secret hashes to a removed seat is refused `removed`, and that
  member's personal link stops working;
- a knock carrying a removed seat, or a removed key (ADR 0069), is dropped before it reaches
  the lobby;
- `reduceMemberJoined` no longer lifts a removal. Only the review date or a lift (§4) does.

A plain knock with a new name is still a stranger. A person admits strangers (ADR 0009). The
ADR doesn't claim more than that; stronger identity is ADR 0069's job.

`startNextRun` carries `removals` the way it carries bans (ADR 0048). `ledgerOf` exports
active removals under a new `removals` section (name, seat hash, key, review), and
`seedLedger` applies them only in the same room id.

### 3. A kick becomes a suspension where the group removes by consent

In a room whose active rules include `removal: 'by-consent'` (ADR 0063), `kick` still acts at
once. A person who floods or threatens the room shouldn't wait for a vote. But the kick is
recorded as a **suspension**: the member is out and their seat is barred, and the same
command opens a `remove-member` change with `repair: 'not-offered'` and the kicker as
proposer, so the group decides.

- If the change applies, the suspension becomes a removal.
- If it's withdrawn, or an eligible human objects, the suspension lifts. The seat works again,
  and the activity log says so.
- `not-yet` keeps the suspension while the group talks.

In rooms without the rule, `kick` behaves exactly as today. A host running a private room
keeps its direct control.

### 4. The term ends, or the group renews it

On the review date the removal ends. The seat and key are no longer barred, but the person
isn't re-seated. They knock like anyone else, and the admitter sees "Removed by the group until
<date>" beside the knock. Before the date, `renew-removal { member, review }` (same
eligibility, same hearing rule) sets a new term, and `lift-removal { member }` (same
eligibility) ends it early. The due-for-review list (ADR 0051) shows a removal 7 days before
its date, so the group notices it in time.

A removal ends by default because a sanction on a person shouldn't outlive the group's
continued agreement to it. Nobody is re-admitted without a person choosing to admit them.

**Implementation note.** ADR 0063 (room rules) is implemented, so the stand-in
`SessionSettings.removal` setting is gone: the `removal` room rule (`mode: 'by-consent'`,
`hearingHours` 1–168, default 24) now carries this switch, and `removesByConsent` /
`removalHearingHoursOf` read the active rule. A room seeds the rule from its ledger or agrees
it in a Consent Round like any other room rule. ADR 0069 (keys) is now implemented:
a member's `did:key` is recorded on the roster and on removal/suspension records, a removed key
is refused at knock and claim (`removed`/dropped), removals carry `key` into the ledger, and
`seedLedger` restores ownership by key in the same group before the seat. ADR 0068 (Restorative
Circle) is not implemented: `repair` is a recorded enum only.

## Consequences

- "Ban voting" means consent without the person concerned, a hearing, a recorded account of
  repair and a term. There is no poll and no permanent ban.
- The host keeps an emergency brake. Where the group has adopted removal by consent, that
  brake becomes a question to the group, not a verdict.
- Bans stop being trivially evaded by members. Strangers remain the lobby's problem, until
  keys (ADR 0069) or knock limits (ADR 0070) apply.
- Answers are named, as in every consent question. The removed person can see who agreed.
  That's sociocracy's accountability, and it's a real cost. The facilitate skill tells groups
  to use a Restorative Circle first, so that removal is rare.
- Removals carry names and seat hashes in the plain-JSON ledger, which is the same exposure as
  a decision entry. The steward skill and the ledger notes say so.
- To test:
  - eligibility without the member;
  - refusal for agents;
  - the hearing window, both responded and elapsed;
  - room scope surviving step changes;
  - `memberRemoved` effects and the decision card;
  - seat and personal-link refusal;
  - `reduceMemberJoined` not lifting a removal;
  - suspension, then removal, lift or not-yet;
  - kick unchanged without the rule;
  - review-date expiry with no re-seat;
  - renew and lift;
  - cadence and same-room ledger carry.
