# 30. Participants do not facilitate by default

## Context

Facilitation — starting the session, advancing steps, finishing a structure and driving the
timer — was part of the scope set every person received at admission. In a meeting that made
the facilitator console appear for everybody: any participant could move the room on, and the
controls looked identical to the host's. The host had to notice and revoke the capability,
which is the wrong default for a room where driving is an explicit act.

Admission defaults are also the wrong place to couple the two roles ADR 0005 keeps apart
(facilitator vs. state host): a person joins to take part, and takes over the flow only when
the host hands it over.

## Decision

`DEFAULT_MEMBER_CAPABILITIES` is `observe, contribute, organize, design`. A person who knocks
and is admitted with no explicit scope list gets exactly those; `facilitate` is granted from
the roster like any other delegation, and remains part of `HOST_CAPABILITIES` so the room's
host can always drive its own session. An explicit admission list, a knock that asks for
scopes, and the agent defaults (`observe, contribute`) are unchanged.

A promoted deputy still takes the host scopes with the role: `FlowHost.adopt` upgrades the
new state host with `HOST_CAPABILITIES` plus the member defaults, so losing the host browser
does not leave the surviving room unable to advance (ADR 0026).

## Consequences

- A newly admitted participant sees the countdown and the artifacts but not the facilitator
  controls; the host grants `facilitate` from the roster to share the driving.
- Rooms whose host disappears still resume: the promoted deputy holds the host scopes,
  `facilitate` included, exactly as the original state host did.
- Revoking `facilitate` is now meaningful for everybody but the host: there is no default
  left to regrant, so a participant returning to the audience stays there until the host
  grants it again.
- The public interface describes the person default without `facilitate`
  ([`spec/agent-interface/README.md`](../../spec/agent-interface/README.md)).
