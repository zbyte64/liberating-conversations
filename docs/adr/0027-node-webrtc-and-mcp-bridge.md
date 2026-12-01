# 20. Node WebRTC and the MCP bridge

## Context

Phase 6 puts an agent in the room as a visible, admitted peer (ADR 0008: LLM agents are
external peers through a local MCP bridge). The bridge is a Node process, so it needs the same
two transports a browser has: the relay (WebSocket to the signaling Worker) and, when the room
negotiates it, WebRTC data channels to the state host.

Node has no built-in WebRTC. Three candidates were considered:

- **werift** — pure TypeScript, MIT, a WHATWG-shaped `RTCPeerConnection` with data channels,
  ICE and DTLS in-process; no native build step.
- **node-datachannel** — a libdatachannel binding with prebuilt binaries per platform, a
  non-WHATWG API, and a `pnpm` build-approval entry for its native artifact.
- **relay only** — the bridge never negotiates WebRTC; everything travels over the relay.

The transport layer already injects its WebRTC stack (`WebRtcFactory`/`RtcConnection` in
`packages/transport/src/webrtc.ts`), so a new stack is an adapter, not a redesign.

## Decision

**werift**, behind `packages/mcp-bridge/src/webrtc.ts`. The adapter maps werift's peer
connection onto the transport's `RtcConnection` and its data channels onto `SocketLike`
(werift reports `readyState` as a string and publishes messages through `onMessage`; the
wrapper presents the numeric state and `addEventListener` the transport reads). werift is
loaded dynamically, so a relay-only run never loads a WebRTC stack.

The spike (`packages/mcp-bridge/test/webrtc-spike.test.ts`) is the evidence: two werift ends in
one process, no STUN, host candidates only, negotiate and exchange a message over a data
channel in roughly a third of a second. Three findings from the spike are recorded here
because they are easy to get wrong again:

1. werift publishes the **bare** candidate and the **bare** channel to its subscribers, not
   the browser's `{ candidate }` / `{ channel }` event wrappers.
2. Its data channel's `readyState` is a string; the transport compares against `1`.
3. Bundling werift into an ESM script needs a real `require` in scope (its DNS stack is
   CommonJS); `scripts/run-node-ts.mjs` and `scripts/esbuild-import.mjs` add a
   `createRequire` banner for it.

If a future werift release breaks the adapter, the fallback is unchanged and cheap: the bridge
runs relay-only (`webrtc: null`, `--relay`), which every room already supports. The relay path
is what the e2e suite and the conformance agent use, so it is exercised on every run.

## Consequences

- One adapter file, no native dependency, no per-platform artifacts; the bridge installs on
  any Node 22 host.
- The bridge is not limited to the relay: an agent peer can take a data channel to the state
  host like a browser, so it receives the same sealed `app` bodies over the same wire.
- werift is a bundled dependency with a CommonJS island; the script bundlers carry the
  `require` shim, and `packages/mcp-bridge` is the only place that imports it.
- A relay-only deployment is the documented fallback and needs no code change (`--relay`).