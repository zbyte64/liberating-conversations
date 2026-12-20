# Structure and LS-string schemas (Phase 2; the Phase 3 vocabulary is included)

JSON Schemas for Liberating Structure definitions and LS strings, published as draft
2020-12 documents. **Generated** from `packages/structures` by `pnpm generate:schemas` —
do not hand-edit the `*.schema.json` files in this directory. `pnpm test` regenerates them
in memory and fails when the committed copies are stale.

Contents:

- `structure.schema.json` — one structure: id, title, summary, invitation, attribution
  (authors, the canonical `https://` page, our own note), the optional summary screen shown
  between this structure and the next (`title`, `prompt` with `{structure}`/`{next}`), and
  ordered steps. Each step has a grouping rule (`solo`, `pairs`, `groupsOf`, `merge`,
  `rotatePairs`, `exact`, `callout`, `all`, `fold`, `stations`), a duration and round count, a prompt, optional
  timer flags (pausable/extendable/skippable), the artifacts it collects (id, kind, scope,
  how they carry into later steps) and who may see them. The artifact kinds Phase 3 collects
  are `notes` (sticky notes), `list` (short lists, `ordered`/`maxLength`), `votes` (dot
  voting, `allocation`/`maxPerEntry`) and `commitment` ("my next step", `basedOn`).
- `string.schema.json` — an **LS string**: id, title, summary, the session-wide invitation and
  an ordered list of structures, each with its carry-over mappings from the structures before
  it. Phase 3 adds three optional per-use fields to an entry, all owned by the builder and
  absent from an untouched entry: `invitation` and `prompt` (overrides of the structure's own
  wording for this use) and `durationMs` (a **scale** of every step duration in tenths of a
  percent — `1000` is the definition unchanged, `1500` is half again as long).
- `expanded-string.schema.json` — a string with its structure definitions inlined, which is
  how a string travels to a client that may not have the same library version.
- `structure-plan.schema.json` — a resolved structure plan a host runs: the summary, boards and
  steps a client sends in `start`, `proposeString` and `changeNext`.

Custom structure definitions travel inline in a string's optional `structures` list (at most
six). Their ids start with `x-`, which no library id may use; for those ids
`attribution.authors` is free text and `attribution.url` is optional. A library id always names
the shipped library and its canonical `https://` page.

Not published yet: a session-state snapshot schema (the engine's state is internal and
changes as the roadmap progresses; it will be published when Phase 10 freezes spec 1.0).

Versioning: additive fields are minor, breaking changes are major (see `../README.md`).
