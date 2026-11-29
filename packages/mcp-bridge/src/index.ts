/**
 * `@libcon/mcp-bridge` — Node CLI/MCP server that joins a room as a peer and exposes
 * room tools to any MCP-capable agent.
 *
 * Phase 0 placeholder. Phase 6 adds the WebRTC peer, lobby knock with an agent flag,
 * the MCP server over stdio/HTTP and capability scopes.
 */

/** Capability scopes an agent can be granted at admission. */
export type Capability = 'observe' | 'contribute' | 'organize' | 'facilitate' | 'design';

/** Placeholder status reported by the bridge package skeleton. */
export const MCP_BRIDGE_STATUS = 'skeleton' as const;
