# 7. Identity: free-text display names only

Proposed amendment in ADR 0069: a working group may choose per-group keys derived from a
passkey. Names stay free text per session, and rooms without that charter decision are
unchanged.

## Context

Accounts, profiles and persistent identities would create a store of personal data and
work against the "nothing persists server-side" promise. Participants still need to be
called something.

## Decision

The only identity is a **free-text display name chosen per session**, held in that
participant's browser. No accounts, no avatars, no colors in v1.

## Consequences

- Nothing identity-related can leak from the backend, because the backend never receives
  it beyond the encrypted envelope.
- Two people can pick the same name; the UI distinguishes peers by their session-scoped
  peer ID.
- Avatars and colors are backlog items and, when added, stay local.
