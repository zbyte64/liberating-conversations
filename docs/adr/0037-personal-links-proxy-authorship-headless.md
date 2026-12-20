# 37. Personal invite links, proxy authorship, and an experimental headless bridge

## Context

An async room needs **members**: a person recognizable on Tuesday as the one who wrote on
Monday. Today a person exists only once their browser has knocked and been admitted, and the
seat secret that lets them come back is minted by that browser.

Some groups will not open the libcon UI at all for part of a string. They already work in a tool
(a Claude Artifact, Slack, email), and an agent can carry the ask there and the answers back. The
engine stays the record of what was said, so an answer must arrive in it attributed to the
person who gave it, not to the agent that carried it.

Finally, a room run entirely through such a surface has no browser to hold its state: the bridge
must be able to hold the room by itself, without a relay.

## Decision

1. **Personal invite links.** A host invites a member by name. The member's secret is minted
   by whoever invites (a browser or the bridge) and travels only inside the personal link
   (`#k=<room key>&m=<member secret>`); the room records its hash as the member's seat. The
   member is on the roster from that moment, counts for groups, quorums and gates, and claims
   the seat the first time the link is opened, through the same path a returning member uses.
2. **Proxy authorship needs the `relay` capability.** No default grants it; a host does. A
   relayed write is validated as if its author had sent it, is owned by the author, and
   records `relayedBy`. An agent may relay only on steps an agent may read
   (content-bearing relay never crosses `agents-excluded`).
3. **The agent holds the pen, never the content.** A relayed value is the person's words,
   verbatim: no paraphrase, no summarising on the way in. The engine cannot check this; the
   tool descriptions, the steward skill and the room's activity log ("relayed by") state it.
   An agent still never casts its own ballot; a relayed ballot is the person's.
4. **`--headless` is experimental.** The bridge holds the room in its own process, with no
   relay and no libcon UI; people take part through the surfaces its steward publishes. A
   step's facts reach a surface as a **step contract** (`libcon://contract`): the ask, the
   re-entry lines, the inputs, visibility, sealing and the gate, with no presentation.

## Consequences

- **Trust moves to the operator and the surface.** In a headless room, content lives on the
  surface (for a Claude Artifact: its storage, readable by the artifact's owner and editors).
  A page that hides others' sealed answers does so by rule, not encryption. The steward must
  tell people where their answers are stored and who can read them.
- Whoever mints a member secret can act as that member. A host minting links in a browser is
  no change of trust; a steward minting them in the bridge holds every member's pen, which is
  why relay is a separate, explicit grant.
- The headless room is in memory only: it ends with the bridge process. Persistence is a
  separate decision (the durable-peer experiment).
- Personal links also serve the libcon UI: a member who opens theirs joins without the lobby.
