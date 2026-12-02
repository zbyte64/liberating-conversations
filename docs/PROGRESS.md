# Progress

Status of every phase in [`ROADMAP.md`](../ROADMAP.md). Each exit criterion appears exactly
once, with its status and either the command that proves it or the external step still
needed. This file is updated as phases move; nothing here claims more than was verified.

Status vocabulary:

- `done-verified-locally` — the criterion passes with the listed command on this machine.
- `done-needs-external-verification` — the work exists and is wired, but proving it needs
  credentials, a second machine/account or a deployed environment.
- `not-started` — no work has begun.

Legend for evidence commands: commands are run from the repository root.

---

## Phase 0: Foundations — done (one criterion needs external verification)

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 0.1 | `pnpm dev` runs the app and Worker locally | `done-verified-locally` | `pnpm dev`, then `curl -s localhost:5173/` (200, origin resolved per request) and `curl -s 127.0.0.1:8787/health` (`ok:true`, echoes `PUBLIC_ORIGIN`); a `ws://127.0.0.1:8787/room/demo` upgrade returns the room `welcome` + `presence` frames and no DO storage is touched. |
| 0.2 | CI is green on an empty app | `out-of-scope` (user request) | The workflow is kept and unchanged: `.github/workflows/ci.yml` (install → typecheck → lint → test → build → `check:origin` → signaling smoke, then a separate Playwright job with `--with-deps`, then the credential-gated deploys). Every step runs locally with the same commands (`pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm check:origin`). The user asked to ignore deploying to Cloudflare and validate locally, and this environment has no git remote, so a green CI run is not claimed. |
| 0.3 | A preview deploy URL works | `out-of-scope` (user request) | The preview job is kept in the workflow (`wrangler deploy … --var PUBLIC_ORIGIN:…`, then a curl of the URL). By instruction (*ignore deploying to Cloudflare, concentrate on validating locally*) no preview deploy was attempted and no credential was used; the local equivalents are `pnpm test:e2e` (the app served through the Cloudflare adapter in workerd) and `pnpm check:origin` (the same build under two origins). |
| 0.4 | Deploying the same build under a second domain works with nothing changed except `PUBLIC_ORIGIN` | `done-verified-locally` | `pnpm check:origin` builds once, serves that build twice through workerd with `--var PUBLIC_ORIGIN=https://first-instance.example.test` and `https://second-instance.example.test`, and fails unless the served HTML differs only in the reported origin; it also scans source/config for the production domain and scans the build output for any baked-in origin. |

Supporting Phase 0 items (not exit criteria, listed for completeness):

| Item | Status | Evidence |
| --- | --- | --- |
| pnpm workspace, TypeScript strict, ESLint flat config, Prettier | `done-verified-locally` | `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint` |
| SvelteKit app + signaling Worker skeletons, free-tier-only wrangler configs | `done-verified-locally` | `pnpm build` (app adapter output + Worker dry-run bundle) |
| Vitest across the workspace (157 tests at the end of Phase 0; 309 with two skipped after Phase 2; 486 with two skipped after Phase 3; 583 with two skipped after Phase 4; 603 with two skipped after Phase 5; 700 with two skipped after Phase 6, including the bridge, its MCP surface and the conformance guard) and Playwright (6 tests at the end of Phase 2, 10 after Phase 3, 13 after Phase 4, 16 after Phase 5, 21 after Phase 6, incl. four browser contexts, three host-loss scenarios, a persistent-profile restart, a post-session network trace, and five agent scenarios) | `done-verified-locally` | `pnpm test`, `pnpm test:e2e` |
| `LICENSE` (GPLv3), `spec/LICENSE` (MIT), `NOTICE`, content guideline | `done-verified-locally` | files at the paths named in the brief; `spec/VERSION` = `0.1.0-draft` |
| `CONTRIBUTING.md` (dual licensing of `packages/protocol` and `spec/`) | `done-verified-locally` | `CONTRIBUTING.md` § "Licensing of contributions" |
| ADRs for all §2 decisions | `done-verified-locally` | `docs/adr/` — 21 records plus an index |
| `spec/` skeleton and versioning policy | `done-verified-locally` | `spec/README.md`, `spec/VERSION`, `spec/{protocol,schemas,agent-interface,conformance}/` |

---

## Phase 1: Rooms and connectivity — done, verified locally

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 1.1 | 30 peers (browsers plus swarm) join one room, exchange messages, survive one peer's network drop | `done-verified-locally` | `pnpm test:swarm` starts the signaling Worker in real workerd (`wrangler dev`), joins a state host plus 29 headless Node peers to one room through `packages/transport`, exchanges messages (1,000+ delivered), measures the clock offset against a simulated skew (1 ms off), then cuts one peer's network: the peer reconnects with backoff and is re-admitted under a new relay ID within ~120 ms, the others are unaffected, and the run fails (exit 1) if any of it does not happen. The browser half of "30 peers" is covered by the Playwright run in 1.5 (two browser contexts) rather than in the swarm: the swarm runs on headless Node peers only because Chromium's shared-memory/namespace limits make 2 extra browser processes unreliable inside an already-loaded CI job — `SWARM_BROWSERS=2` selects them where the environment allows it, and the report says so. |
| 1.2 | Forced-relay test passes with P2P disabled | `done-verified-locally` | `pnpm test` (`packages/transport/test/integration.test.ts`, "forced-relay mode (P2P disabled)"; `star.test.ts` proves the direct path exists when P2P is on, so the forced-relay pass is meaningful) and the swarm's second phase, which runs all thirty participants with `forceRelay` (path reported as `relay`, 1,000+ messages). |
| 1.3 | The DO never touches storage, verified by an automated test plus code review | `done-verified-locally` | `pnpm test` — `workers/signaling/test/durable-object.test.ts` loads the real DO source against a storage proxy that throws on and records every member and drives join/leave, targeted and broadcast relays and invalid frames through it (`violations` must stay empty); `workers/signaling/test/room.test.ts` scans every Worker source for `ctx.storage`, `state.storage`, SQL storage, alarms and `blockConcurrencyWhile`. **Code-review note:** the room keeps only `ctx.acceptWebSocket` + `serializeAttachment({ peer })` and derives its members from `ctx.getWebSockets()` on every event; the class is SQLite-backed only because the free plan requires it (`new_sqlite_classes`), and no code path reads or writes it. Counters behind `/metrics` are in-memory numbers; no payload is ever logged. |
| 1.4 | Measured free-tier usage per one-hour 30-person session is documented | `done-verified-locally` | `docs/FREE_TIER_USAGE.md`, generated by a successful `pnpm test:swarm`. It states plainly that it is a local measurement plus an extrapolation, counts frames in the harness (and cross-checks them with the room's in-memory counters, never in the payload path), extrapolates the measured per-minute rate to a one-hour, thirty-person session for both modes (P2P: 3,720 in / 16,080 out; forced relay: 73,080 in / 87,120 out), and compares against Cloudflare's free-tier limits with their source links and the date recorded. |
| 1.5 | Playwright e2e: the host creates a room, a second browser context knocks, the host admits, both see the roster, and they exchange a message | `done-verified-locally` | `pnpm test:e2e` — 6 tests (5 at the end of Phase 1; Phase 2 adds the four-context 1-2-4-All run). `e2e/room.spec.ts` drives the full flow in two browser contexts against the built app in workerd with the **real Room Durable Object** behind the app's `SIGNALING` path (see `scripts/test-server.mjs`); `e2e/home.spec.ts` proves a created room yields `/r/<id>#k=<key>` and that the key never appears in any request the browser makes. |

Supporting Phase 1 items (not exit criteria):

| Item | Status | Evidence |
| --- | --- | --- |
| Room creation and invite link with the key in the fragment only | `done-verified-locally` | `apps/web/test/urls.test.ts`, `apps/web/test/identity.test.ts`; `pnpm test:e2e` asserts the address bar has no hash left and that no request contains the key |
| `packages/protocol` v0: envelope `{v, roomId, from, seq, type, payload}`, schema validation on receive, HKDF + AES-GCM over WebCrypto | `done-verified-locally` | `packages/protocol/test/{crypto,envelope,schemas}.test.ts`; routing metadata is bound as AAD, so a relay that alters `from`/`to`/`seq` invalidates the tag |
| JSON Schemas generated into `spec/protocol/schemas/` and a staleness check | `done-verified-locally` | `pnpm generate:schemas` / `pnpm check:schemas`; `packages/protocol/test/schemas.test.ts` fails when the committed files differ (it did, when the `identity` body was added) |
| Lobby: knock → admit/deny, display names local only; a reconnecting peer's knock is matched to the member the room no longer lists | `done-verified-locally` | `packages/transport/test/{lobby-presence,reconnect,hub-fanout,lobby-scale}.test.ts`, the e2e room flow, and the swarm's drop phase |
| Clock sync (median offset) | `done-verified-locally` | `packages/transport/test/units.test.ts` (simulated latency and skew), `reconnect-live.test.ts`, and the swarm's measured clock error against a 30 s simulated skew |
| Star transport with relay fallback, backoff, app-layer encryption on data channels | `done-verified-locally` | `packages/transport/test/{star,integration,relay-leg,node-socket,socket-boundary,participant-reconnect}.test.ts`; the opt-in `reconnect-worker.test.ts` cuts a real workerd process |
| Same-origin signaling in a deployment, two origins locally (ADR 0025) | `done-verified-locally` | `apps/web/src/lib/signaling-proxy.test.ts`, `apps/web/test/room-session.test.ts`, `packages/transport/test/page-wiring.test.ts`; the deployment half (a `SIGNALING` service binding) needs a Cloudflare account and is out of scope per 0.3 |

## Phase 2: Flow engine and first structure — done, verified locally

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 2.1 | A 12-person session completes 1-2-4-All with correct groupings for every roster size 2–30 (property-tested + Playwright sample) | `done-verified-locally` | `pnpm test` — `packages/engine/test/one-two-four-all.test.ts` runs 1-2-4-All exhaustively for **every roster size 2–30** (solo → pairs → foursomes → all, a partition at each step, no pair split by the merge, exactly one trio for odd sizes, every person's solo note still present at the harvest) plus a step-by-step 12-person run, and fast-check property tests over random command sequences for replay equality. Grouping algorithms are separately property-tested in `grouping.property.test.ts` (`pairs`, `merge`, `groupsOf`, `rotatePairs` — n−1 repeat-free rounds for even rosters — and `placeLateJoiners`). The browser half is `pnpm test:e2e`: `e2e/one-two-four-all.spec.ts` opens **four browser contexts** on the real Room DO, admits three participants, runs all four steps, and asserts a note written in solo reflection appears in the shared All view on both the host's and the participant's page. The same flow is proven over the real transport in `packages/transport/test/flow-over-transport.test.ts` and over a fake transport in `packages/engine/test/wiring.test.ts`. |
| 2.2 | Timers agree across peers to within 1 second | `done-verified-locally` | `pnpm test` — `packages/engine/test/timers.test.ts` simulates peers whose clocks are +3.7 s, −8.2 s, +42 s and −12 h off the host, estimates each offset the way Phase 1's clock sync does (median of ping/pong samples), and asserts every rendered remaining time stays within 1 000 ms of the host's — while running, after a pause (where every peer shows the identical frozen value), after an extend and after a resume. The host broadcasts one `endsAt` on its own clock; clients render `endsAt − offset − localNow` (`remainingForClient`). |
| 2.3 | Permission tests: every command rejected without its capability; delegation rules hold | `done-verified-locally` | `pnpm test` — `packages/engine/test/permissions.test.ts` is generated from `COMMAND_CAPABILITY`, so a command added without a permission decision fails the suite: every command is refused from an admitted participant holding nothing (`missing-capability`) and permitted once the sender holds what it needs; strangers are refused everywhere. Delegation rules: no self-grant or self-revoke (`cannot-change-own-scope`), no granting or revoking a capability the sender does not hold (`cannot-grant-unheld`), no kicking the host or yourself (`cannot-target-host`, also for an agent holding `host:kick`), revoked capabilities stop working immediately, and a kicked peer cannot knock back in. |

Supporting Phase 2 items (not exit criteria):

| Item | Status | Evidence |
| --- | --- | --- |
| `packages/engine`: interpreter, state machine, command validation, event sourcing, snapshots | `done-verified-locally` | `packages/engine/test/engine.test.ts` (one test per command and rule), `test/one-two-four-all.test.ts` (snapshot + replayed tail equals the live state; a lost event makes a replica ask for a snapshot and recover) |
| Engine is pure and deterministic (injected clock and RNG) | `done-verified-locally` | The engine reads no ambient time: `SessionHost` takes a `Clock`, every test drives `fixedClock`; grouping takes an explicit seed instead of randomness |
| Structure and LS-string JSON Schemas in `spec/` via the existing generator | `done-verified-locally` | `pnpm generate:schemas` writes `spec/schemas/{structure,string,expanded-string}.schema.json` from `packages/structures`; `packages/structures/test/schemas.test.ts` fails when they are stale; `spec/README.md` and `spec/schemas/README.md` document them |
| Wiring over the Phase 1 transport | `done-verified-locally` | A generic sealed `app` body on topic `flow` (`packages/protocol/src/app.ts`, schemas regenerated); host loop, peer replica, gap → snapshot request (`packages/engine/src/room.ts`); `packages/transport/test/flow-over-transport.test.ts` |
| UI: facilitator console, participant view, All view | `done-verified-locally` | `apps/web/src/lib/flow-session.ts` (the view model) with `apps/web/test/flow-session.test.ts`, rendered by `apps/web/src/lib/FlowPanels.svelte` in the room page; asserted end to end in `e2e/one-two-four-all.spec.ts` |

## Phase 3: Structure library v1 and LS strings — done, verified locally

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 3.1 | All four structures run back-to-back in one session: an engine test (string of all four, several roster sizes, groupings per step, carry-overs and artifacts) plus a Playwright E2E with several browser contexts through every step and summary screen | `done-verified-locally` | `pnpm test` — `packages/engine/test/full-string.test.ts` runs a string of **all four structures** (Impromptu Networking → 1-2-4-All → What So What Now What → 15% Solutions): for several roster sizes it walks every step and every round, asserting the grouping each rule declares (pairs and one trio for a rotation, groups of three or four, everybody in one group), that every step collects what its artifacts declare (notes, lists, dot voting), that the string's carry-overs reach the next structure, that each structure's **summary screen** comes up between entries (and the closing one after the last), and that replaying the whole log on a fresh replica equals the host state. `pnpm test:e2e` — `e2e/ls-string-all-four.spec.ts` builds the same four-structure string in the builder UI (the kickoff template plus a reordered What So What Now What, every duration at its written length), opens a room with the host's browser, admits **three guests in their own browser contexts**, and walks all 19 steps and the three rotation rounds plus **all four summary screens** (the three between structures and the closing one) against a script of the definitions' own titles; every guest follows the same steps. The engine-level rotation rules are separately property-tested for every even roster size 4–30 in `test/rotation.test.ts` and through the session in `test/rotation-after-steps.test.ts`. |
| 3.2 | A builder-made string round-trips through JSON export/import: a unit test (deep equality, schema-valid) plus an E2E step in the builder UI (build → export → import → identical) | `done-verified-locally` | `pnpm test` — `apps/web/test/builder.test.ts` drives the builder store (`apps/web/src/lib/builder.ts`): add, reorder (with carry-overs re-mapped to the new neighbour), remove, per-entry duration scale and invitation override, carry-over mapping, validation against the published `LsString` schema and the carry-over rules, export → import (deep equality of every string field and every entry, and the same document again on a second export), refusal of a document that is not a string file, localStorage save/load/clear with a storage that refuses to write, and both starter templates. `pnpm test:e2e` — `e2e/ls-string-builder.spec.ts` does the same loop in the real UI: start from the kickoff template, add and reorder a structure, set a duration and an invitation, add a carry-over, export the JSON, start a fresh string, import the exported text, and assert the draft (and the re-exported document) is identical; it also reloads the page to prove the localStorage draft survives, and asserts a foreign document is refused with a message. |
| 3.3 | Adding a fifth structure needs only a definition file plus optional view components: a test-only structure under a fixture directory runs end to end through the engine with zero engine changes, and a guard test proves the engine imports no structure-specific modules or ids | `done-verified-locally` | `pnpm test` — `packages/engine/test/fixtures/field-notes-five.ts` is a complete fifth definition (solo notes, groups of two lists, a two-round rotation, an all-hands list with dot voting, and a "my next move" commitment that carries a person's first note forward) that `@libcon/structures` does not list and the engine has never heard of; `packages/engine/test/fixture-structure.test.ts` starts a session on it, walks every step and round asserting the grouping rule, writes into every artifact kind, finishes on the structure's **own summary screen** (which only reaches the engine because the plan now carries it), checks the note carried from the first step to the last, and adopts a snapshot — with no change under `packages/engine/src`. `packages/engine/test/agnostic.test.ts` guards the other direction: every `.ts` file under `src/` is scanned for imports of `@libcon/structures`, for the ids of the shipped structures and the fixture, and for the shipped structures' titles; `@libcon/structures` is a **dev** dependency of the engine, so `src/` could not import it in a production build. |

Supporting Phase 3 items (not exit criteria):

| Item | Status | Evidence |
| --- | --- | --- |
| Structure definitions, data only, our own words, attribution and canonical link: Impromptu Networking (three rotating rounds), What So What Now What (nine steps, three sequential debrief phases with collected lists), 15% Solutions (solo, then small-group consultation), plus the "Next Step" follow-up | `done-verified-locally` | `packages/structures/src/{impromptu-networking,what-so-what-now-what,fifteen-percent-solutions,next-step}.ts` with `packages/structures/test/structures.test.ts` (schema-valid, attribution with an `https://` page, our own words); `spec/schemas/structure.schema.json` |
| Artifact types: sticky notes, short lists, dot voting and "my next step" commitments, each with engine commands, permissions and UI | `done-verified-locally` | Engine: `postNote` (notes/list/commitment) and `vote` in `packages/engine/src/commands.ts`, with the dot-allocation and take-back rules in `packages/engine/test/fixture-structure.test.ts`; permissions: `packages/engine/test/permissions.test.ts` is generated from `COMMAND_CAPABILITY` and now covers `vote`, `finishStructure` and `nextStructure` (every command refused without its capability and permitted with it); UI: `apps/web/src/lib/ArtifactPanels.svelte`, driven by `apps/web/test/flow-view.test.ts` |
| Engine keeps structure-agnostic: structures arrive as plans with the `start` command, never as engine knowledge | `done-verified-locally` | `packages/engine/test/agnostic.test.ts`; the plan is built in the app by `planForString` (`apps/web/src/lib/flow-session.ts`) and carried by the `start` command |
| LS string builder in `apps/web`: pick structures, reorder, set durations and invitation prompts, map carry-overs, save locally as JSON, import and export, with a testable store | `done-verified-locally` | `apps/web/src/lib/builder.ts` (store, unit-tested), `apps/web/src/lib/LsBuilder.svelte` (UI), `/build` page; `apps/web/test/builder.test.ts` and `e2e/ls-string-builder.spec.ts` |
| Starter templates: "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions" and "Retrospective: What So What Now What → 15% Solutions" | `done-verified-locally` | `packages/structures/src/templates.ts` with `packages/structures/test/templates.test.ts`; offered by the builder (`templateDrafts()`) and exercised by both e2e specs |
| Transitions between structures in one session, with a summary screen between them and carry-overs applied | `done-verified-locally` | `finishStructure`/`nextStructure` and the `summarized` event in `packages/engine/src/commands.ts` + `state.ts`; `packages/engine/test/full-string.test.ts`; UI in `apps/web/src/lib/SummaryScreen.svelte`, asserted by `e2e/ls-string-all-four.spec.ts` |
| Rotation is explicit state (seats, round, partnerships seen), not recovered from history | `done-verified-locally` | `RotationState` and `rotationRound`/`recordRound`/`extendedRotation` in `packages/engine/src/{model,commands}.ts`; `packages/engine/test/rotation.test.ts` (n − 1 repeat-free rounds for every even size 4–30, one trio for odd rosters, late joiner and departure), `test/rotation-after-steps.test.ts` (a rotation after other steps, and a rotation that survives a skipped timer) |

## Phase 4: Resilience and host migration — done, verified locally

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 4.1 | Killing the host mid-step loses no committed events and resumes within 5 seconds | `done-verified-locally` | Four levels, all green. Units: `packages/engine/test/resilience.test.ts` (fake clock, in-memory link) covers deputy selection, the replication stream with gap handling, the commit rule, promotion, seq reconciliation, three migrations in a row and the voluntary handoff; `apps/web/test/resilient-flow.test.ts` (21 cases over a fake wire and a fake clock) adds the rules this phase needed in a browser — a host that replaced another never nominates the peer it replaced, a deputy that misses the commit bound loses candidacy until it speaks again, presence that still lists a dead host delays a takeover only by `presenceConfirmMs`, and an election from an earlier term moves nobody. Transport: `packages/transport/test/migration.test.ts` now also proves the in-room path (a promoted `Participant` broadcasts room-wide with `appAll`, the survivor's host address is retargeted, and a targeted answer arrives). Browser: **`pnpm test:e2e e2e/host-loss.spec.ts`** — `the deputy takes over and the room carries on within five seconds` (the survivor's `state-host-name` reads `Ada`, the deputy's `own-role` reads `state host`, the facilitator console comes back, the next step reaches both survivors, the pre-loss note survives) and the three-kill test below, measured resumes under the 5 s budget. Two browser-only defects were fixed here: a participant's flow bodies were sealed for the dead hub's socket (a promoted host now broadcasts room-wide, `Participant.appAll`, and survivors retarget their host address from `flow-host-elected`), and the page re-knocked on every room state update, so each relay error frame produced another knock — a feedback loop that saturated the room after a host death (the knock now runs once per admission). The relay's `presence` is a projection that can keep a socket that closed without a clean close, so the takeover's presence check is a hint with a bound (`presenceConfirmMs`), not a veto. Swarm: `pnpm test:chaos` — a real `wrangler dev` Worker, an engine-backed host and four Node peers, the host killed at a step of each of the three structures (measured 135–181 ms). |
| 4.2 | Repeated host kills (3 in one session) still finish the string | `done-verified-locally` | Four levels, all green: the engine (`resilience.test.ts`, three migrations in one session with the committed seq asserted after each); the transport (`packages/transport/test/migration.test.ts`, one `FakeRoom` relay under a real `Hub` and `Participant` sockets, a kill that closes the host's hub and drops every reference to it — the deputy holds every committed event, promotes, a survivor rejoins the new room and the measured resume is under 5 s, and three successive terms each commit, promote and continue from the seq the deputy held); the browser (`e2e/host-loss.spec.ts`, `three kills in one string`: host + Ada + Bo + Cy run 1-2-4-All, the host, Ada and Bo are killed in turn, each survivor promotes within 5 s, every survivor follows the new host to the next step, and the last survivor finishes the structure — the closing summary still shows the note Ada wrote in step 1); and the swarm (`pnpm test:chaos` as above, three kills across the string, every resume under the budget). |
| 4.3 | A refreshing participant rejoins in their correct group | `done-verified-locally` | `flow-identity` is in the protocol and its schemas; `FlowHost.rekey` records a numbered `identityChanged` event that moves the member entry, their own notes and their group slot to the new socket (`packages/engine/src/state.ts`); the sessionStorage identity token and opt-in IndexedDB restore are `apps/web/src/lib/rejoin.ts` with `apps/web/test/rejoin.test.ts`; and the room page claims the token and saves the new one. **The browser test is `e2e/host-loss.spec.ts` → `refresh rejoin`**: after `page.reload()` the tab auto-joins with no role button and no knock click, the host admits the returning knock, `rejoin-note` is visible, `own-peer-id` differs from before the reload, `my-group` is the same text, the solo note is back, and the host's `groups` names Ada once. The rules behind it changed with the test: the claim goes room-wide when the tab has not heard a heartbeat yet (`ResilientFlow.rejoin`), a participant's roster comes from the hub's `roster` body and is pruned by relay presence (`RoomSession`), an admission is one member per socket (the same-name merge in `memberJoined` is gone, so two people may share a display name), and `identityChanged` drops both the old socket's entry and a new socket admitted before the claim (its brief ownership consolidated first). |
| 4.4 | When the host cannot be reached the UI says so, with the last known step and timer | `done-verified-locally` | `ResilientFlow.degradation()` reports `degraded`, the last step the room heard of and its remaining time (`apps/web/test/resilient-flow.test.ts`: "reports the last known step and the timer left while the host is silent"), and the room page renders it as a `degraded-banner` with `degraded-step` and `degraded-timer`, refreshed by a watchdog that asks `checkHostLoss()` on a timer. |
| 4.5 | The commit/migration rule is documented and the new message types are specified | `done-verified-locally` | `docs/adr/0026-committed-events-and-migration.md` defines "committed" (the deputy has it, acked before the room hears it), the host's own-command window, the bounded wait, the deputy ranking and the migration sequence; `spec/protocol/README.md` §3.1 states the same rules and `spec/protocol/schemas/message-body.schema.json` carries the `flow-*` bodies (`replicate`, `replica-ack`, `replica-snapshot`, `replica-gap`, `election`, `handoff`, `host-elected`, `identity`). |

## Phase 5: Outputs and local history — done, verified locally

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 5.1 | Export output matches a golden-file test for a scripted session | `done-verified-locally` | `pnpm test` — `apps/web/test/session-export.test.ts` runs a scripted four-person string (1-2-4-All → 15% Solutions, with a carry-over into the 15% solo step) on a fixed clock and compares Markdown and JSON byte for byte with `apps/web/test/fixtures/session-export.md` and `.json` (regenerated only with `UPDATE_GOLDEN=1`). The same file imports the JSON back to a state deeply equal to the host's, replays the recorded log onto an empty session, asserts the content independently of the fixtures (`note-{name}` per person, all four `next-*` commitments under `## Commitments`, the 15% solo section has `my fifteen` and not the overwritten `note-Bo`), and proves a snapshot carries every output: a fresh replica that adopts only the snapshot renders the same Markdown. Votes have no shipped structure, so an inline definition with two voters pins `- Hosty (notes): 2 dot(s)`. The browser half is `pnpm test:e2e e2e/outputs-history.spec.ts`: a real JSON download ends `.session.json`, and the export text on host and a guest both contain the replicated note. |
| 5.2 | History survives a browser restart and is fully cleared by "delete everything" | `done-verified-locally` | `pnpm test:e2e` — `e2e/outputs-history.spec.ts` → "history survives a browser restart": a Chromium persistent context (`chromium.launchPersistentContext` on a temp profile) opts in with `restore-toggle`, runs 1-2-4-All to its closing summary (which auto-saves), finds one entry on `/history`, reviews `restart-note-42`, and filters with `history-search` (`restart` → one entry, `nomatch` → the empty state). It closes and relaunches the same profile and the entry is still listed; "delete everything" (one confirm click, no `confirm()` dialog) shows the empty state and an in-page IndexedDB `count()` of 0 for both `sessions` and `history`, and a third launch stays empty. |
| 5.3 | Nothing in the network trace after the session ends contains session content | `done-verified-locally` | `pnpm test:e2e e2e/outputs-history.spec.ts` — the export test records every request (method, URL and body) and every WebSocket frame the host page sends. Immediately after `summary-last` it marks the trace, then opts in, saves to history, opens the export text and visits `/history`. Every request and frame collected after the mark is asserted to contain none of: `zebra-note-731`, `harvest idea`, the guest name `Ada`, or the room key read from the invite fragment. The collected count is asserted non-zero, so the pass is not vacuous. |

## Phase 6: Agents via MCP bridge — done (6.1a–c need the external reference-agent run)

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 6.1a | An agent assists a human-hosted 1-2-4-All by clustering notes | `done-needs-external-verification` | Local half: `pnpm test:e2e e2e/agents.spec.ts -g "6.1a"` (a scripted bridge agent joins, is admitted, clusters the All-step harvest, and the cluster labels render for the host). External step: run Claude Desktop/Code with the config in `packages/mcp-bridge/README.md` and the (a) script. |
| 6.1b | An agent facilitates a full string with no human host | `done-needs-external-verification` | Local half: `pnpm test:e2e e2e/agents.spec.ts -g "6.1b"` (the bridge hosts the room, admits two browsers, starts and drives 1-2-4-All to its closing summary; the agent is badged and never in a pair group). External step: the (b) script with `--host`. |
| 6.1c | An agent proposes a string in design mode, the human accepts it, and the session runs it | `done-needs-external-verification` | Local half: `pnpm test:e2e e2e/agents.spec.ts -g "6.1c"` (proposal panel with diff and agent badge → Accept → Start runs the proposed string; the acceptance is in the activity log). External step: the (c) script. |
| 6.1d | Host delegates `host:admit`, the agent admits a participant, everyone sees it, host revokes it | `done-verified-locally` | `pnpm test:e2e e2e/agents.spec.ts -g "6.1d"`: the host grants `host:admit` from the roster control; the agent's `admit_peer` tool admits Guesty (who reaches `own-name`, and the room's activity log says "Claude admitted Guesty"); after the host unticks the scope the next `admit_peer` is refused `missing-capability`. |
| 6.2 | An agent without `facilitate` cannot advance steps; a delegate cannot escalate its scope or kick the host (both tested) | `done-verified-locally` | `pnpm vitest run packages/engine/test/permissions.test.ts packages/engine/test/agents.test.ts` (host protection: `cannot-target-host` for a delegate's grant/revoke of the room host; scope rules; `agents-excluded`; rate limit) and `pnpm test:e2e e2e/agents.spec.ts -g "6.2"` (the MCP `advance_step` is refused `missing-capability` and the step does not move). |
| 6.3 | A test agent written only from `spec/` joins and posts a note | `done-verified-locally` | `pnpm test:spec-agent`: starts the signaling Worker in workerd, runs `spec/conformance/agent/spec-agent.mjs` (imports only `node:crypto`; guarded by `pnpm vitest run spec/conformance`), which joins as an agent, is admitted, and posts "note from the spec agent" on the shared All step; the reference host's state shows the artifact. |

## Phase 7: Structure-specific visuals for the v1 library — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 7.1 | Each of the four v1 structures renders its declared surface end to end (merge ladder carry-over, Chatterfall release, W3 ladder with prior rounds visible, permitted-only 15% harvest) | `not-started` | Design inventory: `docs/STRUCTURE_VISUAL_CATALOG.md` §1–§3, §6 step 1. |
| 7.2 | A definition that declares no surface still runs on the generic panels (the Phase 3 test-only fifth structure unchanged) | `not-started` | Extends `packages/engine/test/fixture-structure.test.ts`. |
| 7.3 | The engine-agnostic guard still passes: no surface logic in `packages/engine/src` | `not-started` | `packages/engine/test/agnostic.test.ts`. |
| 7.4 | Every surface is operable at 360px width | `not-started` | Checked in the e2e run. |

## Phase 8: Visual vocabulary and the next structures — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 8.1 | Troika Consulting and Wise Crowds run end to end with role rotation and the turned-back state (a turned-away client receives no consultation content until turn-back) | `not-started` | Engine test + Playwright; catalog §5 priority 1–2. |
| 8.2 | Ecocycle Planning runs end to end: personal placements overlay onto the shared board, trap zones highlight, action cards attach | `not-started` | Catalog §3 Ecocycle entry. |
| 8.3 | Folding Spectrogram's fold pairs opposite positions deterministically | `not-started` | Property-tested like the other grouping rules. |
| 8.4 | Options Place runs with participant-created sessions and mid-round moves | `not-started` | Self-selected grouping extension. |
| 8.5 | Shift & Share runs with presenter stations and scheduled audience rotation between rounds | `not-started` | Stations + rotation rota; catalog §3 Shift & Share entry. |
| 8.6 | Every new structure ships as a definition file plus view components; the engine-agnostic guard and fifth-structure fixture test still pass | `not-started` | Same guards as 3.3 / 7.3. |

## Phase 9: Integrations and companion mode — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 9.1 | A recorded dry run: a Meet call with 8 people using companion mode completes Impromptu Networking → 1-2-4-All | `not-started` | External step: schedule and record the call; link the recording in this file. |
| 9.2 | The generated `.ics` imports cleanly into Google Calendar, Outlook and Apple Calendar | `not-started` | External step: import into each calendar and record the result. |

## Phase 10: Hardening and v1.0 launch — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 10.1 | The threat model's mitigations are implemented or explicitly accepted | `not-started` | Needs the written threat model first. |
| 10.2 | An a11y audit passes | `not-started` | Planned: automated axe checks plus a manual audit. |
| 10.3 | A self-host guide is verified on a fresh Cloudflare account | `not-started` | External step: follow `README.md` "Self-hosting" on a new account. |
| 10.4 | The production deploy passes a 30-person load test | `not-started` | External step: needs the production domain and credentials. |
| 10.5 | The reference client, bridge and test agent pass the spec 1.0 conformance suite | `not-started` | Depends on `spec/conformance/`. |
| 10.6 | v1.0 is tagged | `not-started` | — |

---

## Notes on the Phase 0 environment

- **Cloudflare credentials:** none were available, so no real deploy happened. The preview
  deploy is wired in CI and gated on `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`; it
  logs a notice and skips when they are absent. Proving 0.2 and 0.3 needs that external run.
- **Playwright:** browsers were installed into the gitignored `.cache/ms-playwright` and the
  missing system libraries (`libnss3`, `libnspr4`, `libgbm`, `libasound2`, …) were fetched
  with `apt-get download` + `dpkg -x` into `.cache/pw-libs`; `scripts/prepare-playwright.mjs`
  does this automatically when the browser cannot launch. Local `pnpm test:e2e` passes (5
  tests, including the two-context lobby and messaging flow). CI instead runs
  `playwright install --with-deps chromium`, so no local workaround is needed there.
- **How the e2e server works now (Phase 1):** `pnpm test:e2e` runs `scripts/test-server.mjs`,
  which builds the app and starts `wrangler dev` on a staged config whose entry serves the
  built app and hands `/room/:roomId` to the signaling Worker's real Room Durable Object
  through a Durable Object binding. It replaced `vite preview` for the suite because
  `vite preview` is SvelteKit's Node preview middleware (it answers before any Worker entry),
  so a built Worker can never route `/room/*` there; and a Worker cannot forward a WebSocket
  upgrade to a second local process. See
  `docs/adr/0025-same-origin-signaling-and-local-origins.md` for the probe results behind
  that decision (also why `pnpm dev` uses two origins locally while a deployment uses one
  origin and a `SIGNALING` service binding).
- **`cloudflare:workers` in the build:** `@sveltejs/adapter-cloudflare` (v9) leaves the
  specifier untouched, so Vite emits it as a plain external import in the Worker entry
  (`import { env } from 'cloudflare:workers'`), which is what workerd provides and what
  carries the deploy's `PUBLIC_ORIGIN` into the app. The old preload shim that tried to force
  this by patching Vite's module namespace never applied (namespace objects are read-only) and
  has been removed. The build uses Vite's bundled config loader rather than `--configLoader
  native`, so `vite.config.ts` is transpiled by esbuild and does not need Node's TypeScript
  support (unflagged only from 22.18; CI pins 22.17).
- **Local Workers emulation** needs a writable config directory; the build/serve scripts
  point `XDG_CONFIG_HOME`/`WRANGLER_HOME` at `.cache/` because the default
  `~/.config/.wrangler` is not writable in this sandbox.