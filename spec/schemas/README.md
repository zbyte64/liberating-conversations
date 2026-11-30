# Structure and LS-string schemas (Phase 2)

JSON Schemas for Liberating Structure definitions and LS strings, published as draft
2020-12 documents. **Generated** from `packages/structures` by `pnpm generate:schemas` —
do not hand-edit the `*.schema.json` files in this directory. `pnpm test` regenerates them
in memory and fails when the committed copies are stale.

Contents:

- `structure.schema.json` — one structure: id, title, summary, invitation, attribution
  (authors, the canonical `https://` page, our own note) and ordered steps. Each step has a
  grouping rule (`solo`, `pairs`, `groupsOf`, `merge`, `rotatePairs`, `all`), a duration and
  round count, a prompt, optional timer flags (pausable/extendable/skippable), the artifacts
  it collects (id, kind, scope, how they carry into later steps) and who may see them.
- `string.schema.json` — an **LS string**: id, title, summary, the session-wide invitation and
  an ordered list of structures, each with its carry-over mappings from the structures before
  it.
- `expanded-string.schema.json` — a string with its structure definitions inlined, which is
  how a string travels to a client that may not have the same library version.

Not published yet: a session-state snapshot schema (the engine's state is internal and
changes as the roadmap progresses; it will be published when Phase 8 freezes spec 1.0).

Versioning: additive fields are minor, breaking changes are major (see `../README.md`).
