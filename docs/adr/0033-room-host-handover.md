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

1. **Away.** The room host is away when the relay's `presence` has not listed its socket for
   `ownerGraceMs` (8 s). The grace is longer than a reload takes to reclaim its seat, so a
   reload never hands the room over. State-host migration (ADR 0026) is independent of this
   rule and keeps its own 2.2 s budget.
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
   ("Ana is hosting while Dana is away", "Dana is back and hosting again"). The host-lost
   banner names the person whose device runs the session, not a peer id.

## Consequences

- A room survives its owner closing the tab: within about 10 s someone can advance steps and
  run the session, and the owner gets the room back by reopening the link in the same browser.
- **Open: the transport hub does not move yet.** The relay hub that completes transport
  admission lives only in the browser that created the room (`createHub` in
  `apps/web/src/lib/room-client.ts`); the state-host migration of ADR 0026 moves the state, not
  the hub. The hub also fans chat out. So once the owner's browser has gone, for the rest of
  the session (a returning owner rejoins as a participant and does not reopen the hub), nobody
  can complete a new admission and chat lines do not reach everyone. The lobby and the chat
  sheet say so and offer no control that cannot work; a person already knocking sees no
  explanation, because a knocker holds no session state. Moving the hub (the promoted state
  host, or the returning owner, opens a hub under the same room id and re-admits survivors by
  seat) is the follow-up that restores admission and chat.
- The acting host holds real power (kick, grant) for a while. That is the cost of a room that
  keeps running; every action is in the visible activity log, as delegated actions already are
  (ADR 0006), and the owner's return reverts it. An acting host can never remove the owner:
  the owner is still `isHost` for the protection rules in `commands.ts`.
- A shared computer keeps the seat secret after the tab closes. Clearing the room from local
  history (ADR 0010) must clear the secret too.
- Tests: engine rules for appointment order (facilitator first, never an agent), scope revert,
  owner return while a second acting host acts, and the owner-protection rules under an acting
  host; transport/runtime tests for the 8 s grace not firing on a reload; e2e: owner closes the
  tab mid-step, a guest advances the step, the owner reopens the link and has the controls back.
