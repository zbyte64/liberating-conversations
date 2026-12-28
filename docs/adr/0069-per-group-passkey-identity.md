# 69. Per-group keys from a passkey: one person, unlinkable across groups

Status: proposed (not implemented). From `research/HORIZON.md` §4. Amends ADR 0007 for
working groups that choose it, and builds on ADR 0033/0037 (seats and personal links), ADR
0065 (removals) and ADR 0071 (the charter's `identity` decision).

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
