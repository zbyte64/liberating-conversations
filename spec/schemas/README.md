# Schemas (draft — Phase 2–3)

JSON Schemas for `structure`, `string` (an LS string), and the session state snapshot.
**Generated** from `packages/protocol` — do not hand-edit files in this directory once the
generator lands.

Planned contents:

- `structure.schema.json` — metadata, invitation prompt, ordered steps, grouping rules
  (`solo`, `pairs`, `groupsOf`, `merge`, `rotatePairs`, `all`), durations, prompts,
  artifacts, carry-over rules.
- `string.schema.json` — an ordered list of structures with carry-over mappings.
- `state.schema.json` — roster, roles, current structure/step, groups, timers, artifacts,
  monotonic `seq`.

Versioning: additive fields are minor, breaking changes are major (see `../README.md`).
