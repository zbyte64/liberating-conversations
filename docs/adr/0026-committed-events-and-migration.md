# 19. Committed events: replication before broadcast, and how a deputy takes over

## Context

The room's session state lives in the state host's browser (ADR 0004: a star around an
authoritative state host, with migration). A host can vanish at any moment — a closed tab, a
lost network, a crashed laptop — and everything the room was told about has to survive that.

"Everything the room was told about" needs a precise boundary. If the host broadcast an event
and died before anybody copied it, the peers saw a change that no surviving copy could
reproduce, and the room diverges: two people disagree about whether a note exists. If the host
copied an event but never broadcast it, some peer never saw a change that survives. Both are
data loss; only one of them is *committed* by the design, so the design has to say which.

The Durable Object stays memory-only and sees only opaque ids and ciphertext (ADR 0003), so it
cannot hold a replica or arbitrate. Any rule must be peer-to-peer.

## Decision

**Committed** means: the state host has replicated the event to its deputy, and the deputy has
acknowledged it. The host broadcasts an event to the room only after that acknowledgement, so
every event any peer ever saw was already on the deputy when the host died.

The flow, for a command from another peer (the commit rule in
`packages/engine/src/resilience.ts`, wired in `packages/engine/src/room.ts` and
`apps/web/src/lib/resilient-flow.ts`):

1. The host validates the command and numbers the events (one monotonic `seq` for the session).
2. The events enter the host's log and are replicated to the deputy (`flow-replicate`).
3. The deputy applies them in order, detects a hole if one is missing (`flow-replica-gap`) and
   answers with the highest seq it now holds (`flow-replica-ack`).
4. Only then does the host broadcast (`flow-event`) to the room — and answer the sender.

The host's **own** commands (its facilitator console, its admissions) are the one exception,
because a browser cannot block a click handler on a network round trip without freezing the
page: they are replicated and broadcast at once, and they stay *pending* until the deputy's
acknowledgement arrives. A host that dies inside that window is exactly the case the rule is
built to make safe: the room has the events, and the deputy has them too if it acknowledged;
if it did not, the room's copy and the deputy's copy both lack them consistently, because the
broadcast and the replication leave on the same channel.

Bounded wait: a command waits at most `commitTimeoutMs` (1.5 s) for the deputy. A deputy that
does not answer in time does not freeze the room — the command is broadcast and stays pending,
and the next election replicates it again. A missing deputy is not a missing room.

### The deputy

- The host ranks the peers it knows — the room's admission order, browsers before other kinds,
  stable connections before unstable ones (`rankDeputies`) — and nominates the best one in
  every `flow-election` heartbeat (500 ms).
- The nominee starts a `DeputyReplica` from the state it already holds and follows the stream
  from the host's snapshot.
- A gap in the stream is named, never guessed: the deputy asks for the missing range from the
  last seq it applied, and the host resends from there.

### Migration (host loss)

1. **Heartbeat timeout.** No `flow-election` from the host for `hostSilenceMs` (1.8 s) marks
   the host silent at every replica, and the room's UI says so (last known step and timer).
2. **Presence.** The deputy waits `presenceGraceMs` (400 ms) and then checks the relay's own
   `presence` frame: a host the room still lists is alive (busy, slow, or only the heartbeat
   was lost), and nobody claims. A host the room no longer lists is gone. Presence is a
   projection of the room's socket list, though, and a socket that closes without a clean
   close can stay in it: listing the host is a hint, not proof, and it delays the takeover by
   at most `presenceConfirmMs` (600 ms) past the grace period.
3. **Promotion.** The nominated deputy promotes itself in a new term, keeps the state it
   replicated (seq and all — nothing is renumbered), and broadcasts `flow-host-elected`
   followed by `flow-snapshot` (the latest snapshot it holds).
4. **Re-formed star.** Every peer addresses the new host's socket from then on and asks for a
   snapshot; each reconciles by seq: a peer behind adopts the snapshot, a peer that already
   has the state only learns the address. A peer that missed events while the succession
   happened gets them from the snapshot, so no committed event is lost and none is applied
   twice (the seq is the identity). A snapshot from the current host is adopted at the
   replica's own seq as well (`Replica.adopt` accepts `seq >=` its own): the promoted host can
   hold the same seq and a different state when the dead host's last own command was broadcast
   and never acknowledged (the own-command window above), and the current host's snapshot is
   the authoritative one. Only a strictly older snapshot is ignored.

The rule holds for any number of migrations: the promoted host elects its own deputy from the
survivors, and the same commit rule applies from its first command. Two ordering rules keep the
chain moving: the promotion announcement (`flow-host-elected`) goes out *before* the new host's
first election, because a follower accepts an election only from the host it follows; and a
deputy that fails to acknowledge a command within the commit bound loses candidacy until it
speaks again, so the host nominates a survivor rather than waiting on a silent peer twice. A
browser that has been replaced as state host is not nominated again: the promoted host keeps
the host it took over from out of its deputy candidates (both the engine roster and the
relay's presence can keep a departed peer), so the next deputy is chosen among the survivors —
and with nobody left, the host commits on append.

Voluntary host **handoff** (`HostResilience.handoff`) is the same move on purpose: the host
sends `flow-handoff` with its snapshot, the deputy promotes in the next term and announces
itself exactly as it would after a failure. It moves the state and is separate from a
facilitation handoff, which moves a capability and never the state.

### What the Durable Object does

Nothing new. It routes ciphertext and reports `presence`; it never stores, never inspects a
`flow-*` body, and never learns who the state host is.

## Consequences

- The room's latency for a remote command includes one round trip to the deputy before anyone
  sees the change; with the data channel that is single-digit milliseconds locally, and the
  commit timeout bounds the worst case.
- A room whose deputy is on a dead connection pays up to `commitTimeoutMs` per command until
  the next election nominates somebody else. The next beat re-elects; the pending events are
  replicated to the new deputy.
- The deputy holds a full copy of the session state in memory. That is one more copy of an
  already-ciphertext-only session, and it is what makes the 5 s resume budget reachable.
- Tests must drive the rule, not just the happy path: `packages/engine/test/resilience.test.ts`
  (commit rule, gap handling, promotion, reconciliation, three migrations in a row, handoff),
  `apps/web/test/resilient-flow.test.ts` (the session's own election, commit and degradation
  rules) and the transport-level migration tests. The Phase 4 chaos runs (Playwright host
  close, swarm host kills) are the end-to-end evidence for the 5 s budget.
- The rule needs the heartbeat window to be short enough for the budget (1.8 s + 0.4 s leaves
  room inside 5 s) and long enough not to react to a stalled tab; both numbers are in
  `RESILIENCE_TIMING` and are injected into tests.