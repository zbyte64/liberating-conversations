# 70. Knock-only invites: a link that can knock but can't read

Status: accepted (implemented 2026-12-29). From `research/HORIZON.md` §5.2. Amends ADR 0009
and is a prerequisite for ADR 0072 (the public catalogue).

Implementation note: the welcome plaintext is `{ roomKey, epoch, knockEpoch, knockedEpoch }` —
`epoch` is the room envelope epoch, `knockEpoch` the room's current knock epoch so an admitted
peer follows later rotations, and `knockedEpoch` the epoch under which the admitted knock was
sealed. The knocker authenticates the welcome against the knock key it holds
(`knockKeyOf(roomKey, knockedEpoch)` must match and `knockedEpoch <= knockEpoch`), so another
holder of the same knock link cannot forge one; a rejected welcome does not consume the
ephemeral key. The ephemeral public key is a P-256 raw point in base64url (65 bytes, 87
characters). Rotation drops pending old-epoch knock-only knocks at the Hub/RelayDoor and in the
engine lobby, and `lobby-full` is advisory on the page (it shows the notice and keeps knocking
with exponential backoff) because any holder of the same knock key can seal that refusal. The
bridge host admits a knock-only guest only after an explicit `host:admit` (never auto-approves)
and answers a delayed flow-knock from an already-admitted member with a snapshot. The relay
rejects an envelope whose `from` is not the sending socket's peer ID. This repository has no
room-key rotation command yet, so "rotating the room key changes the knock key" holds by
construction (`knockKeyOf(roomKey, epoch)` hashes the room key): any future room-key change
yields a new knock key. The welcome is sent by whichever browser runs the room's door (the Hub,
or a promoted state host's RelayDoor); knock-key frame handling and the welcome live in
transport, while the knock epoch, lobby provenance (`via`) and
`onKnockLinkChanged`/`knockLinkRotated` hook live in the engine and `FlowSession`. Model-based
moderation remains out of scope, as in the other ADRs in this series.

## Context

ADR 0009 makes the room key the ability to knock: the link `/r/<roomId>#k=<key>` lets anyone
who holds it knock, and the same key decrypts every frame in the room. That's right for a link
shared in a private chat. It's wrong for a link published to strangers. Anyone who found a
listed group's link could read the whole room without ever being admitted, because the event
stream isn't redacted per peer and the key is the trust boundary (ADR 0028).

Matrix keeps three things separate: whether a room is listed, its join rule (public, knock,
invite), and history visibility. libcon needs the first two separated from the key.

## Decision

### 1. A knock key derived from the room key

- `knockKeyOf(roomKey, knockEpoch)` = HKDF-SHA-256(roomKey, info
  `"libcon knock v1:" + knockEpoch`), 32 bytes. HKDF is one-way, so the knock key reveals
  nothing about the room key. `knockEpoch` is a counter in room state, starting at 0.
- A knock-only link is `/r/<roomId>#n=<knock key>`. Opening it sends nothing to a server, as
  with every fragment, and `stripInviteSecretsFromHash` removes `n` with `k`, `m` and `g`. A
  listed group deliberately hands the knock key to the catalogue (ADR 0072). That's safe
  because the key can only knock.
- A peer holding only the knock key may send exactly one frame type, `flow-knock`, sealed
  under the knock key. It carries its name, the scope it asks for, and an **ephemeral ECDH
  P-256 public key**. The knock key decrypts no other frame. The state host ignores any other
  frame sealed under it, and members' clients never broadcast room content under it.

### 2. Admission delivers the room key to that knocker only

When someone holding `host:admit` admits a knock-only knocker:

1. The state host sends `flow-welcome`, sealed under the knock key.
2. Inside it is the room key and the current epoch, encrypted to the knocker's ephemeral
   public key (ECDH, then HKDF, then AES-GCM).
3. Anyone else holding the knock key can read that the welcome happened, not what it carries.

The admitted peer then joins as any member does. A denied knock gets nothing, and its peer id
is dropped as today (`dropKnock`).

Web Crypto's ECDH P-256 is used everywhere, so there is no new dependency.

### 3. Bounded knocking

A published link invites floods. The state host keeps at most **20 pending knock-only
knocks**. Beyond that it drops new ones with a `lobby-full` reply, sealed under the knock key,
which the knocker's page shows as "This group's door is busy. Try again later". Knocks that
arrive with the room key, or with a seat, are not counted against the cap. The relay's own rate
limit still applies per socket.

### 4. Rotation retires a published link

Rotating the room key (ADR 0009) changes the knock key, so every published knock-only link
stops working. To retire a leaked knock link without rekeying the room, `rotateKnockLink {}`
(`host:admit`) increments `knockEpoch`. In both cases a listed group republishes its catalogue
entry with the new knock key (ADR 0072). A member's personal link and plain `#k=` links keep
working: they carry the room key itself.

### 5. Who can make one

"Copy knock-only link" needs `host:admit`, the same capability that admits. The invite panel
offers it beside the full link, and says so: "Anyone with this link can ask to join. They read
nothing until someone admits them."

## Consequences

- A group can publish a way in without publishing its contents. This makes the catalogue
  (ADR 0072) possible without changing the room's trust boundary.
- The knock-only knocker's name and requested scope can be read by anyone with the same link,
  including the catalogue operator. That's a name typed into a public door, and the knock form
  says so.
- Admission now carries key material, so `flow-welcome` needs its own test vectors and a
  replay check: a welcome is bound to the knocker's ephemeral key, and that key is used once.
- The 20-knock cap can lock out a real person during a flood. Turnstile on the catalogue
  (ADR 0072) and the relay's limits are the first line, and the cap is the last.
- To test:
  - derivation and one-wayness vectors;
  - knock frames accepted under the knock key and every other frame ignored;
  - welcome encryption to the ephemeral key, and unreadable to another knock-key holder;
  - the pending cap and `lobby-full`;
  - rotation retiring the link;
  - `n` stripped from the address bar;
  - the capability needed to copy it.
