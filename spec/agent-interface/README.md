# Agent peer interface (draft — Phase 6)

How an agent participates. Two layers:

1. **Raw peer protocol** — an agent is a peer like any other: it joins over the transport,
   knocks in the lobby with an agent flag and a requested capability scope, and exchanges
   protocol messages. Documented so agents can be built without our bridge.
2. **MCP surface** — the `packages/mcp-bridge` server exposes, over stdio and streamable
   HTTP:
   - resources: session state, current step, artifacts, structure catalog and schema
   - tools: `post_note`, `cluster_artifacts`, `summarize_step`, `advance_step`,
     `set_timer`, `propose_string`, `ask_group`
   - notifications: step changes

Capability scopes: `observe`, `contribute`, `organize`, `facilitate`, `design`, and the
host-only duties `host:admit`, `host:grant`, `host:kick`, `host:settings` that the host may
delegate and revoke. Every delegated action is visible to all participants.
