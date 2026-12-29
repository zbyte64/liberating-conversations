# 69. Per-group keys from a passkey: one person, unlinkable across groups

Status: accepted (implemented 2026-12-29). From `research/HORIZON.md` §4. Amends ADR 0007 for
working groups that choose it, and builds on ADR 0033/0037 (seats and personal links), ADR
0065 (removals) and ADR 0071 (the charter's `identity` decision).

**Implementation note (2026-12-29).** Implemented end to end. The shared crypto is
`packages/protocol/src/identity.ts`: Ed25519 through Web Crypto only, a seed from HKDF-SHA-256
over the PRF output (info `"libcon ed25519 seed v1"`), PRF input `"libcon/identity/v1/" + groupId`,
`did:key` with multicodec `0xed01` in base58btc, challenge signatures over UTF-8
`nonce ‖ roomId ‖ peerId`, and the passphrase-wrapped fallback seed (PBKDF2-SHA-256 + AES-GCM).
The fixed vector is published at `spec/protocol/identity-vectors.json` and tested in
`packages/protocol/test/identity.test.ts` and the web's `group-identity.test.ts` (including no
`fetch` during passkey use). The state host verifies signatures in `FlowHost` (the WebCrypto
verify is asynchronous) before the pure synchronous engine records the result: a host-local,
single-use nonce per peer (replay refused) is answered through `flow-challenge-request` →
`flow-challenge { nonce }` → `flow-knock` / `flow-identity` with `{ key, sig }`. A bad signature,
missing key or spent nonce is refused `key-required`. `bindKey { key, sig }` binds while holding a
seat; moving off an existing key requires `oldKey` and `oldSig` over the same challenge and moves
the seat at once. Key members are recognised by `did:key` and rekeyed through `identityChanged`
carrying `key` (and `seat`). A personal link into a key group carries its one-time seat secret:
the first signed open binds the opener's key and clears `invited`; later uses of that secret are
refused `key-required`. Knocks into an `identity: 'keys'` charter (room-key and knock-only alike)
require the lobby challenge signature; removed keys are dropped at both knock and claim. State
records `SessionMember.key`, `PendingKnock.key`, `RemovalRecord.key`, `SuspensionRecord.key`,
ledger `by.key`, and the `keyBound` event; `seedLedger` restores ownership by key in the same
group, then seat (peer id or seat hash), then `earlier`. The process kind `rebind-seat { member,
key }` is room-scoped, excludes the person concerned from the tally like a removal, and emits
`keyBound` (moving the member's record and any removal/suspension key); `bindKey` with both
signatures moves a seat without consent. The web adds a passkey PRF path behind a small adapter
(discoverable credential, random on-device challenge, `navigator.credentials.create/get`, never
sending an assertion), an IndexedDB device-key fallback per group with PBKDF2/AES-GCM Export and
Import, an identity panel stating which kind is in use, a short fingerprint in the roster only
when two members share a name, and the `key-required` refusal copy. The MCP bridge keeps its
per-group device key seed in the 0600 state file as `identitySeed` (ephemeral when there is no
state file) and signs challenges with it; agent snapshots and views redact `key`. Verification
of signatures lives in the state host's transport-facing slice rather than the pure engine
validator because Web Crypto Ed25519 is asynchronous; the engine enforces membership, seat,
key shape, removal and consent rules. Linking two groups (section 5) remains a later person-led
act, as decided here.

**Review follow-up (2026-12-29).** A review pass tightened the implementation:
`did:key:z…` is now stored and emitted with its full prefix everywhere (the vector says so);
PBKDF2-SHA-256 default iterations are 600,000 while imports still accept older counts (down to
10,000). Challenges carry a `purpose` (`knock`/`identity`/`bind`); the host keeps a short
per-peer nonce backlog so concurrent requests do not overwrite each other, the client queues
one pending action per request and ignores `flow-challenge` from any socket other than the
host. In key groups a seat hash carried by a knock never admits or binds a key: only the proved
one-time seat secret in `flow-identity` binds it, and `bindKey` refuses a key already held by
another roster member. Agent snapshots keep `lobby` empty and agent recipients get per-event
copies with every key stripped (`redactEventForAgent`). The web does not silently create a
device key on a cancelled passkey prompt (only `NotFoundError` permits `create`); the user
chooses an identity in the panel, the choice is persisted per group, and the host binds its own
key on choice and reload. The bridge reconnects through the seat claim (carrying the secret) in
non-key rooms and through the key challenge in key rooms; on the host it admits a key-group
knocker only after the asynchronous signature check resolves. A knock-only visitor receives the
`flow-challenge` and `flow-refusal` as top-level knock-key bodies with a valid sender envelope;
its transport signs the challenge and re-sends `flow-knock` with `key` and `sig`.

## Context

FUTURE_DIRECTIONS says identities should exist beyond a single LS string or working group.
Today:

- A person is a free-text name chosen per session (ADR 0007).
- A member's seat is the SHA-256 hash of a 256-bit secret held in the browser, or carried in a
  personal link (`#k=<key>&m=<secret>`, `packages/engine/src/seat.ts`).
- A ban is keyed on a per-socket peer id (ADR 0065 moves it to the seat).

A seat survives one browser, not a lost device, and it can't be recognised in a second group.

Constraints:

- The server stores nothing.
- Nothing identity-related may leak (ADR 0007).
- ROADMAP §6 rules out accounts, logins and profiles.

Options from the research:

- **WebAuthn's PRF extension** returns a 32-byte secret from a passkey and a salt, so the key
  lives in the person's platform keychain and syncs across their devices.
- **did:key** writes a public key with no registry.
- **Nostr NIP-07** suits only people who already use Nostr.
- **did:plc** needs a central directory.

PRF support is good on recent desktop Chromium, Safari with iCloud Keychain and desktop
Firefox, and on Android Chrome with Google Password Manager. It's missing on Firefox for
Android. These figures come from secondary sources and must be checked before building.

## Decision

### 1. A key per group, derived on the device

When a working group's charter says `identity: 'keys'` (ADR 0071), each member holds an
Ed25519 key **for that group only**:

- **With a passkey:** a discoverable credential for the deployment's origin. The device
  evaluates PRF with the input `"libcon/identity/v1/" + groupId` and runs the output through
  HKDF-SHA-256 (info `"libcon ed25519 seed v1"`) to get the key's 32-byte seed. `groupId` is
  the room id, which stays the same across runs, cadence and key rotation (ADR 0048).
- **Without PRF:** a key generated on the device and kept in IndexedDB for that group, with
  "Export identity", a file wrapped under a passphrase (PBKDF2-SHA-256 and AES-GCM), and
  "Import identity". It works the same within a group but stays on one device unless exported.

The WebAuthn challenge is random and generated on the device. **No assertion is ever sent to
a server**, and no server verifies one. The passkey is used only to rederive the same secret.
There is no account, no login and no profile. ROADMAP §6 stays true.

The public key is written as a `did:key`. A person's keys in two groups can't be linked,
because they come from different PRF inputs.

### 2. The seat is a signature, and the roster records the key

- `SessionMember` gains `key?: string` (did:key).
- A key member claims their seat by answering a host challenge:
  `flow-challenge { nonce }` → `flow-identity { key, sig }`, where `sig` signs
  `nonce ‖ roomId ‖ peerId`. The state host verifies it and rekeys as today
  (`identityChanged`).
- A member who already holds a seat secret binds a key once with `bindKey { key, sig }` while
  holding the seat. After that the room refuses the secret path for that seat.
- A personal link into a key group carries a one-time seat secret. The first open binds the
  opener's key to the seat, and the secret is spent.
- A knock into a key group must carry a key and a signature over the lobby challenge. A knock
  without one is refused `key-required`.

The name stays free text, chosen per session, as in ADR 0007. The key is what the room
recognises. The name is what people read. The UI shows a short fingerprint beside the name
only when two members share a name.

### 3. Removals and authorship follow the key

- A removal (ADR 0065) records the key. A knock or claim with a removed key is dropped while
  the removal lasts.
- The ledger's `by` gains `key?`. `seedLedger` restores ownership by key in the same group,
  falling back to the seat and then to `earlier`, so a member keeps their entries across rooms
  that carry the same `groupId`.

A new passkey makes a new key, so keys don't stop a determined stranger. They make a removal
stick to a member, and the lobby and join rules (ADR 0070, ADR 0071) handle strangers.

### 4. A lost key is re-admitted by consent

A did:key can't be rotated. A person who lost every device holding their key asks to be
re-admitted under a new one. A process change of the new kind
`rebind-seat { member, key }`, under ADR 0054 eligibility, moves the old seat and its record to
the new key once every eligible human agrees. The person can't answer it.

If the old key still works, `bindKey` signed by both keys moves the seat at once.

### 5. Linking groups is the person's act, and comes later

A person may later choose to show group B that they are the same person as in group A, by
presenting a statement signed by both keys. This record decides that linking is opt-in and
made only by the person. It decides no format for it. A Verifiable Credential ("member of
working group A") is a later option.

## Consequences

- A working group can recognise a member across runs, devices and sessions without any server
  record. Rooms that don't choose keys behave exactly as today.
- Passkeys are scoped to an origin, so a self-hosted instance gives the same person different
  keys. Moving a group between instances means binding keys again, with `rebind-seat` or
  personal links.
- Firefox for Android, and any browser without PRF, gets the device-key fallback, which is
  weaker: one device, plus an export file to look after. The UI says which one a person has.
- The state host sees public keys, which are linkable within a group by design. The key is in
  the roster, replicated like a seat hash, and redacted from agents' views.
- To test:
  - the PRF derivation vector (fixed PRF output to the expected did:key);
  - unlinkability across `groupId`s;
  - challenge signing and replay refusal;
  - `bindKey` and the closed secret path;
  - a spent personal-link secret;
  - `key-required` knocks;
  - removed-key drops;
  - ledger ownership by key;
  - `rebind-seat` under consent with the person excluded;
  - fallback export and import;
  - no network call during passkey use.
