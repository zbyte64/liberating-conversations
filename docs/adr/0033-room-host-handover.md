# 26. Room host handover: an acting host while the owner is away

## Context

ADR 0005 keeps two roles apart: the **room host** (`state.roomHost`, the session owner who holds
`host:*` and facilitates by default) and the **state host** (the browser holding the
authoritative state). ADR 0026 moves the state host when its browser disappears: the deputy
promotes itself and the star re-forms. Nothing moves the room host.

So when the person who opened the room closes the tab, the state survives but the room stops:
nobody can advance a step, admit a knock, or remove anyone, because every one of those needs a
scope only the absent owner holds. The usability runs on 2026-12-15 hit this every time
(`host-operations`: "the room says it runs on p5 and nobody gets host controls"). The owner
also cannot come back: the seat secret that proves who they are lived only in the closed tab,
so reopening the link starts a new, empty room setup.

## Decision

While the room host is away, the room appoints an **acting host**; when the owner returns, the
role goes back to them. The state host decides both, as it decides every other event.

1. **Away.** The room host is away when the relay's `presence` no longer lists its socket, or,
   while it is still the state host, when it has been silent past `hostSilenceMs` (about 2.8 s),
   whichever comes first. A takeover that goes ahead while the relay still lists the room host
   (the presence bound elapsed) also leaves the room host away, until it is heard from again. The
   grace (`ownerGraceMs`, 8 s) is counted from that moment and is longer than a reload takes to
   reclaim its seat, so a reload never hands the room over.
   State-host migration (ADR 0026) is independent of this rule and keeps its own 2.2 s budget.
2. **Who acts.** The first person in admission order who is present, is not an agent, and
   already holds `facilitate`; if nobody holds it, the first present person in admission order
   who is not an agent. An agent never becomes acting host automatically (ROADMAP principle 5,
   ADR 0028); a room with only agents left waits for a person, and says so.
3. **What acting means.** The state host appends `roomHostActing { acting, owner, scopes }`.
   The acting host gains the owner's host-only scopes (`host:*`) and `facilitate` for as long as
   it acts. `scopes` records what the acting host held before, so the change can be undone
   exactly. Delegations the owner made to others stay as they were.
4. **Return.** An owner who reclaims their seat (the seat-secret rejoin claim) gets
   `roomHostReturned { owner, acting, scopes }`: `roomHost` is the owner again and the acting
   host's scopes go back to `scopes`. State is not moved back; the owner's controls work from
   whichever browser holds it, and a voluntary handoff (ADR 0026) remains available.
5. **Acting host leaves.** If the acting host is away too, rule 2 picks the next person. The
   owner's return always ends the chain, whoever is acting.
6. **The seat secret survives the tab.** Each browser keeps its seat secret per room in
   `localStorage`, not `sessionStorage`, so closing and reopening the invite link returns the
   same person. Two tabs of one browser claim the same seat: the newer tab takes it, and the
   older tab says "This room is open in another tab" and stops talking to the room.
7. **Everyone sees it.** Both events are announced in the activity log in names, never ids
   ("Ana is hosting while Dana is away", "Dana is back and hosting again"). From the moment rule 1
   says the room host is away, every guest sees an owner-away banner over the board (it floats;
   it never moves the layout): "Dana left. Ana takes over in 6 s.", then "Ana is hosting while
   Dana is away." It names people only, never a peer id. The degraded banner names the person
   whose device runs the session, not a peer id.
8. **The door follows the state host.** The relay hub that admits knocks and fans chat out
   (`Hub`, in the browser that created the room) does not survive that browser. A state host
   promoted under ADR 0026 that has no hub opens the room's **door** on the participant socket
   it already has (`RelayDoor` in `packages/transport/src/door.ts`): it hears knocks, which a
   knocker with no host address broadcasts; it admits and refuses at the transport; it fans
   each member's chat line out naming the author, as the hub does; it answers clock pings; and
   it moves a member that reconnects under a new socket by its `identity` body. Its members are
   the session's roster plus everyone it admits; the relay's presence removes the ones that
   left. The door is relay only: members' direct-path offers go unanswered and fall back.
   A browser that stops being the state host closes its door.
9. **Admission is a scope, not a device.** The person who may let people in (`host:admit`:
   the owner, the acting host, a delegate) is often not the person whose browser runs the
   door. The door mirrors each knock into the session lobby, whose `lobbyJoined` events the
   state host sends to every person in the room (never to an agent, whose view has no lobby);
   a holder on another device admits or refuses it with the engine's `admit`/`deny` commands,
   and the door's browser follows at the transport. Knockers repeat an unanswered knock every
   5 s, so a knock made while the room was between doors reaches the next one, and a returning
   owner knocks with its seat like every returning person and is let straight back in.

## Consequences

- A room survives its owner closing the tab: within about 10 s someone can advance steps, let
  people in and chat, and the owner gets the room back by reopening the link in the same
  browser.
- Between the state host's loss and the promotion (about 2 s, ADR 0026) no door answers: chat
  lines sent then are lost and knocks wait. The chat sheet and the lobby say so while the
  host-lost banner shows, instead of offering a control that cannot work.
- After a migration the room runs on the relay only (no direct paths to the door), which costs
  latency, not correctness.
- Two doors can exist for a while if the creator's hub reconnects after the state moved away
  from it: both hear knocks, and chat splits by which door a member addresses. The hub's
  browser is no longer the state host then, so nothing it admits completes in the session.
  Unhandled: an agent promoted to state host (the MCP bridge) opens no door.
- The acting host holds real power (kick, grant) for a while. That is the cost of a room that
  keeps running; every action is in the visible activity log, as delegated actions already are
  (ADR 0006), and the owner's return reverts it. An acting host can never remove the owner:
  the owner is still `isHost` for the protection rules in `commands.ts`.
- A shared computer keeps the seat secret after the tab closes. Clearing the room from local
  history (ADR 0010) must clear the secret and the owner's saved state too.
- Tests: engine rules for appointment order (facilitator first, never an agent), scope revert,
  owner return while a second acting host acts, and the owner-protection rules under an acting
  host; transport/runtime tests for the 8 s grace not firing on a reload; e2e: owner closes the
  tab mid-step, a guest advances the step, the owner reopens the link and has the controls back.

## Amendment (2026-12-16): nobody left to run the room

The 2026-12-16 usability run lost rooms on a reload: a returning owner always rejoins as a
participant (`roleFor`), so when it was alone (a room not started yet) or when the browser the
session had moved to left too (a two-person room), nobody held the state and nobody could be let
in. Three rules close that gap:

1. **The returning owner reclaims.** A tab holding the owner's seat that hears no state host for
   longer than a deputy needs to take over (the presence bound, about 2.8 s, plus 2 s) and whose
   last host has left the relay takes the state host role itself, from the state it holds, and
   opens the door. An elected deputy that the relay still lists promotes first; the owner waits
   for it up to a second bound. The owner's tab keeps its last committed state and log in
   encrypted IndexedDB under the room key, keyed by room id, only while it holds the owner seat;
   a reload takes the room back from that copy, alone or with agents only, instead of starting
   empty. It never bootstraps a room it never heard any state for while other sockets are still
   present on the relay: the state is asked for instead, so a second tab cannot split the room.
   The saved copy is cleared when the session ends (or the room is forgotten).
2. **A removed person never runs the room.** Only roster members stand for deputy; a deputy who
   is removed loses the nomination at the next heartbeat, and a browser that sees itself removed
   drops its replica. A removed person's socket stays on the relay (their tab says they were
   removed), which is how the 2026-12-16 run handed a room to one.
3. **An ended session has no host to lose.** After the string stops, the owner leaving (closing
   the tab, going home to read the saved review) raises no host-lost banner and no takeover.
4. **A seat is claimed by its secret.** A rejoin claim finds the admitted member whose seat hash
   matches the secret; the previous socket id is only a hint. The rejoin token in local storage
   is written only once the session lists the new socket, so a second tab that never got into
   the room cannot overwrite the browser's identity. An early snapshot request refused because
   the socket is not a member yet re-sends the claim and asks again; unknown and removed sockets
   still receive no state.
5. **A returning knocker knocks again at once.** A tab that reconnects with its seat repeats its
   knock every second for its first ten seconds (then the steady 5 s cadence), so a reload reaches
   the door as soon as the new state host opens it instead of waiting out the 5 s interval.

The relay also starts each incarnation's peer numbering at a random point, so a room woken
from hibernation does not hand a new socket the id of someone the session still knows.
