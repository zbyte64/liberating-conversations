/**
 * `@libcon/mcp-bridge` — a Node peer that joins a Liberating Conversations room as a visible,
 * admitted agent, and an MCP server that exposes the room to any MCP-capable agent (Phase 6).
 *
 * - `peer.ts` — the peer itself: relay participant or room host, the flow session, the knock.
 * - `invite.ts` — parsing and minting invite links.
 * - `webrtc.ts` — the werift adapter (ADR 0027), loaded only when a direct path is attempted.
 * - `mcp.ts` — resources and tools over the peer.
 * - `http.ts` — the `--http` listener: streamable MCP at `/mcp` plus curl endpoints.
 * - `cli.ts` — the stdio/HTTP entry point (`pnpm bridge`).
 */
export {
  BridgePeer,
  hostAdmissionFor,
  type BridgePeerOptions,
  type CommandOutcome,
  type QueuedInstruction,
} from './peer.js';
export { serveHttp, type BridgeHttpServer } from './http.js';
export {
  bridgeInviteUrl,
  parseBridgeInvite,
  personalInviteUrl,
  startHostRoom,
  type BridgeInvite,
  type HostedRoom,
} from './invite.js';
export {
  adaptWerift,
  loadWeriftFactory,
  weriftWebRtcFactory,
  type WeriftModule,
} from './webrtc.js';
export { createMcpServer } from './mcp.js';
export { connectInProcess } from './client.js';
export { onTrace, trace, traceTail, type TraceEntry } from '@libcon/agent-peer';
