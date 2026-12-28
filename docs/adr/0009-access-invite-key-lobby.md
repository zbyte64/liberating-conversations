# 9. Access: invite link with a URL-fragment secret, E2E encryption, lobby

Proposed amendment in ADR 0070: a knock-only link (`#n=`) can knock but can't read. Room-key
links are unchanged.

## Context

Rooms must be safe to share in a chat, and the relay must not be able to read anything.

## Decision

- The room creator generates a 256-bit key; the link is `/r/<roomId>#k=<key>` and the
  fragment never reaches a server.
- Keys are derived with HKDF; everything over the relay — signaling payloads and fallback
  data — is AES-GCM encrypted. Data channels carry the same app-layer envelope.
- A **lobby** applies to everyone, agents included: the key lets you knock, the host (or a
  delegate) admits you.

## Consequences

- The Worker sees only room IDs, opaque peer IDs and ciphertext.
- Invite links must be treated as secrets; the host can rotate the key and re-invite.
- Admission is a capability (`host:admit`), so it can be delegated.
