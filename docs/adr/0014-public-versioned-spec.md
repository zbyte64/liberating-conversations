# 14. Public spec: versioned, MIT, generated from packages/protocol

## Context

Third-party agents and clients should not have to depend on the bridge or on reading our
source. A hand-written spec drifts from the implementation the moment either changes.

## Decision

Publish a **public, versioned spec** in `spec/`: protocol messages, structure and LS string
JSON Schemas, and the agent peer interface. The schemas are **generated from
`packages/protocol`**, so spec and code cannot drift. The spec is MIT licensed.

## Consequences

- `packages/protocol` contributions must be offered under MIT as well as CC BY-SA 4.0.
- Versioning is semver: minor versions are additive, major versions are breaking; peers
  negotiate minor versions and refuse major mismatches with a clear message.
- The spec is served on every instance (Phase 10) and comes with a conformance suite third
  parties can run.
