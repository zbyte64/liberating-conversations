# 66. A private nudge before posting, on the author's own device

Status: proposed (not implemented). From `research/NONVIOLENT_COMMUNICATION.md` §4.2 and §6.3
and `research/CHEAP_MODERATION.md` §4.1 (tier T1, lexicon only). The optional on-device
classifier and model-written rewording are out of scope.

## Context

A prompt shown before sending changes behaviour, modestly:

- Twitter's "reconsider" prompt (an RCT with 219k users) led to 6.4% fewer offensive replies.
  9% of prompted tweets were cancelled and 22% revised.
- Nextdoor's Kindness Reminder, a logistic regression and not an LLM, cut incivility reports
  by 20%.
- Rephrasing suggestions that writers could accept or ignore improved how heard partners felt
  (Argyle et al., PNAS 2023).

Two limits come with this. People sent unchanged more often as the prompts repeated, a
novelty effect. And short nudges fade: about 75% of the effect was gone within a week
(Holliday et al. 2025).

NVC names the patterns that tend to land as judgments: pseudo-feelings ("I feel ignored"),
global labels ("you always") and demands ("you must"). NVC's main criticism is that people use
it to police other people's tone. A nudge is only defensible if it's private, can be dismissed
and is the writer's choice.

## Decision

### 1. A lexicon check in the composer, never in the room

`apps/web/src/lib/nudge/` checks a draft against three pattern lists before it's sent:

| Pattern | Detection | Line shown |
|---|---|---|
| Pseudo-feeling | A word list: "I feel" or "I'm feeling", followed by an interpretation of others' actions (ignored, attacked, manipulated, betrayed, …) | "*Ignored* says what someone did. Want to add what you feel, like hurt or lonely?" |
| Global label | Phrases: "you always", "you never", "you are so", "you people" | "This might land as a judgment. Want to say what happened instead?" |
| Demand | Phrases: "you must", "you have to", "or else" | "Could this be a request, something they can say no to?" |

The lists and lines are our own wording, informed by Rosenberg's distinctions and not copied
from his appendix. They are per language: English ships first, and other languages show no
nudge until someone writes their lists.

Rules, each of which a test pins:

- **It never blocks.** The line sits above the send button with "Send as is" and "Edit". Send
  stays enabled.
- **Nothing leaves the device.** There is no command, no event, no count, no telemetry and no
  local-history entry. The state host never learns a nudge was shown.
- **Each pattern is shown at most once per person per session.** After that it stays silent,
  because repeated prompts lose force.
- **It applies only to the person's own words**: notes, replies, board notes, consent reasons
  and removal responses. It doesn't run on text an agent relays for someone (ADR 0037). That
  is the person's words, verbatim, and they weren't typed here.
- **It never runs on agents.**

### 2. Who turns it on

Each person decides in their own settings, which are stored locally. It is **off** by default.
The room can't force it on, and it can say two things through `SessionSettings.nudges`
(`host:settings`):

- `'offer'`: each person sees, once, "Want a private check before you post? Only you see it."
  with Yes and No.
- `'off'`: the nudge doesn't run in this room, even for people who turned it on.

Absent means each person's own setting, with no offer. A working group can make `'offer'` one
of its founding decisions (ADR 0071).

## Consequences

- The first NVC feature needs no model and has no privacy cost. It's the private version of
  Twitter's, Instagram's and Nextdoor's interventions.
- The nudge offers a way of speaking and never requires it. No message is held, scored or
  sanctioned for its form. Withholding by rule (ADR 0063) stays a separate, consented
  mechanism that reads the group's own lists, not this one.
- The expected effect is small and fades. The ADR doesn't sell it as a cure, and the help text
  doesn't either.
- Because nothing is measured, we can't learn its effect from the room. Measuring would need a
  usability study with consent, not telemetry.
- To test:
  - each pattern;
  - once-per-pattern-per-session;
  - send never disabled;
  - no command, event or storage write;
  - off by default, `'offer'` and `'off'`;
  - relayed text skipped;
  - an unsupported language showing nothing.
