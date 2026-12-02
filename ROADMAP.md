# Roadmap: Liberating Conversations

A browser-first meeting space that walks a group through [Liberating Structures](https://www.liberatingstructures.com/) (LS). It runs on Cloudflare's free tier, keeps all conversation state in participants' browsers, lets LLM agents join as peers to facilitate, and runs next to the video and calendar tools people already use.

Built with TypeScript, Svelte 5 (SvelteKit), and WebRTC data channels.

---

## 1. Principles

1. **Nothing persists server-side.** The backend handles rendezvous and relays ciphertext. It never stores or logs conversation content, participant names, or session history.
2. **Free to host.** The whole deployment fits in Cloudflare's free tier (Pages, Workers, Durable Objects). The public instance runs at `libcon.zbyte64.com`. Anyone can self-host on their own account: the domain is configuration, not code.
3. **The browser is the runtime.** The flow engine, state, timers, and exports all run client-side.
4. **Companion, not replacement.** Voice and video stay in Zoom, Meet, or Teams. This app provides the structure: steps, prompts, groupings, timers, and captured output.
5. **Agents are visible, admitted participants.** An agent never joins silently. It has a badge and scoped capabilities, and the host can revoke those capabilities or remove the agent at any time, including any host duties delegated to it.
6. **Structures are data.** Every LS is a declarative definition interpreted by one engine. Adding a structure should not require new engine code.
7. **Structures are visual.** Each structure renders its own purpose-built surface — only the visual elements its steps need, pre-arranged and engine-driven — never a generic whiteboard. Miro and Excalidraw hand every group the same infinite canvas and full toolbar; we tailor the UX to the structure. `docs/STRUCTURE_VISUAL_CATALOG.md` is the inventory of those elements.

## 2. Decisions

| Area | Decision | Consequence |
|---|---|---|
| Media | Data channels only, no audio/video | Group sizes in the dozens are realistic; no SFU needed |
| Group size (v1) | Up to ~30 peers | Star topology is enough; mesh is not required |
| Signaling | Cloudflare Worker + one Durable Object (DO) per room, WebSocket, memory only | Never call DO storage APIs; the room disappears when the DO is evicted |
| Topology | Star around an authoritative **state host**, with host migration | One source of truth for steps, timers, and groupings; migration is a first-class feature |
| Facilitation | Human or agent can facilitate, including fully agent-run sessions. Handing facilitation to an agent needs only the host's approval | "Facilitator" (who drives) and "state host" (who holds state) are separate roles |
| Host delegation | The host may delegate their host-only duties (admission, capability grants, kick, session settings) to an agent | Host-only actions are capabilities like any other, so they can be delegated and revoked |
| Identity | Free-text display names only; avatars and colors come after v1 | No identity data beyond a name chosen per session |
| LLM agents | External peers only, joining through a local **MCP bridge** | The app ships no LLM keys or inference; agent cost and choice belong to whoever runs the bridge |
| Access | Invite link with a secret in the URL fragment, end-to-end encryption, host lobby | The Worker sees only room IDs and ciphertext |
| Outputs | Markdown/JSON export, plus opt-in local history in IndexedDB | No cloud history; each participant owns their own copy |
| Frontend | SvelteKit + `adapter-cloudflare`, Svelte 5 runes | Pages and the signaling Worker ship as one deployment |
| v1 structures | 1-2-4-All, Impromptu Networking, What So What Now What, 15% Solutions | Together these exercise pairs, rotation, small groups, and multi-phase debriefs |
| Structure visuals | Structure-specific surfaces, not a generic canvas; the surface a step renders is declared in its definition | Only the elements the current step needs are shown; adding a structure stays a definition file plus optional view components; the catalog (`docs/STRUCTURE_VISUAL_CATALOG.md`) drives Phases 7–8 |
| Integrations (v1) | `.ics` / invite text generation, compact "companion mode" layout | No native Zoom/Meet/Teams apps in v1 |
| Licensing | Code under **CC BY-SA 4.0** (the MCP bridge in `packages/mcp-bridge` stays GPLv3); `spec/` under **MIT**; Liberating Structures text reusable with attribution and links to liberatingstructures.com | LS publishes its site text under CC BY-SA 4.0 — the same license — so we may reuse and adapt it with attribution, and ShareAlike keeps adaptations open. The MIT spec still lets third parties copy the schemas into clients under any license |
| Distribution | Public instance at `libcon.zbyte64.com`; self-hosting fully supported | The origin comes from one deploy-time variable; invite links carry the origin, so clients and the bridge work against any instance |
| Public spec | A public, versioned spec of the wire protocol, structure schema, and agent peer interface, MIT licensed | Third parties can build agents and clients without the bridge; schemas are generated from `packages/protocol`, so the spec and the code can't drift, which means `packages/protocol` contributions must also be offered under MIT |
| Roadmap format | Phases with exit criteria, no dates | — |

## 3. Architecture

```mermaid
flowchart LR
  subgraph CF[Cloudflare free tier]
    Pages[SvelteKit app on Pages]
    W[Signaling Worker]
    DO[(Room Durable Object<br/>memory only)]
    W --- DO
  end
  subgraph Browsers
    H[State host<br/>engine + authoritative state]
    P1[Participant]
    P2[Participant]
  end
  subgraph Local[Participant's machine]
    B[MCP bridge<br/>Node peer + engine client]
    A[Any MCP-capable agent]
    A <-- MCP tools/resources --> B
  end
  Pages -. loads .-> H & P1 & P2
  H & P1 & P2 & B <-- WebSocket: signaling + E2E-encrypted fallback relay --> W
  H <-- WebRTC data channel --> P1
  H <-- WebRTC data channel --> P2
  H <-- WebRTC data channel --> B
```

### Workspace layout (pnpm workspaces)

| Package | Responsibility |
|---|---|
| `apps/web` | SvelteKit UI: lobby, flow views, string builder, export, companion mode |
| `workers/signaling` | Worker + Room DO: join/leave, SDP/ICE relay, encrypted fallback relay, presence. No persistence |
| `packages/protocol` | Message envelope, schemas (Zod or Valibot), versioning, crypto helpers |
| `packages/engine` | Isomorphic flow engine: structure interpreter, state machine, grouping, timers. Pure and deterministic |
| `packages/structures` | Declarative structure definitions and LS string templates (our own wording) |
| `packages/transport` | Peer connection management over WebRTC with fallback to the DO relay. Runs in both browser and Node |
| `packages/mcp-bridge` | Node CLI/MCP server that joins a room as a peer and exposes room tools to agents |
| `spec/` | Versioned public spec (MIT): protocol messages, structure and string JSON Schemas, agent peer interface, conformance tests |

### Core model

- **Structure definition**: metadata, invitation prompt, and an ordered list of **steps**. Each step declares:
  - a grouping rule (`solo`, `pairs`, `groupsOf(n, min, max)`, `merge(prev)`, `rotatePairs(avoidRepeats)`, `all`)
  - a duration and any per-round repeats
  - prompts
  - the artifacts it collects (notes, votes, ranked items)
  - how artifacts carry into the next step
  - the visual surface it renders (a declared view component fed by the step's artifacts; the generic note/list/vote panels are the fallback)

  Defined as a JSON Schema so agents can read and generate structures.
- **LS string**: an ordered list of structures plus carry-over mappings (e.g. the output of 1-2-4-All feeds 15% Solutions).
- **Session state**, held by the state host:
  - roster and roles
  - current structure and step
  - group assignments
  - timer end timestamps
  - artifacts
  - a monotonic `seq`
- **Roles**:
  - `host`: exactly one session owner. Holds the host-only capabilities (admit/deny, grant/revoke capabilities, kick, session settings) and may delegate any of them to an agent.
  - `state-host`: exactly one peer holding authoritative state. A technical role, independent of `host`.
  - `facilitator`: one or more, human or agent.
  - `participant`.
  - `agent`: a participant flag with a capability scope.
- **Commands → events**:
  1. Peers send commands (`advanceStep`, `postNote`, `vote`, …) to the state host.
  2. The host validates them against roles and capabilities, applies them, and broadcasts sequenced events.
  3. Peers apply events in order. On a gap they request a snapshot.

### Security model

- The room creator generates a 256-bit room key. The link looks like `/r/<roomId>#k=<key>`; the fragment never reaches the server.
- Keys are derived with HKDF. Everything over the DO relay (signaling payloads and fallback data) is AES-GCM encrypted. WebRTC data channels also carry the app-layer envelope encryption, so the threat model does not change if TURN or the relay path is used.
- A **lobby** applies to everyone, agents included. Having the key lets you knock; the host, or an agent the host has delegated admission to, admits you.
- The DO keeps only per-socket opaque peer IDs. It never logs payloads, and Workers observability is configured to exclude message bodies.

---

## 4. Phases

Each phase ends with something demonstrable. A phase is done when its exit criteria pass in CI or in a scripted manual check.

### Phase 0: Foundations

- Monorepo (pnpm, TypeScript strict, ESLint, Prettier), SvelteKit app skeleton, Worker skeleton, and a `wrangler` config targeting free-tier features only.
- Deploy configuration: the public origin comes from one variable (`PUBLIC_ORIGIN`), with no hard-coded domain anywhere. The production target is `libcon.zbyte64.com`.
- CI: typecheck, lint, Vitest unit tests, Playwright with multiple browser contexts, and preview deploys to Pages.
- `LICENSE` (CC BY-SA 4.0) at the root, `spec/LICENSE` (MIT), `NOTICE` (LS attribution), and a content guideline: "reuse LS text under CC BY-SA 4.0, attribute it, link to the canonical page."
- `CONTRIBUTING.md`: contributions to `packages/protocol` and `spec/` are licensed under both MIT and CC BY-SA 4.0, because the spec's schemas are generated from that package.
- An ADR folder (`docs/adr/`) recording the decisions in §2.
- `spec/` skeleton with the versioning policy (semver; minor versions are additive, major versions are breaking).

**Exit:** `pnpm dev` runs the app and Worker locally; CI is green on an empty app; a preview deploy URL works; deploying the same build under a second domain works with nothing changed except `PUBLIC_ORIGIN`.

### Phase 1: Rooms and connectivity

- Room creation (client-generated room ID and key) and the invite link with key fragment.
- Room DO handles WebSocket join/leave, presence, SDP/ICE forwarding, and the encrypted fallback relay. It uses the hibernation API with only an opaque peer ID per socket.
- `packages/transport`:
  - star connections to the state host
  - ICE with public STUN and Cloudflare TURN where available
  - automatic fallback to the DO relay when P2P fails
  - reconnect with backoff
- `packages/protocol` v0: envelope `{v, roomId, from, seq, type, payload}`, encryption, and schema validation on receive. JSON Schemas are generated from the protocol types into `spec/` as a draft.
- Lobby: knock, then admit or deny. Display names are free text chosen per session and stored locally, with no accounts behind them.
- Clock sync: ping-based offset estimate per peer, used later for timers.
- A swarm harness: N headless Node peers (using the transport package) join a room for load testing.

**Exit:**
- 30 peers (browsers plus swarm) join one room, exchange messages, and survive one peer's network drop.
- A forced-relay test passes with P2P disabled.
- The DO never touches storage, verified by an automated test plus code review.
- Measured free-tier usage per one-hour 30-person session is documented.

### Phase 2: Flow engine and first structure

- `packages/engine`: structure interpreter, session state machine, command validation, event sourcing, and snapshots. It is pure and takes an injected clock and RNG so tests are deterministic.
- Permission model: every command maps to a capability. Host-only capabilities (admit, grant/revoke, kick, settings) are ordinary capabilities held by `host` and can be delegated. Delegates can never grant capabilities they don't hold, change their own scope, or act against the host.
- Structure and LS string JSON Schemas published to `spec/` as a draft.
- Grouping algorithms:
  - pairs with odd-count trios
  - pair→quad merge that keeps pairs intact
  - `groupsOf(n)` with balanced remainders
  - rotating pairs that minimize repeats
  - late-joiner placement
- Timers: the host broadcasts end timestamps; clients render using their clock offset. Covers pause, resume, extend, and skip.
- UI:
  - a facilitator console (current step, timer controls, roster, groups)
  - a participant view (my group, prompt, my notes, time left)
  - a shared "All" view
- **1-2-4-All** runs end to end: solo reflection, pairs, foursomes, and all-group harvest, with notes carried across steps.

**Exit:**
- A 12-person session completes 1-2-4-All with correct groupings for every roster size from 2 to 30. This is property-tested in the engine and run end-to-end in Playwright for a sample.
- Timers agree across peers to within 1 second.
- Permission tests: every command is rejected without its capability, and delegation rules hold (no self-escalation, no acting against the host).

### Phase 3: Structure library v1 and LS strings

- Definitions for **Impromptu Networking** (rotating pairs, 3 rounds), **What, So What, Now What?** (small groups, three sequential debrief phases with collected items), and **15% Solutions** (solo then small-group consultation).
- Artifact types: sticky notes, short lists, dot voting, and "my next step" commitments.
- **LS string builder**:
  - pick structures, reorder them, set durations and invitation prompts
  - map carry-overs between structures
  - save locally as JSON and import/export it
- Starter templates, e.g. "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions" and "Retrospective: What So What Now What → 15% Solutions".
- Transitions between structures inside one session, with a summary screen between them.

**Exit:**
- All four structures run back-to-back in one session.
- A string built in the builder round-trips through JSON export/import.
- Adding a fifth structure needs only a definition file plus optional view components, with no engine changes. This is demonstrated with a test-only structure.

### Phase 4: Resilience and host migration

- **Deputy replication**: the state host streams snapshots and events to a deputy (the next peer by admission order, preferring browser peers on stable connections).
- **Migration**: on host loss (heartbeat timeout plus a DO presence signal), the deputy promotes itself, re-forms the star, and re-broadcasts the latest snapshot. Peers reconcile by `seq`.
- Voluntary host handoff, separate from facilitator handoff.
- Rejoin after a tab refresh or network change: identity token in `sessionStorage`, opt-in session restore from IndexedDB, and a snapshot request on rejoin.
- Graceful degradation: when the host can't be reached, the UI says so and shows the last known step and timer.

**Exit:**
- Chaos tests in Playwright plus the swarm: killing the host mid-step loses no committed events and resumes within 5 seconds.
- Repeated host kills (3 in one session) still finish the string.
- A refreshing participant rejoins in their correct group.

### Phase 5: Outputs and local history

- End-of-session export (also available mid-session to facilitators):
  - **Markdown**: agenda, each structure's prompts, artifacts by group, "Now What" commitments
  - **JSON**: full event log and snapshot, re-importable for review
- Opt-in local history: past sessions in IndexedDB on that device, with search, delete, and "delete everything."
- Per-session consent: the host can disable local saving for everyone, which every client UI respects. This is a social contract, not DRM, and the UI states that plainly.
- Copy-to-clipboard summaries suited to pasting into meeting chat or docs.

**Exit:**
- Export output matches a golden-file test for a scripted session.
- History survives a browser restart and is fully cleared by "delete everything."
- Nothing in the network trace after the session ends contains session content.

### Phase 6: Agents via MCP bridge

- `packages/mcp-bridge`: a Node CLI (`pnpm bridge <invite-link>`) that:
  - joins as a WebRTC peer (Node WebRTC stack: **werift**, chosen by the Phase 6 spike — pure TypeScript, WHATWG-shaped; ADR 0027), with fallback to the DO relay
  - knocks in the lobby with an agent flag and declares a requested capability scope
  - exposes an MCP server over stdio and streamable HTTP for any MCP-capable agent
- **Capability scopes**, granted by the host at admission and changeable later:
  - `observe`: read the current step, prompts, and artifacts visible to the agent
  - `contribute`: post notes and synthesize in the All view
  - `organize`: cluster or tag artifacts, propose groupings
  - `facilitate`: advance steps, adjust timers, post prompts. Granting it needs only the host's approval.
  - `design`: propose LS strings
  - `host:*`: delegated host-only duties (`host:admit`, `host:grant`, `host:kick`, `host:settings`), granted one by one or all together
- A newly admitted participant holds the everyday scopes but not `facilitate`; the host grants facilitation from the roster when it wants to share the driving.
- Every action taken through a delegated capability is announced to all participants (e.g. "Agent X admitted Sam") and recorded in a session activity log everyone can see. The host can revoke with one click.
- MCP surface:
  - **resources**: session state, current step, artifacts, structure catalog and schema
  - **tools**: `post_note`, `cluster_artifacts`, `summarize_step`, `advance_step`, `set_timer`, `propose_string`, `ask_group`
  - **notifications**: step changes
- Privacy controls:
  - each structure step can be marked "agents excluded" so small-group content isn't shared with agents unless the group opts in
  - agents always show with a badge in the roster and next to their contributions
  - instant kick
- **Agent-run sessions**: the bridge can hold the state host role (the engine is isomorphic), so a session can run with an agent facilitator and no human host. Migration prefers a browser deputy when one exists.
- **Design mode**: a room with no participants where a human and an agent co-design an LS string. `propose_string` shows up in the builder as a diff the human accepts or rejects.
- Rate limits and command validation are enforced by the state host, the same as for human peers.
- **Agent peer interface spec**: the MCP surface and the raw peer protocol an agent uses are documented in `spec/`, so third parties can build agents that join directly without the bridge.

**Exit:**
- Using a reference agent config (e.g. Claude Desktop or Claude Code with the bridge as its MCP server):
  - (a) an agent assists a human-hosted 1-2-4-All by clustering notes
  - (b) an agent facilitates a full string with no human host
  - (c) an agent proposes a string in design mode, the human accepts it, and the session runs it
  - (d) the host delegates `host:admit` to an agent, the agent admits a participant from the lobby, every participant sees the announcement, and the host revokes it
- An agent without `facilitate` cannot advance steps, and an agent with delegated host duties cannot escalate its own scope or kick the host; both are tested.
- A test agent written only from `spec/`, without importing the bridge, joins and posts a note.

### Phase 7: Structure-specific visuals for the v1 library

The UX contrast with Miro and Excalidraw, applied first to the four structures that already run (Phases 2–3, untouched): each gets a purpose-built surface showing only what its current step needs, instead of the same panels for every structure. `docs/STRUCTURE_VISUAL_CATALOG.md` (§1–§3, §6 step 1) is the design inventory; this phase answers `docs/ISSUES.md` ("Interface is cluttered without a graphical UI").

- **Declared surfaces**: a step (or structure) declares which view component renders it and which artifacts feed it; the engine stays agnostic — surfaces are data plus optional components, exactly like the Phase 3 fifth-structure rule. The current panels remain the fallback for definitions that declare no surface.
- **1-2-4-All merge ladder**: my notes visibly travel solo → pair → quartet → harvest wall; the ladder position (1→2→4→All) is the only navigation.
- **Chatterfall**: type-and-hold submissions released together on the facilitator's signal, used by the 1-2-4-All harvest (the catalog's highest-leverage primitive; later structures reuse it).
- **Impromptu Networking partner card**: who I'm with now, the two questions, the round timer, and a connection trail of previous partners; a brief "finding your next partner" state between rounds.
- **W3 filling ladder**: facts → meanings → actions stack bottom-up; prior rounds stay visible but inactive; only the current rung accepts input.
- **15% Solutions card**: my list with a "within my control" flag per item and a permission-to-share toggle; the harvest shows only permitted items.
- **Progressive disclosure**: a participant sees only the current step's interaction; facilitator controls stay in the console. Every surface works in the narrow companion width (Phase 9) — design the narrow form first.

**Exit:**
- Each of the four structures renders its declared surface end to end in Playwright: notes visibly carry across the merge ladder, a Chatterfall release lands every held entry at once, the W3 ladder keeps prior rounds visible, and only permitted 15% items reach the harvest.
- A definition that declares no surface still runs on the generic panels (the Phase 3 test-only fifth structure is unchanged).
- The engine-agnostic guard still passes: no surface logic in `packages/engine/src`.
- Every surface is operable at 360px width (checked in the e2e run).

### Phase 8: Visual vocabulary and the next structures

Grow the shared visual components and the schema primitives the catalog ranks highest (§5), then ship the backlog structures that compose them (§6 steps 2–4). Each new structure is a definition file plus view components — the Phase 3 exit criterion stays intact.

- **Intra-group roles**: named seats (client/consultant, host/scribe, elder/youth), rotating per round or held across rounds, with per-role visibility including the turned-back / listening-only state. Unlocks **Troika Consulting** and **Wise Crowds**, plus Helping Heuristics and DAD later.
- **Spotlight / fishbowl**: inner speakers, outer observers, a question queue, phase-gated speaking rights (shared by Wise Crowds, UX Fishbowl, Celebrity Interview).
- **Mid-step role/direction swaps with sub-timers** (9 Whys, HSR, Positive Gossip).
- **Fixed-template placement**: cards placed on zones/axes/quadrants of a pre-drawn diagram, with personal→shared overlay. Unlocks **Ecocycle Planning** first (flagship template), then Agreement & Certainty and Critical Uncertainties on the same machinery.
- **Spectrum axis + the fold**: position on a labeled axis; Folding Spectrogram pairs people across the midpoint from their positions (a grouping rule that reads artifact values).
- **Per-entry status on lists**: struck/kept (Min Specs), flagged/stopped-with-commitment (Creative Destruction), circled (Spiral Journal).
- **Self-selected grouping and stations**: participants choose a session/principle and may move mid-round — Options Place and Shift & Share; the grouping-model extension is paid once.
- Canvas-family artifacts (Drawing Together's bounded drawing page, Social Network Webbing's node/edge map) stay in the §5 backlog until the primitives above are proven.

**Exit:**
- Troika Consulting and Wise Crowds run end to end with role rotation and the turned-back state: a turned-away client receives no consultation content until turn-back (engine-tested and shown in Playwright).
- Ecocycle Planning runs end to end: personal placements overlay onto the shared board, trap zones highlight, action cards attach to trapped items.
- Folding Spectrogram's fold pairs opposite positions deterministically (property-tested like the other grouping rules).
- Options Place runs with participant-created sessions and mid-round moves.
- Shift & Share runs with presenter stations and scheduled audience rotation between rounds.
- Every new structure ships as a definition file plus view components; the engine-agnostic guard and the fifth-structure fixture test still pass.

### Phase 9: Integrations and companion mode

- **Companion mode**: a narrow (~360–420px) layout meant to sit beside a Zoom/Meet/Teams window. It shows the current step, my group, the timer, and a quick note input. It also offers picture-in-picture via the Document Picture-in-Picture API where supported.
- **Calendar**: generate an `.ics` file and plain-text invite body with the room link, string agenda, and per-structure timings, pasteable into any calendar invite alongside a video link.
- **Meeting-chat helpers**: one-click copy of the join link plus a one-line instruction, and announcements for step transitions.
- Pre-scheduled rooms:
  - the room key and string live in the organizer's browser until the session starts
  - opening the link before then shows the agenda and "waiting for host"
  - no server state is involved

**Exit:**
- A recorded dry run: a Meet call with 8 people using companion mode completes Impromptu Networking → 1-2-4-All.
- The generated `.ics` imports cleanly into Google Calendar, Outlook, and Apple Calendar.

### Phase 10: Hardening and v1.0 launch

- Accessibility: WCAG 2.2 AA, full keyboard operation, screen-reader announcements for step and timer changes, reduced motion.
- i18n readiness: all strings externalized; structure content is localizable.
- Security review:
  - written threat model (malicious peer, malicious agent, compromised relay, leaked link)
  - fuzzing of protocol message validation
  - CSP and dependency audit
- Performance: 30-peer load test on the deployed stack, a bundle-size budget, and testing on low-end mobile.
- Docs:
  - facilitator guide
  - "self-host on your Cloudflare account" guide
  - bridge/agent setup guide
  - structure-authoring guide for contributors
  - privacy statement that describes exactly what the Worker sees, published on the public instance
- Versioned protocol: peers on different minor versions negotiate, and major mismatches are refused with a clear message.
- **Spec 1.0**: protocol, structure/string schemas, and agent peer interface frozen at 1.0 and published (MIT) at `/spec` on every instance, with a conformance test suite third parties can run.
- **Public instance launch** at `libcon.zbyte64.com`:
  - per-IP rate limits on room creation and joins at the Worker, to protect the free-tier quota
  - a clear "instance at capacity" message, with a pointer to self-hosting

**Exit:**
- The threat model's mitigations are implemented or explicitly accepted.
- An a11y audit passes.
- A self-host guide is verified on a fresh Cloudflare account.
- The production deploy at `libcon.zbyte64.com` passes a 30-person load test.
- The reference client, bridge, and test agent pass the spec 1.0 conformance suite.
- v1.0 is tagged.

---

## 5. After v1.0 (backlog, unordered)

- More structures: the remaining catalog entries after Phases 7–8 ship the visual vocabulary — 25/10 Crowdsourcing (rating + blind card routing), Drawing Together and Social Network Webbing (canvas-family artifacts), Conversation Café (turn token), Grief Walking (private-by-default visibility), and Strategy Knotworking (string-level persistent board, multi-session resume). See `docs/STRUCTURE_VISUAL_CATALOG.md` §5–§6.
- Avatars and colors for participants, stored locally only.
- Groups larger than 30: relay trees or multiple sub-hosts per breakout group.
- CRDT-backed shared content (e.g. Yjs) for richer co-editing, with flow control still host-authoritative.
- Optional audio/video for small breakouts (mesh of 6 or fewer).
- Native Zoom Apps, Google Meet add-on, Teams app.
- Community structure and string sharing via static files or Git, still with no session data on the server.
- More export targets that run from the browser (Notion, Miro, Slack webhooks).

## 6. Non-goals

- Server-side storage of sessions, transcripts, participants, or analytics.
- Accounts, logins, or user profiles.
- Hosted LLM inference or bundled API keys.
- Replacing video conferencing.

## 7. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Free-tier limits (DO requests and duration, WebSocket messages) exceeded by relay fallback | Rooms fail or hosting costs money | Measure in Phase 1; prefer P2P; batch relay frames; document the limits; self-host keeps the cost with the organizer |
| Restrictive NATs block P2P | Peers can't connect | DO relay fallback (E2E-encrypted); Cloudflare TURN where available |
| State host on a weak device or connection | Lag for everyone | Deputy replication; voluntary handoff; prefer stable peers for the host role |
| Host loss in the middle of a step | Lost work or confusion | Event-sourced state, deputy promotion, chaos tests (Phase 4) |
| Agent leaks private small-group content to its LLM provider | Privacy breach | Capability scopes, "agents excluded" steps, visible badges, explicit consent at admission |
| Agent with delegated host duties misbehaves (admits strangers, kicks people) | Disruption or uninvited joiners | Host keeps revoke; every delegated action is visible to all participants; delegates can't escalate their own scope or act against the host |
| Public instance exhausts free-tier quota | Outages for everyone on `libcon.zbyte64.com` | Per-IP limits; usage monitoring without payload logging; "at capacity" page pointing to self-hosting |
| Malicious peer floods commands or spoofs roles | Disruption | Host-side validation, per-peer rate limits, signed envelopes keyed per peer at admission, kick/ban |
| Leaked invite link | Uninvited joiners | Lobby admission; host can rotate the key and re-invite |
| LS content licensing | Copying from non-BY-SA sources (the LS book, derivatives) contaminates the repository's license | LS site text moved to CC BY-SA 4.0, the same license, so reuse with attribution is allowed; the residual risk is non-BY-SA sources, mitigated by the license check in `docs/CONTENT_GUIDELINE.md` and review in Phase 0 and Phase 10 |
| Node WebRTC libraries are immature | Bridge is unreliable | Phase 6 spike; DO relay fallback for the bridge |
| Users expect "the server saved it" | Lost outputs | Clear end-of-session export prompt; opt-in local history; plain-language privacy UI |
