# 67. A feelings-and-needs vocabulary people can tap

Status: proposed (not implemented). From `research/NONVIOLENT_COMMUNICATION.md` §1 and §6.2
and the "Next" items in `research/FUTURE_DIRECTIONS.md` (iconography, nonverbal participants).
Builds on ADR 0056 (counts, not names), ADR 0057 (accessible stage), ADR 0059 (capacity) and
ADR 0060 (need guesses).

## Context

Rosenberg says NVC is "not a set formula" and can be practised without words. A participant
who doesn't speak, or for whom writing a sentence costs too much, can still point at "tired"
and "rest". ADR 0059 added six needs as pictograms on the capacity question: rest, food, time,
quiet, clarity and support. ADR 0060 refers to "the shared needs list" but no such list exists
as data.

The NVC study also warns that an energy signal must never close a gate early or pressure
anyone to report how they are. A feelings list chosen by us also risks becoming the room's
approved emotions.

## Decision

### 1. One shared list, as data

`packages/structures/src/vocabulary.ts` exports `FEELINGS` and `NEEDS`. Each is a short list
of `{ id, label, glyph, hue }` with stable ids, generated into the spec.

- **Needs (12):** the six from ADR 0059 (rest, food, time, quiet, clarity, support), plus
  safety, respect, inclusion, understanding, choice and meaning.
- **Feelings (12):** calm, glad, curious, hopeful, grateful, tired, worried, sad, frustrated,
  confused, overwhelmed and tense.

The lists are a starting set, to be tested with the accessible-stage audience (NVC study §8).
Changing a label doesn't change an id. The ADR 0059 capacity row shows `NEEDS`' first six, and
the ADR 0060 guess picker offers the whole list. Neither keeps its own list. The flag needs in
ADR 0064 are a separate, fixed set, because a flag asks the room for something and a tap says
something about yourself.

Pictograms follow ADR 0057: a glyph, a name and a hue together, never colour alone. Every card
has an accessible name, and hues come from the category tokens, never the brand hue or amber.

### 2. A card may be taps instead of words

A `notes` artifact may declare `taps: true`. On such an artifact, `postNote` accepts
`taps: { feelings?: string[]; needs?: string[] }` (1–3 of each, ids from the lists) with or
without `text`. A card with taps and no text is valid. The card shows the pictograms, followed
by any text. `editNote` can change taps. Everything else about the card is ordinary: author,
ink, visibility, held-until-reveal, carry and export.

Steps that declare `taps: true` in the shipped library:

- the check-in (ADR 0053);
- Team Pulse;
- the Empathy Circle's reflection turn (ADR 0068);
- the Restorative Circle's pre-circle (ADR 0068).

A custom structure may declare it anywhere. The composer shows a "Tap instead" drawer beside
the text box. It's offered and never required, and leaving it closed changes nothing.

### 3. Counts are an energy signal, never a trigger

`energyOf(state)` counts the needs tapped on visible cards in the current step together with
the ADR 0059 capacity needs. It returns counts only and never names anyone. The facilitator
console, the steward's `libcon://progress` and `libcon://step` show it.

When 3 or more people, or a third of the eligible humans if that's fewer, have tapped "rest"
or "time", the console offers the ADR 0059 `go-async` change, or a pause (`extend`). The room
answers either one. No timer, gate, step or decision moves because of a tap.

### 4. Nobody taps for someone else

- An agent never taps a feeling or need for itself. It may relay a person's taps verbatim
  (ADR 0037) and never infers them from text, silence or tone.
- A facilitator can't add taps to another person's card. A guess at someone's need stays
  private until they confirm it (ADR 0060).
- No view ranks or colours a person by what they tapped.

## Consequences

- A person can take part in a check-in, a pulse or an Empathy Circle turn without writing a
  sentence. This serves the nonverbal participants in "Next" and puts NVC's "without words"
  into practice.
- The room gets a cheap energy signal that only ever suggests something. Silence still isn't
  consent, and a tired room still decides by agreement.
- A short list leaves feelings out. Free text stays beside the taps, and the list is versioned
  data that can change after testing.
- To test:
  - list ids stable across label changes;
  - taps validation (ids, counts) and a taps-only card;
  - edits, carry and export showing labels;
  - `energyOf` counts with no names;
  - the console offer threshold and that nothing applies without the room;
  - relayed taps;
  - agents refused for themselves;
  - the pictograms' accessible names and non-colour cues.
