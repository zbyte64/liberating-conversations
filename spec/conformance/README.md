# Conformance

A suite third parties run to prove that a client, agent or bridge is compatible with this
spec, plus the fixtures the reference implementation is tested against.

**Available now (spec 0.2, Phase 6): the spec-only agent.**

- [`agent/spec-agent.mjs`](agent/spec-agent.mjs) implements the peer from
  [`../agent-interface/README.md`](../agent-interface/README.md) and the protocol document
  alone: invite parsing, the relay frames, HKDF/AES-GCM with the documented info and AAD, the
  transport and flow knocks, a snapshot request, and one contribution on a step shared with
  everybody. It imports **only `node:crypto`**; a guard test fails the suite if that changes.
- [`agent/run.mjs`](agent/run.mjs) is the harness: it starts the signaling Worker in workerd,
  plays the reference host from the workspace packages, admits the agent, runs 1-2-4-All to
  its All step, and asserts the note arrived. `pnpm test:spec-agent`.
- [`agent/imports.test.ts`](agent/imports.test.ts) is the guard.

If the agent needed an import from `packages/`, the spec would not be implementable on its own
— which is the property this check exists to keep true.

**Still to come (Phase 10): the full suite.**

- `fixtures/` — golden messages and schema-valid/invalid documents for each version.
- `checks.md` — the numbered expectations: version negotiation, envelope validation,
  encryption round-trips, lobby admission, capability enforcement, structure validation.
- A runnable entry point that takes a peer endpoint and reports pass/fail per check.

Milestone: the reference client, the MCP bridge and a test agent written only from this
spec all pass at spec 1.0.
