# MCP bridge — an agent in the room

A Node process that joins a Liberating Conversations room as a visible, admitted **agent**
peer, and exposes the room to any MCP-capable agent (Claude Desktop, Claude Code, or your own
client) over stdio or streamable HTTP.

A facilitator directs the agent from the room page: instructions arrive through
`wait_for_instruction`, answers go back through `reply_to_facilitator`, and before the session
starts a builder draft can travel with the instruction so the agent can help design the LS
string. For a vanilla LLM harness, point the model at `<origin>/agent.md` (the origin-aware
guide) and `<origin>/agent/libcon-bridge.mjs` (the single-file bridge bundle).

The agent knocks, is admitted by the host, holds the capability scopes the host granted, is
badged in the room, appears in the activity log, and obeys the same rules as any peer:
`agents-excluded` steps keep their content away from it, a revoked scope takes effect on the
next command, and every action is a numbered event. Design and rationale:
[`docs/adr/0028-agent-capabilities-and-privacy.md`](../../docs/adr/0028-agent-capabilities-and-privacy.md);
the interface itself: [`spec/agent-interface/README.md`](../../spec/agent-interface/README.md).

## Run it

The published script is one self-contained Node 22 ESM file. Download it from any running
instance (its guide for an LLM harness is `<origin>/agent.md`):

```sh
curl -fsSL <origin>/agent/libcon-bridge.mjs -o libcon-bridge.mjs
node libcon-bridge.mjs '<invite-link>' --name Claude
```

The repository also runs TypeScript sources with no build step, so during development the
command is the source entry:

```sh
pnpm bridge '<invite-link>' --name Claude
```

That is stdio MCP (the default). Add `--relay` to stay on the relay, `--verbose` to print the
session trace to stderr, or `--http 7331` for HTTP on `127.0.0.1:7331`: the streamable MCP
endpoint at `POST /mcp` plus a plain JSON surface for curl (`GET /` lists it). The downloaded
bundle leaves `werift` external on purpose: its dynamic import fails outside the repo and the
bridge falls back to the relay.

An **agent-run** room (no human host) is `--host`: the bridge mints a room id and key, prints
the invite link to stderr, opens the room's Hub, admits the people who join, and carries the
state host role itself.

| Flag               | Meaning                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `--name <display>` | The name the room shows (default `Libcon Agent`).                                            |
| `--scope <list>`   | Comma-separated scopes to ask for (default `observe,contribute,organize,facilitate,design`). |
| `--host`           | Create the room and act as its state host; prints the invite link.                           |
| `--origin <url>`   | The instance origin for that link (default `http://localhost:5173`).                         |
| `--relay`          | Never negotiate WebRTC (the documented fallback).                                            |
| `--http <port>`    | MCP at `/mcp` plus plain curl HTTP on 127.0.0.1 instead of stdio.                            |
| `--verbose`, `-v`  | Print the bounded session trace (`libcon://trace`) to stderr.                                |

Logging goes to **stderr**: stdout is the MCP channel.

## Reference agent configuration

With the downloaded single-file bundle:

```sh
claude mcp add libcon -- node /absolute/path/to/libcon-bridge.mjs '<invite>' --name Claude
```

Or in any MCP client's `mcpServers` JSON:

```json
{
  "mcpServers": {
    "libcon": {
      "command": "node",
      "args": [
        "/absolute/path/to/libcon-bridge.mjs",
        "https://app.example/r/rXXXXXXXX#k=<43-character-key>",
        "--name",
        "Claude"
      ]
    }
  }
}
```

During development the same server runs from source:

```json
{
  "mcpServers": {
    "libcon": {
      "command": "node",
      "args": [
        "/absolute/path/to/liberating-conversations/scripts/run-node-ts.mjs",
        "/absolute/path/to/liberating-conversations/packages/mcp-bridge/src/cli.ts",
        "https://app.example/r/rXXXXXXXX#k=<43-character-key>",
        "--name",
        "Claude"
      ]
    }
  }
}
```

The invite link comes from the room page's "Invite link" line (the facilitator can open the
agent sheet after the session starts to copy it again); the host reads the agent's knock (name
`Claude`, `agent` badge, requested scopes) in the lobby and admits it.

## The facilitator ↔ agent channel

`@libcon/agent-peer`'s agent channel rides a sealed `app` topic named `agent`, addressed
peer-to-peer (never broadcast). The room page sends `agent-instruction { id, text, name, at,
draft? }` to an admitted agent; before the session starts `draft` carries the facilitator's
builder document. The bridge accepts an instruction only when the sender is a roster person who
holds `facilitate` (checked against its own replica). It queues the instruction and exposes:

- `wait_for_instruction { timeoutSeconds? }` — MCP tool (1–300 s, default 50). Event-driven:
  resolves at once with everything queued, or as soon as one instruction arrives, or with
  `{ instructions: [], hint }` at timeout. Each instruction is
  `{ id, from, fromName, text, at, draft? }`. An MCP logging notification (`logger: 'libcon'`)
  names the facilitator and the instruction. Once the facilitator removes the agent, the wait
  (pending or new) fails with an error saying so (HTTP 400), as does `reply_to_facilitator`.
- `reply_to_facilitator { text, inReplyTo? }` — sends `agent-reply { id, text, at, inReplyTo? }`
  to every person in the roster who holds `facilitate`, returning how many it reached.
- When instructions are delivered to the model, the bridge sends `agent-read { ids }` to those
  facilitators so the room page can mark them read.

The server itself also carries MCP `instructions` explaining the loop: read
`libcon://step`/`libcon://session`; before the session, read `libcon://catalog` and
`libcon://schema` and propose from the instruction's `draft` with `propose_string`; during the
session, `wait_for_instruction` → act → `reply_to_facilitator`; `ask_group` is room-visible
chat.

## Plain HTTP for curl (`--http`)

`--http 7331` binds `127.0.0.1` only. `/mcp` is unchanged; the same peer also serves a tiny
curl-friendly API whose handlers connect an in-process MCP client to a dedicated
`createMcpServer(peer)` over the SDK's `InMemoryTransport`, so tools and resources have one
implementation:

| Request                 | Response                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `GET /`                 | Plain-text usage of these endpoints.                                                          |
| `GET /resources/<name>` | JSON resource: `session`, `step`, `artifacts`, `activity`, `catalog`, `schema`, `trace`.      |
| `GET /tools`            | The tool list with input schemas (`{ tools: [...] }`).                                        |
| `POST /tools/<name>`    | JSON body is the arguments object. `200 { ok: true, result }`, or `4xx { ok: false, error }`. |

`wait_for_instruction` long-polls through the same client; its request timeout is 330 s, above
the 300 s maximum. Example:

```sh
curl -s http://127.0.0.1:7331/resources/step
curl -s -X POST http://127.0.0.1:7331/tools/wait_for_instruction \
  -H 'content-type: application/json' -d '{"timeoutSeconds":50}'
curl -s -X POST http://127.0.0.1:7331/tools/reply_to_facilitator \
  -H 'content-type: application/json' -d '{"text":"Done.","inReplyTo":"i1"}'
```

## Downloadable bridge and `/agent.md`

- `GET <origin>/agent/libcon-bridge.mjs` — single-file esbuild bundle of `cli.ts` (ESM,
  platform node, target node22, shebang preserved, `createRequire` banner, `werift` external).
  A Vite plugin (`apps/web/agent-bridge-plugin.ts`) serves it from middleware in `vite dev` and
  emits it as a client-build asset only in `vite build`, so the Cloudflare static assets serve
  it in production.
- `GET <origin>/agent.md` — `text/markdown; charset=utf-8`, built from `url.origin` with
  `prerender = false`. It explains the room, warns that the invite link holds the room key,
  gives the download command, MCP configuration and curl examples, admission, the working
  loop, design mode, the full tool/resource reference and etiquette, and links the agent skills.
- `GET <origin>/agent/skills/<skill>/<file>` — the repo's `.omp/skills/libcon-*` markdown
  (`libcon-design`, `libcon-facilitate` and their `reference/` files), bundled at build time
  with `<origin>` bound to the request origin, so an outside agent gets the same method as one
  working in this repo.

## The three reference runs (Phase 6 criteria 6.1a–c)

These are the externally-verified halves of the exit criteria. Each says what to ask the
agent, and what to watch for. Locally the same paths are covered by `e2e/agents.spec.ts`.

### (a) A human-hosted 1-2-4-All, the agent clusters the harvest

1. Create a room, invite the agent's bridge (above), admit it with
   `observe, contribute, organize` (untick the other scopes in the roster controls).
2. Admit two or three people, start 1-2-4-All, and advance to the All step.
3. Ask Claude: **"Read libcon://artifacts and cluster everyone's notes into three labelled
   themes with cluster_artifacts, then summarize the clusters in one sentence."**

Watch for: the agent badge in the roster, a `cluster_artifacts` tool call, the cluster labels
appearing on the All-step panel, and an "Claude organized notes" line in the activity log.

### (b) An agent-run kickoff string

1. Start the bridge with `--host --origin <your instance>`. It prints the invite link.
2. Open the link in two browsers, join, and wait: the bridge admits you itself.
3. Ask Claude: **"Start the 1-2-4-All structure with start_session, then drive every step with
   advance_step, giving each step 60 seconds with set_timer. Tell me when the closing summary
   is up."**

Watch for: the state host line naming Claude with an `agent` badge, every browser following
the steps, and the closing summary at the end. The agent never appears in a pair group.

### (c) Design mode: a proposal a human accepts

1. Create a room but do **not** start it. Invite the bridge and admit it with
   `observe, design`.
2. Ask Claude: **"Propose a two-structure string: 1-2-4-All, then 15% Solutions, titled
   'A first pass'. Use propose_string."**
3. In the room, read the diff against your draft, then click **Accept** and **Start**.

Watch for: the proposal panel with a per-line diff and the agent badge, the acceptance in the
activity log, and the started session running the proposed string.

## What the agent can see

Resources: `libcon://session` (redacted for an agent: agents-excluded values and the lobby are
left out), `libcon://step`, `libcon://artifacts`, `libcon://activity`, `libcon://catalog`,
`libcon://schema`, and `libcon://trace` (the bridge's own diagnostics).

Tools: `wait_for_instruction`, `reply_to_facilitator`, `post_note`, `cluster_artifacts`,
`tag_artifact`, `release`, `markDone`, `closeGate`, `flag_entry`, `summarize_step`,
`advance_step`, `set_timer`, `propose_string`, `accept_proposal`, `reject_proposal`,
`ask_group`, `start_session`, `admit_peer`, `deny_peer`, `grant`, `revoke`, `kick`.
Capability enforcement is the engine's: a refusal is a tool error whose text names why.

## Verification

```sh
pnpm vitest run packages/mcp-bridge packages/agent-peer   # unit + MCP over InMemoryTransport
pnpm test:e2e e2e/agents.spec.ts                          # the browser half (6.1a–d, 6.2)
pnpm test:spec-agent                                      # the spec-only agent (6.3)
```

The bundled script can also run without the repository: `node libcon-bridge.mjs --help` prints
its usage from any directory.
