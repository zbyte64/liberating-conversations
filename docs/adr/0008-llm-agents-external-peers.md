# 8. LLM agents: external peers through a local MCP bridge

## Context

Agents can facilitate, organize and connect a conversation, but hosting inference would
mean API keys, cost and data flows we do not control, and would break the free-tier promise.

## Decision

The app ships **no LLM keys and no inference**. Agents join as ordinary peers through a
local **MCP bridge** (`packages/mcp-bridge`, a Node CLI) that exposes room tools over MCP.
Whoever runs the bridge chooses and pays for the model.

## Consequences

- Agent cost and model choice belong to the participant running the bridge.
- The bridge is a WebRTC peer like any other; the privacy model does not change for agents.
- Agents must be visible: a badge in the roster, capability scopes, and an instant kick.
- Third parties can build agents straight from the published peer spec, without the bridge.
