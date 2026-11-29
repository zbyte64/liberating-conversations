# Conformance (draft — Phase 8)

A suite third parties run to prove that a client, agent or bridge is compatible with this
spec, plus the fixtures the reference implementation is tested against.

Planned contents:

- `fixtures/` — golden messages and schema-valid/invalid documents for each version.
- `checks.md` — the numbered expectations: version negotiation, envelope validation,
  encryption round-trips, lobby admission, capability enforcement, structure validation.
- A runnable entry point (Node) that takes a peer endpoint and reports pass/fail per check.

Milestone: the reference client, the MCP bridge and a test agent written only from this
spec all pass at spec 1.0.
