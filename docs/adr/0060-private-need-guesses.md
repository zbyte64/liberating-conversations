# 60. Private need guesses, confirmed by the speaker

Status: proposed (not implemented). Follows PRODUCT.md principle 8.

## Context

NVC treats judgements as needs that came out badly. Rosenberg calls them "tragic expressions
of unmet needs". In his account, the mediator's role is to help each party "express their
needs" and make sure "the other side hears their need".

Two rules limit this:

- The facilitator holds the process and never the content (D4).
- An agent must not "guess at intent in a way that changes the room" (`libcon-facilitate`
  §1).

The critiques add limits of their own:

- A translation can become intrusion: Gordon's "you" roadblocks, and Oboth's warning that
  empathy can "hide their own true feelings" (Mampel Juncadella 2013).
- Going deep needs the person's consent.
- Required NVC form becomes tone policing (NVC study §3).

The owner decided that agents may offer guesses, privately.

## Decision

### 1. A guess goes only to the speaker

New command `offerNeedGuess { to, about?, needs, text? }`. It needs the `facilitate`
capability and is open to human and agent facilitators.

| Field | Meaning |
|---|---|
| `to` | The speaker. Only a human member. |
| `about` | Optional reference to the card the guess responds to: `{ artifactId, noteId }`. The referenced card must be visible to the sender. Guesses are refused on `agents-excluded` steps for agents and on solo or pair content the sender can't read. |
| `needs` | One to three entries from the shared needs list (ADR 0059 plus the NVC study's short list). |
| `text` | Optional and short (≤ 200 characters). Phrased as a question, "Is it that you need …?", never as a statement about the person. |

The guess is stored like author-only content:

- `redactStateForViewer` and `redactEventForViewer` drop it for everyone except `to`. Other
  agents and the room don't see it.
- The sender keeps only a receipt: an id and a status, with no answer text.
- The state host holds it, as it holds all state (ADR 0004).

### 2. The speaker decides what happens

The recipient sees the guess as a private card on their own step. The card has three actions.

- **That's it.** Posts a card to the step's need or criteria artifact if the step has one,
  otherwise to their own notes. The text is prefilled from the guess and editable before
  posting. The card is the speaker's own: `owner = to`, and they can edit or delete it like any
  of their cards. The room sees no marker saying a guess started it. The trail keeps the
  speaker's authorship, not the guesser's.
- **Not quite.** Opens the same editor empty, so the speaker can write the need in their own
  words.
- **No thanks.** Discards the guess. The guesser's receipt says `declined`, without detail.

The guess expires when the step ends. Nothing about it reaches the room unless the speaker
posts.

### 3. Limits

- At most one open guess per speaker at a time. Speakers decline guesses often, and repeated
  guesses wear people down; the NVC study's nudge evidence shows prompts lose force when
  repeated.
- Each person can turn guesses off for the session ("No need guesses for me"). The toggle is
  private, and the sender gets `refused: guesses-off`. This is consent to being empathised
  with.
- A guess never rewrites, holds or flags the original card. Needs-form is never required, and
  no message is scored for its tone.

### 4. MCP

- New tool `offer_need_guess` under `facilitate`.
- New resource `libcon://guesses`, showing the sender's own receipts only.
- A speaker who isn't in our interface gets the guess through their own channel, and their
  reply comes back through relay (ADR 0037). Only an agent holding `relay` that delivers to
  that speaker may read the guess (`libcon://guesses?for=<peer>`). It relays the speaker's
  answer verbatim: `answer_need_guess { guessId, answer, text?, onBehalfOf }`, where `answer`
  is `confirm`, `own-words` (with the speaker's text) or `decline`. The command is relayable
  and records `relayedBy`.
- An agent never confirms a guess it hasn't received from the speaker, and never treats
  silence as a reply. An unanswered guess expires with the step.

## Consequences

- An agent can do NVC's translation step without speaking for anyone. The need enters the
  group only in the speaker's words or with their tap.
- A facilitator could misuse private guesses to steer someone. The one-guess limit, the opt-out
  and the needs-list constraint keep the channel narrow. The activity log records that a guess
  was offered (sender and recipient, no content), so steering can be seen.
- To test:
  - redaction for every viewer except `to`;
  - refusal on agents-excluded or invisible content;
  - confirm posting a card owned by the speaker with no marker;
  - decline leaving no room trace;
  - the one-open limit;
  - opt-out refusal;
  - expiry at step end;
  - the receipt carrying no text;
  - the activity line having no content.
