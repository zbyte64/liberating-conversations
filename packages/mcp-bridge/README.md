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

**Headless (experimental).** `--headless` holds the room in-process as its state host and room
owner, with **no relay connection** and no peers: it implies `--host`, is incompatible with an
invite link and `--relay`, and the flow transport is a no-op with empty presence. It holds every
capability, including `relay`; `invite_member` returns `link: null` (no relay serves the room),
and the personal `code` is how people reach the round through the steward's Artifact page. A
room id and key are still minted only to build personal links. Follow the `libcon-steward`
skill.

| Flag                 | Meaning                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--name <display>`   | The name the room shows (default `Libcon Agent`).                                                                                                              |
| `--scope <list>`     | Comma-separated scopes to ask for (default `observe,contribute,organize,facilitate,design`).                                                                   |
| `--host`             | Create the room and act as its state host; prints the invite link.                                                                                             |
| `--headless`         | Experimental: hold the room in-process, no relay (implies `--host`).                                                                                           |
| `--facilitator-only` | With `--host`: keep the host duties, `observe` and `design` but never `contribute`, so the bridge runs the process and never counts in a tally, gate or group. |
| `--origin <url>`     | The instance origin for that link (default `http://localhost:5173`).                                                                                           |
| `--relay`            | Never negotiate WebRTC (the documented fallback).                                                                                                              |
| `--http <port>`      | MCP at `/mcp` plus plain curl HTTP on 127.0.0.1 instead of stdio.                                                                                              |
| `--state <path>`     | Keep the host/headless state in a sealed file and resume the same room after a restart.                                                                        |
| `--key-file <path>`  | Room key file for `--state` (default: `<state>.key`, created exclusively with mode 0600).                                                                      |
| `--verbose`, `-v`    | Print the bounded session trace (`libcon://trace`) to stderr; hourly and shutdown usage line.                                                                  |

Logging goes to **stderr**: stdout is the MCP channel.

## Durable host state (`--state`)

`--state <path>` works only with `--host` or `--headless` (an invite link or guest mode is
refused, exit 2). The room key is kept in a separate file, `--key-file <path>` (default
`<state>.key`), written on the first run with mode 0600, created exclusively, and never
overwritten. The state file itself is JSON with only its envelope in plaintext:

```json
{
  "format": "libcon.bridge-state",
  "version": 1,
  "roomId": "…",
  "mode": "host",
  "savedAt": 0,
  "seq": 2,
  "sealed": { "iv": "…", "epoch": 1, "ct": "…" }
}
```

`sealed` is AES-GCM ciphertext of `{ snapshot, events }` (the committed state snapshot plus up
to 500 trailing events), sealed under a key derived from the room key with
`libcon.bridge-state|<roomId>` as additional authenticated data. Nothing about the session
(notes, names, artifacts) is readable in the file. The key file is what protects the state: a
missing or wrong key, or a tampered state file, is a clear refusal (exit 2) naming the file.

Every committed change is saved after a short debounce (≤ 1 s, one write in flight and newer
changes coalesced); the file is written atomically (`<path>.tmp`, fsync, rename). SIGINT and
SIGTERM wait for the final save before exiting. A failed write is logged to stderr and retried
on the next change; it never takes the room down.

On **first run** the bridge mints the room as usual and writes the key file, then the state
file. On **restart** it reads the room id from the state file and the key from the key file,
reopens the **same room id with the same key**, and resumes as state host and room owner with
host capabilities: its previous member identity is moved to the new socket (one bridge member
on the roster, not two) and the previous state and event log continue. Members return through
their seats as after a browser host reload, and can keep posting. `--headless` resumes the same
way with no relay. A member bridge whose relay socket drops also resumes the host state on the
new socket, re-admits the members that stayed in the room, keeps the log, and saves after the
reconnect.

## Usage counters and the long-room experiment

The bridge counts every relay frame and UTF-8 byte in and out on its sockets, plus reconnects
and saves. The MCP resource `libcon://usage` (and `GET /resources/usage` on `--http`) returns:

```json
{
  "since": 0,
  "framesIn": 0,
  "framesOut": 0,
  "bytesIn": 0,
  "bytesOut": 0,
  "reconnects": 0,
  "saves": 0,
  "estimatedRequests": 0
}
```

`estimatedRequests = connects + ceil(framesOut / 20)`: the relay bills Durable Object WebSocket
messages **in** to the room at 20:1 (a connect counts as one request), while messages the relay
sends out are free. Frames the bridge sends are the relay's incoming messages; frames the relay
sends are free on that leg. Leg heartbeat pings that the relay auto-answers may or may not be
counted by the relay's billing — the bridge counts them as frames out, so treat that small
difference as unknown. `--verbose` prints a one-line usage summary every hour and at shutdown.

To run the long-room experiment, start a headless or hosted bridge with `--state`, let it sit
idle (no conversation) and read `libcon://usage` or `/resources/usage` after a day: the
expected idle cost is one connect plus the leg heartbeat pings, which stays under 1,000
estimated requests per day against the catalog's free-tier estimate (1,000,000 Durable Object
WebSocket messages in/out per day). Compare the measured `estimatedRequests` with the catalog
estimate and the `framesIn`/`framesOut` ratio; a busy room's cost is dominated by relayed
frames, not by connecting.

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

| Request                 | Response                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /`                 | Plain-text usage of these endpoints.                                                                                   |
| `GET /resources/<name>` | JSON resource: `session`, `step`, `contract`, `artifacts`, `board`, `activity`, `catalog`, `schema`, `trace`, `usage`. |
| `GET /tools`            | The tool list with input schemas (`{ tools: [...] }`).                                                                 |
| `POST /tools/<name>`    | JSON body is the arguments object. `200 { ok: true, result }`, or `4xx { ok: false, error }`.                          |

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
  (`libcon-design`, `libcon-facilitate`, `libcon-steward` and their reference files), bundled
  at build time with `<origin>` bound to the request origin, so an outside agent gets the same
  method as one working in this repo.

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
left out), `libcon://step` (inside a cohort span the agent gets the overview: `cohort` lists
every node with state and counts, never content), `libcon://contract` (the current step
contract or the viewer's cohort node: ask, re-entry, cost, visibility, tempo, gate and inputs,
with no presentation; agents-excluded steps keep the ask but empty `over` lists),
`libcon://artifacts`, `libcon://board` (the current step’s SVG board markup and declared
zones and axes), `libcon://activity`, `libcon://progress`, `libcon://catalog`,
`libcon://schema`, `libcon://tally` (the revealed dots and choices per card, most first, with
the newest earlier entry under `earlier` and the ones before it named in `older`, each read with
`structureId`), and `libcon://trace` (the bridge's own diagnostics).
`read_resource { name }` returns any of these as compact JSON for clients that cannot read
resources; it filters and pages `artifacts` and never cuts a document mid-text.

Tools: `wait_for_instruction`, `reply_to_facilitator`, `post_note` (returns the new card's
`noteId`; takes `zone`), `delete_note`, `choose_many` (agent assembly only), `vote`, `choose`,
`place_card`, `place_in_zone`, `generate_board`, `invite_member`, `member_for_code`, `cluster_artifacts`, `tag_artifact`,
`release`, `markDone`, `closeGate` (`{ nodeId?, stepId? }` closes an async gate or one open
`cohort node), `flag_entry`, `summarize_step`, `advance_step`, `change_next`, `set_timer`,
`propose_string`, `accept_proposal`, `reject_proposal`, `ask_group`, `start_session`,
`admit_peer`, `deny_peer`, `grant`, `revoke`, `kick`. `post_note`and`markDone`take an
optional`onBehalfOf`(member peer id, mapped to`relayFor`); `vote`, `choose`and`place_card`require it, because an agent never casts its own ballot.`onBehalfOf`is proxy authorship
requiring`relay`, stored owned by the member with `relayedBy`, refused on `agents-excluded`steps for an agent. Their descriptions state the rule: relay
verbatim, no paraphrase or summarising, and never answer for someone who did not answer.`invite_member { name }`mints a member secret and returns`{ peer, name, code, link }`
(`host:admit`; `link`is null in headless mode);`member_for_code { code }`binds a pasted code
to`{ peer, name }`by`seatHash(code)` or returns an error. Capability enforcement is the
engine's: a refusal is a tool error whose text names why.

## Verification

```sh
pnpm vitest run packages/mcp-bridge packages/agent-peer   # unit + MCP over InMemoryTransport
pnpm test:e2e e2e/agents.spec.ts                          # the browser half (6.1a–d, 6.2)
pnpm test:spec-agent                                      # the spec-only agent (6.3)
```

The bundled script can also run without the repository: `node libcon-bridge.mjs --help` prints
its usage from any directory.

## Group keys in a key group (ADR 0069)

In a group whose charter sets `identity: 'keys'`, the agent needs its own per-group key too.
The bridge keeps a 32-byte device seed as `identitySeed` in its 0600 `--state` file (or, without
`--state`, for this process only) and signs the state host's challenge with the resulting
Ed25519 `did:key`. The seed is not the room key and never leaves the bridge's own device file.
