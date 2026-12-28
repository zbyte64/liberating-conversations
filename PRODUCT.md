# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Any group of people with a common cause, diverse or narrow: product teams, social-issue groups, people working through a conflict, and so on. Group size in v1 is up to ~30 peers.

Two primary users carry equal weight, and their surfaces are separate products with separate priorities:

- **The participant** joins from an invite link the facilitator shared, often while sitting in a video call, often new to Liberating Structures. Their job in every step is to understand what to do right now and do it: write, move, vote, talk to the person they were paired with.
- **The facilitator / host** designs or picks a sequence of structures (an LS string), opens the room, admits people from the lobby, and drives the session: advancing steps, adjusting timers, granting capabilities. The facilitator is also how people find the app; there is no other acquisition channel.

Secondary: LLM agents joining through the MCP bridge, and the people who run those agents.

A second audience (proposed, ADR 0073): **agent assemblies**, groups made of agents (for example AI Digest's AI Village) that use the room to reach their own consensus. An assembly is a room kind fixed when the room is created. Agents are its members who decide, and people join as watchers or facilitators. Every result is labelled "agreed by agents" and never binds a people room without that room's own consent. In every other room, agents help people decide and never decide themselves.

## Product Purpose

A browser-first meeting space that walks a group through [Liberating Structures](https://www.liberatingstructures.com/) (LS). It provides the structure (steps, prompts, groupings, timers, captured output) while voice and video stay in the tool the group already uses. Success is a group completing a string of structures together, every participant knowing what to do at every step, and each person leaving with their own copy of what was made.

## Positioning

- **Each structure is its own board.** Every LS ships as a purpose-built, pre-arranged surface the engine drives (regrouping, moving artifacts, running timers). No blank infinite canvas, no toolbar, no facilitator drawing a template by hand beforehand.
- **Nothing persists server-side.** The backend only introduces peers and relays ciphertext. The room key lives in the URL fragment, payloads are end-to-end encrypted, there are no accounts, and the room is gone when its Durable Object is evicted.
- **Free to host, and anyone can host it.** The whole deployment fits Cloudflare's free tier, the domain is configuration rather than code, the code is CC BY-SA 4.0, and the wire protocol is a public MIT spec.

## Operating Context

- Runs beside a Zoom / Meet / Teams call. Companion mode (Phase 9) is a ~360–420px column next to the video window, and every surface is designed narrow-first.
- Invites travel through calendar invites and meeting chat (`.ics` and invite-text generation are planned for Phase 9).
- Sessions follow LS strings such as "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions".
- Outputs leave as Markdown/JSON exports, copy-to-clipboard summaries, and opt-in local history in IndexedDB on each participant's device.
- Rooms need a secure context (HTTPS or localhost) because the room key depends on Web Crypto.

## Capabilities and Constraints

- **Roles:** `host` (admission, capability grants, kick, settings; each delegable), `state-host` (holds authoritative state; technical, migrates on host loss), `facilitator` (human or agent), `participant`, `agent` (participant flag plus scoped capabilities). Participants do not facilitate by default (ADR 0030).
- **Agents:** join only as visible, badged, admitted peers through the local MCP bridge, with scopes (`observe`, `contribute`, `organize`, `facilitate`, `design`, `host:*`) the host can revoke. Every delegated action is announced to everyone. The app ships no LLM keys or inference. Agents can run a session with no human host and can propose strings in design mode.
- **Structures are data:** a declarative definition plus optional view components; adding a structure needs no engine changes. v1 library: 1-2-4-All, Impromptu Networking, What So What Now What, 15% Solutions. Phase 8 adds Troika Consulting, Wise Crowds, Ecocycle Planning, Folding Spectrogram, Options Place, Shift & Share, Min Specs, Drawing Together, Social Network Webbing, 25/10 Crowdsourcing, Spiral Journal and others.
- **Notes model:** a `notes` artifact is a board of many note cards, each with identity, color, author and position. Carry-over moves every note with its identity, so a person sees all their notes at every later step.
- **Binding surface specification:** `docs/STRUCTURE_VISUAL_CATALOG.md` §1–§2 (structure-specific boards, sticky-note behavior, the per-step clutter budget, the motion grammar). Every structure surface is reviewed against it.
- **Identity:** free-text display names per session, stored locally. No avatars or accounts in v1.
- **Media:** data channels only. The app never carries audio or video.
- **Terminology:** room, invite link, lobby, knock/admit, host, state host, facilitator, participant, agent, structure, step, LS string, carry-over, board, note/sticky, harvest, companion mode.
- **Non-goals:** server-side storage of sessions, transcripts, participants or analytics; accounts or logins; hosted LLM inference; replacing video conferencing.
- **Status:** Phases 0–6 are done and verified locally. Phase 7 (immersive sticky-note surfaces) was reopened. Phase 8 is partly done. Phases 9 (companion mode, calendar) and 10 (hardening, v1.0, public launch at `libcon.zbyte64.com`) have not started.

## Brand Commitments

- **Name:** Liberating Conversations (short form and subdomain: `libcon`).
- **Voice:** plain, precise, privacy-literal. Copy says exactly what the server sees and does not see, and makes no marketing claims. Reference: the current home page ("A room is a link…") and the About page.
- **Attribution (non-removable):** Liberating Structures is credited with a link to liberatingstructures.com. Structure names are used only to identify the patterns, never presented as ours. Every structure view offers a "Read the original" link (an info drawer holds the attribution during a step). The footer attribution and `NOTICE` stay on the public instance. See `docs/CONTENT_GUIDELINE.md`.
- **LS text:** reused and adapted under CC BY-SA 4.0 with attribution. Published timings are suggestions; shipped durations are product defaults, not LS-sanctioned.
- **No visual identity yet:** the current look of `apps/web` (palette, type, card styling) is incidental, not intentional. It is evidence of what exists, not a commitment to preserve. The catalog's behavioral spec (sticky-note material, clutter budget, motion grammar) remains binding.

## Evidence on Hand

- There are no real users, testimonials, pilots, case studies or session data yet. No surface may imply any.
- Product documentation: `INTENT.md`, `ROADMAP.md`, `docs/PROGRESS.md`, `docs/adr/`, `docs/STRUCTURE_VISUAL_CATALOG.md` (43 structures reviewed 2026-12-01, adapted under CC BY-SA 4.0), `docs/VISUAL_LIBRARIES.md`, `docs/CONTENT_GUIDELINE.md`.
- Brand assets: `apps/web/static/favicon.svg` only.

## Product Principles

1. **The board is the structure.** Each step shows only what that step needs. Anything that doesn't help the current interaction lives in a drawer or doesn't render.
2. **Two products, one room.** The participant surface and the facilitator console serve different jobs with equal weight. Facilitator controls never leak into the participant's step, and the facilitator never loses control to keep the participant view tidy.
3. **Privacy is stated, not implied.** Every claim about what is stored or seen is literally true and verifiable in the code. The product never says "saved" when it means "on this device".
4. **Companion first.** Design for a narrow column beside a video call before designing the wide layout.
5. **Open and self-hostable by construction.** Nothing depends on a single instance, a license key, or a paid tier.
6. **The room agrees its frame first.** Every session opens with the room's consent to its plan: the agenda (the LS string) and how it will decide, including any lazy-consent rule. A facilitator or agent proposes the plan, and the room adopts it. Silence counts as consent only inside a frame the room agreed to in that session, and never outside it.
7. **Capacity before consent.** A check-in asks what people need (rest, food, time), not only how they are. When anyone is low on capacity, the room is offered a move to async, so people answer when they have the capacity rather than go along in the moment. Compliance from tired people is never read as agreement. Capacity answers, like every input, can arrive by relay from outside the app.
8. **Needs become criteria.** Judgements and objections are treated as expressions of needs. A facilitator, human or agent, may privately offer the speaker a guess at the need behind their words. The need reaches the board only when the speaker confirms it as their own card. The room adopts confirmed needs as criteria before anyone proposes a solution, so conflict becomes difference the group can work with. Before a meeting, one-to-one soundings happen on the record (personal links, async steps), never as off-record pre-decisions.

## Accessibility & Inclusion

- WCAG 2.2 AA (ROADMAP Phase 10), with full keyboard operation and a keyboard or touch equivalent for every drag gesture.
- Screen-reader announcements for step and timer changes.
- `prefers-reduced-motion` collapses all motion to instant state changes with a brief highlight.
- Every surface is fully operable at 360px width.
- Cognitive and communication access: the room serves people who read slowly, read little or do not speak, including nonverbal autistic adults, without talking down to them. Every step says what to do with pictograms, a short prompt, and full instructions one tap away; anyone can answer a prompt with one tap or post a symbol card instead of words; a device can ask for a single-column view and a calm mode (no tilt, motion or pulse). Meaning is never carried by colour alone. No primary-colour "puzzle" palette, cartoon tone or childish copy.
- Content must be localizable (strings externalized for i18n readiness).
