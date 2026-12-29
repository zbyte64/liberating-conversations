# 77. Proposed: join policies, and free-forming overflow rooms behind a public door

Status: proposed. Amends ADR 0002's backlog line (relay trees or sub-hosts) and decides the
"invite trees" question ADR 0071 §4 deferred, as an interface for experiments. Builds on ADR 0003
(memory-only signalling), ADR 0009 (lobby), ADR 0065 (removals), ADR 0070 (knock-only links),
ADR 0071 (charter), ADR 0072 (catalogue) and ADR 0076 (self-selected breakouts).

## Context

### Past the cap

A room is a star of at most 40 peers, and the star runs out at about 50–60 (ADR 0002). ADR 0002
listed relay trees or sub-hosts as the way past that. Both mean one room with more than one
place that orders events. That's the hardest part of the system (ADR 0004, ADR 0026) and would
have to be rebuilt for it.

There's a simpler option. A big group is many small groups (`research/HORIZON.md` §3.3), and
libcon already has everything a small group needs: a room, its key, its state host, its rules.
What's missing is a way for the people who don't fit to find each other and form more rooms.

### How people get in

Today one rule decides admission: the lobby, where a person admits each knock (ADR 0009). The
charter adds `joinRule`, `size` and `identity` (ADR 0071), and ADR 0070 adds a pending-knock cap.
A public group's link is the case that breaks this. When it's shared widely, the 41st person
gets `group-full` and the 21st knocker gets `lobby-full`, and both are told to go away.

How people should get into groups is an open question. Free forming, invite trees, vouching and
sortition all have advocates and known failure modes. We expect to try several. They need one
place to plug in, not a rewrite of admission for each.

## Decision

### 1. Past the cap: more rooms, never a bigger star

Above 40 people, a group is several rooms. Each overflow room is an ordinary room with its own
id, key, Durable Object and state host. There are no relay trees, no sub-hosts and no
cross-room event ordering. Every per-room rule (lobby, charter, room rules, removals, agents
ceiling) holds in each room unchanged.

Rooms that need to decide together use linked groups (ADR 0075).

### 2. A join policy decides what happens to a knock

The engine gains one interface, consulted by the state host for every knock before the knock
reaches the lobby:

```ts
interface JoinPolicy {
  readonly id: JoinPolicyId;
  onKnock(state: SessionState, knock: KnockFacts): JoinOutcome;
}

interface KnockFacts {
  via: 'room-key' | 'knock-only' | 'personal' | 'seat';
  scope: 'member' | 'guest' | 'group';
  name: string;
  key?: string;            // did:key, ADR 0069
  pendingKnocks: number;   // knock-only knocks waiting now
}

type JoinOutcome =
  | { kind: 'lobby' }                        // a person admits, as today
  | { kind: 'refuse'; reason: JoinRefusal }  // invite-only, group-full, lobby-full, ...
  | { kind: 'overflow' };                    // send the knocker to the door (§4)
```

- `onKnock` is pure, like every reducer. Its outcome is an event (`knockRouted { peer, outcome
  }`), so a deputy that takes over continues it unchanged.
- Removals (ADR 0065) and `key-required` are checked before any policy. A policy can't
  readmit a removed seat.
- `JOIN_POLICIES` in `@libcon/protocol` lists the ids. Today's rules are the `closed` policy,
  with no change in behaviour. `free-forming` (§3) is the first experiment.
- A room's policy is derived, not chosen, while there is only one policy for public rooms: a
  public room (§3) uses `free-forming`, and every other room uses `closed`. When a second public
  policy exists (invite trees, vouching, sortition), it becomes a value of a new charter field,
  chosen by consent like every other way the group admits people.
- A deployment can switch overflow off (`OVERFLOW=off`). Every room then uses `closed`.

### 3. Public rooms overflow; private rooms are capped

A room is **public** when its active charter has `joinRule: 'knock'` (ADR 0071), whether or not
it is listed in the catalogue (ADR 0072). A knock-only link (ADR 0070) is how a public room
lets strangers in. Every other room is **private**: no charter, `joinRule: 'invite'`, or a knock
that arrives with the room key.

- **Private rooms** are capped at their size: the charter's `size`, or the room cap of 40. A
  knock past it is refused `group-full`, as today.
- **Public rooms** use `free-forming`. A knock-only knock goes to the lobby while the room has
  room. It overflows when admitting it would be refused `group-full`, or when the pending-knock
  cap of 20 is reached (`lobby-full`). A room-key knock or a seat claim never overflows: that
  person was invited, not met at the door.

### 4. The door and its overflow board

Every knock-only link names a **door**, derived by anyone who holds the link:

- `doorId = HKDF(knockKey, "libcon door v1")`, 16 bytes, base64url;
- `doorKey = HKDF(knockKey, "libcon door key v1")`, 32 bytes.

The overflow board lives in the existing `Directory` Durable Object (ADR 0072) and is held to
the same rules: memory only, no storage, no alarms. It gets its own routes:

- `GET /door/:doorId` lists the door's entries;
- `POST /door/:doorId/publish` and `POST /door/:doorId/withdraw` are signed with the room's
  Ed25519 catalogue keypair (the same generation as ADR 0072 §2).

An entry is `{ id, sealed, refreshedAt }`. `sealed` is AES-GCM under `doorKey` and holds:

```ts
{
  name,          // the room's topic, 1–120 characters
  aim?,          // 1–280 characters
  members, cap,  // human members and the room's size
  founder,       // the founder's display name
  knock,         // the room's own knock-only link, ADR 0070
  parent: boolean,  // true for the room the door was first published by
}
```

Only people holding the link can find the door or read its entries. The operator sees opaque
ids, ciphertext sizes and timing, not names or topics. That is less than the public catalogue
shows it. Presence works as it does in ADR 0072: a present human member's browser refreshes
every 60 seconds, an entry expires after 120 seconds, agents and bridges never publish, and a
clean last leave withdraws the entry. Turnstile is required on an entry's first publish. Reading
needs no Turnstile. A door holds at most 100 entries, so with rooms of 40 it seats about 4,000
people.

The parent room publishes its own entry while it is public, so everyone at the door can see
"Full · 40 / 40".

### 5. Free forming: a new room starts when someone offers to facilitate

An overflowed knocker gets `flow-overflow`, sealed under the knock key like `lobby-full`. It
carries nothing the knocker can't derive. Their page shows the **overflow board**, the same
surface as the breakout pick board (ADR 0076 §2), with each room as a topic card showing
`n / cap`:

- **Ask to join** opens that room's knock-only link. The knock goes through that room's own
  policy and lobby. Its founder, or whoever they've given `host:admit`, lets people in.
- **Start a group here** asks for a topic and then creates an ordinary new room. The founder is
  its owner, host and facilitator. The new room starts with:
  - the parent's active **room rules** (ADR 0063) and **charter** fields, in force, because the
    people arriving through the door were promised those rules;
  - `visibility: 'hidden'` (the door lists it; the public catalogue doesn't) and
    `joinRule: 'knock'`;
  - the founder's topic and aim as proposal cards for `name` and `aim`, adopted at the new room's
    first frame (ADR 0058), like any charter field;
  - the parent's current string, offered as the founder's starting plan.

  The new room publishes to the **same door**: its state records `door: { doorId, doorKey }`,
  sealed and redacted from agents. When it fills up, its overflow sends knockers back to the
  same board, not to a new one. Every room born at a door is a sibling of every other.
- If a knock-only knock gets no answer within 15 seconds (no welcome, `lobby-full` or
  `flow-overflow`), the knocker's page reads the door. If the door has entries, the page shows
  the board, so a door outlives the room that first opened it while any of its rooms is present.

Each new room is autonomous from the moment it exists. It can change the rules it started with
by consent, decide to be listed, or ask for a group seat in the parent (ADR 0075) if the
parent's charter allows `subgroups: 'yes'`.

### 6. What a join policy may not do

A policy decides where a knock goes. It never admits anyone: `lobby` hands the knock to a
person, and `overflow` hands it to the knocker. It never reads room content. It is never run by
an agent, and nothing reaches the Worker beyond what §4 lists. New policies are added to
`JOIN_POLICIES` with their own record.

## Consequences

- A public link shared with 500 people seats them in about 13 rooms of 40. Each room has a
  person who chose to facilitate it, and no one had to manage the crowd.
- There is no new transport. Scaling is a matter of rooms, and each room's limits and tests are
  the ones that exist already.
- People who want to belong to the same room may not get to. The board shows who founded each
  room and its topic, which is what the knocker has to go on. Sibling rooms don't share content,
  and only linked groups (ADR 0075) can decide together.
- Copying the parent's rules and charter into a new room means a room born at a door starts
  with rules nobody in it consented to yet. The new room's first frame asks them to, and until
  then the rules are in force, as in ADR 0063 §4. That's the conservative choice: the safety
  rules the door promised still hold.
- The door board can't be moderated by the operator, because the operator can't read it. Each
  room moderates itself (room rules, removals). Turnstile and the 100-entry cap limit floods.
  Anyone holding the link can publish an entry, so a hostile link holder could create rooms
  with misleading topics. The founder's name is shown, and personal block lists (ADR 0078)
  can flag rooms founded by someone a person has blocked.
- Rotating a knock link (ADR 0070 §4) changes the door. Rooms that were born at the old door
  keep their own links, and the new door starts empty.
- ADR 0002's "relay trees or sub-hosts" are no longer planned. A single room still stops at 40.
- The wire is additive:
  - `JoinPolicy`, `JOIN_POLICIES` and `knockRouted`;
  - `flow-overflow`;
  - the door derivation;
  - the `/door` routes;
  - `door` in room state;
  - the `OVERFLOW` deployment variable.
- To test:
  - `closed` reproducing every refusal of today's admission;
  - `free-forming` overflowing on `group-full` and `lobby-full`, and never for room-key or seat
    knocks;
  - removals and `key-required` checked before every policy;
  - a deputy taking over during a routed knock;
  - door derivation vectors, and entries unreadable without the link;
  - the Directory's memory-only rule, expiry, presence and the 100-entry cap;
  - "Start a group here" copying rules and charter, publishing to the same door and inheriting
    it;
  - a full overflow room sending knockers to the same board;
  - the 15-second fallback to the door;
  - `OVERFLOW=off`.
