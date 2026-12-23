# 47. Guest respondents

## Context

Some asks reach one person outside the room: a stakeholder scoring options, a partner choosing
between proposals, or someone reacting to notes the room wrote. Bringing them in as a member
would put them on the roster, in groups, in quorums and in the room's event stream — more of
the room than the ask needs. An agent with a mail or Slack channel already carries such asks;
the room should store only the answer, marked as coming from outside.

The room key is the transport's trust boundary (ADR 0009, ADR 0028), and a guest link must
carry it so the guest's browser can reach the room. Anyone holding a guest link therefore holds
the room key: they could also open the ordinary room link and knock as a stranger, facing the
lobby like anyone. The guest link is narrower by contract, not by a separate key.

## Decision

### 1. One-artifact guest invite

A host invites a guest with `inviteGuest { name, seat, stepId, artifactId, readBack? }`
(`host:admit`). The target artifact must be a participant-scoped `score`, `choice` or `notes`
artifact of the carried string; anything else is refused (`invalid` or `unknown-artifact`). The
optional `readBack` names another artifact of the string. The event `guestInvited` puts the
person on the roster with `kind: 'guest'` and a `guest: { stepId, artifactId, readBack?,
consentedAt? }` record, holding **no capabilities**; the guest peer id is the same
`invitedPeerId(seat)` an invited member uses. The link is `#k=<room key>&g=<guest secret>`.

A guest's only permitted writes are `postNote`, `editNote`, `deleteNote` (on a `notes` target),
`choose` and `score` for their one invited artifact and step. Every other command is refused
`guest-scope`; any write before consent is refused `guest-consent`. Writes reuse the ordinary
step/gate/closed and anonymous-survey refusals, so a guest may change or remove their own
answer only while the step/artifact is open. `giveConsent {}` records consent as
`guestConsented { peer, at, relayedBy? }`; an agent holding `relay` may send it with `relayFor`
(the agent's tool uses `onBehalfOf`) and the event keeps the relayer. Calling `giveConsent`
again is a no-op.

Every value written by a guest carries `external: true` on the stored `Artifact` (and is kept
through edits, exports and views). Guest names render as `<name> (guest)` in readable lines,
room views, agent views and the Markdown export; JSON exports carry the `external` flag and
the roster entry with `kind: 'guest'`. Guests are never in groups, cohort nodes, rotations,
spots/roles, open seats, quorums, eligible-peer lists, all-done counts or `libcon://progress`
`members`; progress lists them separately as `guests: [{ peer, name, answered, consented }]`
(counts only). `recordReach` refuses a guest (`invalid`).

### 2. The guest projection

`guestViewOf(state, peer)` is the whole of what a guest may see: the room's title
(`state.string.title`), the ask (structure name, step title and prompt, artifact label, kind,
scale/criteria/questions/options, public cards for a choice or card score, slots/multiple and
anonymous flag), the guest's own live values, whether they consented and whether the artifact
is open, and — only when `readBack` is set — the public lines of that read-back artifact:
every member-visible value (released, not held, not author-only, not left behind), rendered as
text without author names. Anonymous surveys keep their rules: a guest's answer joins the
aggregate, and the guest sees no totals of their own target. The projection carries no roster,
no other artifacts, no gate tallies, no activity and no room groups.

### 3. Transport isolation

The state host sends a guest only `flow-guest { view }` (on join and whenever the projection
changes). Once a room has a guest, `flow-event` batches are sent peer by peer to non-guest
members instead of through the room-wide transport broadcast; guests never receive event
batches or `flow-snapshot` state (a snapshot request from a guest is answered with their
projection only). A guest socket sends commands only. At the transport, a participant whose
knock reports `kind: 'guest'` is admitted for targeted replies and excluded from chat fanned
out by the hub/door, from roster broadcasts and from broadcast app messages. What a guest
still sees at the transport is its own relay presence and the frames addressed to it; the room
title and the projection above are all the room content it gets.

### 4. Web and MCP

The web page reads `g=` from the fragment, strips it from the address bar, and shows a minimal
guest page (no lobby, no room UI): who asks, the ask, optional read-back, the consent sentence
(plainly: the answer goes to the room's members, marked as from a guest, under the invited
name, and can be changed or removed until the step closes; on an anonymous survey, that the
answer joins the totals without a name), an "I agree" control, then the
answer form (reusing `ScorePanel` where practical), then a thanks/change/remove status. The
facilitator's Controls sheet gains **Invite a guest** on a running step with an eligible
artifact: name, artifact, optional read-back, and a copyable guest link. Guest values in the
room carry the word "guest" next to the name.

The MCP bridge gains `invite_guest { name, artifactId, readBack? }` returning `{ peer, name,
code, link }` (`link` null headless) and `give_consent { onBehalfOf }`. The steward skill says
to deliver the ask through the person's channel pointer-only, record consent only from the
guest's own recorded answer (never assume it from silence), relay verbatim, and present
outsiders' answers as evidence for the group's decision, never as authority.

## Consequences

- Guest answers are ordinary artifact values with `external: true`, so carry, exports, privacy
  redaction and gates read them through the existing predicates; guests are excluded from
  quorum counts and all-done, so a guest can never open or hold up a gate.
- Because the guest link contains the room key, it is not a capability boundary against a
  guest who deliberately uses the ordinary link; that person faces the lobby like anyone else,
  and the host can refuse them. The guest page itself only ever asks for and accepts the
  projection.
- Guest link secrets are minted by whoever invites (browser or bridge) exactly as personal
  secrets are; whoever mints a guest secret can act as that guest until the step closes.
- The protocol gains the additive `flow-guest` body and the `guest` peer/knock kind; schemas
  are regenerated. Tests cover invite validation, guest exclusion from quorum/groups/eligible/
  progress members, `guest-scope` and `guest-consent` refusals, relayed consent recording
  `relayedBy`, `external: true` values, an anonymous survey with a guest, the guest projection
  (including read-back text with no author names), room delivery of only the projection to a
  guest while members still receive broadcasts, the web link helpers and guest-view rendering
  helpers.
