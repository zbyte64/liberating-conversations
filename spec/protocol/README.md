# Protocol (draft — Phase 1)

The wire protocol between peers: the message envelope, message types, encryption and
sequencing. This directory is filled in when `packages/protocol` v0 lands.

Planned contents:

- `envelope.md` — `{ v, roomId, from, seq, type, payload }`, semantics of `seq`, and how
  version negotiation works (minor mismatches accepted, major refused).
- `messages.md` — join/leave, lobby knock/admit/deny, signaling (SDP/ICE) relay, presence,
  commands and events, snapshot requests.
- `crypto.md` — HKDF key derivation from the URL-fragment room key, AES-GCM envelope
  encryption, nonce rules, and what the relay can observe (room ID, opaque peer IDs,
  ciphertext sizes).

Source of truth: `packages/protocol`. Anything here is generated or derived from it.
