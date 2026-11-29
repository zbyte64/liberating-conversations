# 6. Host delegation: host-only duties are capabilities

## Context

The host owns admission, capability grants, kick and session settings. Some groups want an
agent to take those duties for a while, and the host must be able to take them back.

## Decision

Host-only actions are **capabilities like any other** (`host:admit`, `host:grant`,
`host:kick`, `host:settings`). The host may delegate any of them, individually or all at
once, and revoke them at any time. A delegate can never grant what it does not hold, change
its own scope, or act against the host.

## Consequences

- Delegation and revocation reuse the normal capability machinery; no special-case code.
- Every delegated action is announced to all participants and recorded in a visible
  activity log.
- The engine's permission tests must cover self-escalation and actions against the host
  (Phase 2 and Phase 6 exit criteria).
