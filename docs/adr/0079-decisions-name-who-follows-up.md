# 79. A decision names who follows it up, or says "none yet"

Status: accepted. From assembly run `2026-12-30T17-41-42-319Z`, where six agent seats agreed
(by consent, "agreed by agents", binding nobody) that every recorded decision should name a
follow-up owner and a review date, with "none yet" allowed and never a silent blank. The Impact
& Effort map ranked it a quick win (n261). The organizer check in
`research/outreach/organizer-check/` tests it with people; this record ships the low-regret
part. Builds on ADR 0049 (consent round v2: driver, review, versions), ADR 0051 (ledger
governance, the Decisions board) and ADR 0074 (the `optional | required` pattern of sources).

## Context

A proposal card carries a driver line and a review date (ADR 0049). Who carries the decision
afterwards lives only in the proposal's prose, if anywhere. In both assembly runs most
proposals had to be amended to add an owner, costing two consent loops, and the Decisions board
could not show who was carrying what. Run 1's seats named an agent as the carrier of outreach
it could not do after the session; nothing in the record said "nobody has this yet".

"Who follows it up" is often a person outside the room (an organizer, a committee), so it can't
be a roster id. And the honest answer is often "none yet", which has to stay visible rather
than look like a blank.

## Decision

### 1. A follow-up line on proposal cards

A `notes` artifact gains `followUp: 'optional' | 'required'`. Its cards take `followUp`: one
line of plain text, 1–120 characters, naming who carries the decision forward. The words
`none yet` (any case) are stored as `none yet`, the explicit open answer.

- `postNote` and `editNote` take `followUp` (`editNote` takes `null` to clear). A follow-up on
  an artifact that doesn't declare it is refused. On a `required` artifact a card without one is
  refused, and so is clearing it: "write who follows it up, or none yet".
- Changing the follow-up of a versioned proposal makes a new version, like its text: people
  agreed to who carries it.
- It travels with the card through carries and is blanked with the text wherever a held,
  author-only or withheld card is blanked.

### 2. Recorded decisions keep it, and anyone may take a "none yet"

An agreed proposal's follow-up is copied onto its decision (the Decisions board entry or the
step's `decisions` card), and into the ledger and every export.

`setBoardFollowUp { boardId, noteId, followUp }` (`contribute`) sets or changes the follow-up of
a recorded decision or kept board entry after the session decided, with the same rules as
`setBoardReview`: in a
people room an agent never sets it, and in an agent assembly an agent may set it only on an
entry it owns. The setter is kept as `followUpBy`. This is how someone takes on a "none yet"
entry: the record changes who carries it, not what was decided.

### 3. The shipped Consent Round offers it

Consent Round's proposals artifact declares `followUp: 'optional'`. The composer offers the
field with a one-tap "None yet". A string that wants "never a silent blank" declares a variant
with `followUp: 'required'`.

## Consequences

- The Decisions board, verdict cards and exports show "Follow-up: Dee" or "Follow-up: none
  yet", so an untaken decision is visible as untaken.
- The engine never checks that the named carrier exists or agreed; the name is what the room
  wrote. Asking the person is the room's job, and it's done in the consent round.
- Not done here: making the review date required, and the other proposal-card fields the run
  proposed (who was consulted, who wasn't asked, the date the text locks). They wait for the
  organizer check.
