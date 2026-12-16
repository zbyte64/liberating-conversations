# 27. Facilitator-directed agents: room instructions, a downloadable bridge, and a guide

## Context

ADR 0008 gives LLM agents an external peer through the local MCP bridge, and ADR 0028 keeps
them capability-scoped and excluded from agents-excluded steps. Usability feedback on
2026-12-15 found the gap between having a bridge and using one:

- a facilitator could not tell how to add an AI agent or what to hand a vanilla LLM harness;
- directing the agent meant switching to the agent's own window, because the room had no
  facilitator → agent channel;
- the invite link had to be found again after the session started;
- the only way to run the bridge was from a repository checkout.

Design mode already existed (`propose_string`, proposals accepted on the room board) and only
needed the agent to receive the facilitator's draft and instructions in the room.

## Decision

1. **A facilitator ↔ agent channel on the sealed `agent` app topic.** Instructions
   (`agent-instruction { id, text, name, at, draft? }`), replies (`agent-reply`) and read
   receipts (`agent-read { ids }`) are sealed `app` bodies addressed peer-to-peer with `appTo`,
   never broadcast. They are not session commands or events: the engine never sees them, the
   activity log does not record them, and a refresh forgets the thread. A receiver validates
   each payload and trusts only its own replica: only a roster person who is not an agent and
   holds `facilitate` may instruct; an agent replies to every such facilitator but itself.
   Before the session starts `draft` carries the facilitator's builder LS string document.
   The bridge accepts instructions in both guest and host modes, queues them event-driven,
   sends `agent-read` when they reach the model, and exposes `wait_for_instruction` (long-poll
   with a 1–300 s timeout) and `reply_to_facilitator` as MCP tools.
2. **A curl-friendly local HTTP surface.** `--http <port>` keeps `POST /mcp` and adds
   `GET /`, `GET /resources/<name>`, `GET /tools` and `POST /tools/<name>` on `127.0.0.1`,
   implemented over a dedicated in-process MCP client on `InMemoryTransport` so tools and
   resources have one implementation. Its request timeout is above the 300 s long-poll.
3. **A downloadable single-file bridge and an origin-aware guide.** A Vite plugin bundles
   `packages/mcp-bridge/src/cli.ts` with esbuild (Node 22 ESM, `werift` external so its failed
   import falls back to the relay) and serves `GET /agent/libcon-bridge.mjs` from dev middleware
   and as a client-build asset in production. `GET /agent.md` returns
   `text/markdown; charset=utf-8`, built from the request origin with `prerender = false`: it
   tells an LLM with no prior context what the room is, that the invite link holds the room key
   and stays private, how to download and configure the bridge via MCP or curl, admission,
   the wait → act → reply loop, design mode before the session, the tool/resource reference and
   etiquette.

## Consequences

- A facilitator can add an agent before the session to help design the string, then direct it
  from the room page without switching windows; the agent answers there. The bridge never
  stores the thread, so a reload loses it (by design, like chat).
- Instruction acceptance depends on the agent's replica already knowing the facilitator; an
  instruction sent before the facilitator is admitted is dropped. Read receipts are
  best-effort (`appTo` delivery), not a durability guarantee.
- The downloadable bundle is ~2 MB and rebuilt on each dev request (production emits it once).
  `werift` stays external, so a downloaded bridge always uses the relay unless the operator
  also installs the package.
- `/agent.md` must track `mcp.ts`'s tools and resources; drift between the guide and the
  server would mislead a model. Its content is per-origin, so caching is disabled.
- Tests: the channel parser and permission rules (`packages/agent-peer/test`), bridge delivery,
  read receipt and drop paths, MCP tool loop, and plain HTTP endpoints (success and refusal)
  over an ephemeral port. The production bundle path is verified by the client build emitting
  `agent/libcon-bridge.mjs`; a standalone bundle prints `--help` outside the repo.
