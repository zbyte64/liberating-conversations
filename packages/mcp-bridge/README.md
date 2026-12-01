# MCP bridge — an agent in the room

A Node process that joins a Liberating Conversations room as a visible, admitted **agent**
peer, and exposes the room to any MCP-capable agent (Claude Desktop, Claude Code, or your own
client) over stdio or streamable HTTP.

The agent knocks, is admitted by the host, holds the capability scopes the host granted, is
badged in the room, appears in the activity log, and obeys the same rules as any peer:
`agents-excluded` steps keep their content away from it, a revoked scope takes effect on the
next command, and every action is a numbered event. Design and rationale:
[`docs/adr/0028-agent-capabilities-and-privacy.md`](../../docs/adr/0028-agent-capabilities-and-privacy.md);
the interface itself: [`spec/agent-interface/README.md`](../../spec/agent-interface/README.md).

## Run it

The repository runs TypeScript sources with no build step, so the command is the source entry:

```sh
pnpm bridge '<invite-link>' --name Claude
```

That is stdio MCP (the default). Add `--relay` to stay on the relay, `--verbose` to print the
session trace to stderr, or `--http 7331` for a streamable-HTTP endpoint on
`127.0.0.1:7331` (`POST /mcp`).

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
| `--http <port>`    | MCP over streamable HTTP on 127.0.0.1 instead of stdio.                                      |
| `--verbose`, `-v`  | Print the bounded session trace (`libcon://trace`) to stderr.                                |

Logging goes to **stderr**: stdout is the MCP channel.

## Reference agent configuration

Claude Desktop (`claude_desktop_config.json`) or Claude Code (`.mcp.json`):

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

The invite link comes from the room page's "Invite link" line; the host reads the agent's knock
(name `Claude`, `agent` badge, requested scopes) in the lobby and admits it.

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

Tools: `post_note`, `cluster_artifacts`, `tag_artifact`, `summarize_step`, `advance_step`,
`set_timer`, `propose_string`, `accept_proposal`, `reject_proposal`, `ask_group`,
`start_session`, `admit_peer`, `deny_peer`, `grant`, `revoke`, `kick`. Capability enforcement
is the engine's: a refusal is a tool error whose text names the reason.

## Verification

```sh
pnpm vitest run packages/mcp-bridge packages/agent-peer   # unit + MCP over InMemoryTransport
pnpm test:e2e e2e/agents.spec.ts                          # the browser half (6.1a–d, 6.2)
pnpm test:spec-agent                                      # the spec-only agent (6.3)
```
