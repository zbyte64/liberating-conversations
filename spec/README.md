# Liberating Conversations — public spec

This directory is the **public, versioned spec** for Liberating Conversations: the wire
protocol, the structure and LS-string JSON Schemas, and the agent peer interface. It is
licensed **MIT** (`LICENSE`), so anyone can use it to build clients, agents, or bridges
against any instance.

> **Status:** draft. Current version [`0.4.0-draft`](VERSION) — a 0.x draft (see
> [`CHANGELOG.md`](CHANGELOG.md)). Nothing here is frozen until the spec reaches 1.0
> (ROADMAP Phase 10).

## What lives here

| Path                                   | Contents                                                                                           | Filled in                             |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------- |
| [`protocol/`](protocol/)               | Wire protocol: envelope, message types, encryption, sequencing                                     | Phase 1                               |
| [`schemas/`](schemas/)                 | JSON Schemas for structure definitions and LS strings — generated from `packages/structures`       | Phase 2 (Phase 3 vocabulary included) |
| [`agent-interface/`](agent-interface/) | The raw peer protocol and the MCP surface an agent uses                                            | Phase 6 (0.2)                         |
| [`boards.md`](boards.md)               | SVG board markup contract: zones, axes, `data-text`, theme properties, sandbox, limits, generators | Phase 10 (ADR 0040)                   |
| [`conformance/`](conformance/)         | Fixtures and checks third parties run to prove compatibility                                       | Phase 10 (agent check in 0.2)         |

### Schemas (Phase 2)

Every document under `schemas/` and `protocol/schemas/` is **generated**, never hand-edited,
from the same Zod definitions the code validates against. `pnpm generate:schemas` writes
them; `pnpm test` regenerates them in memory and fails when the committed copies are stale,
so this directory cannot describe a structure format the engine does not accept.

| Document                                                                     | Source                                 | What it describes                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`schemas/structure.schema.json`](schemas/structure.schema.json)             | `packages/structures/src/schema.ts`    | One Liberating Structure as data: metadata, invitation, attribution (with the canonical https page for library ids from another source; optional for our own patterns and custom `x-` structures), and ordered steps with their grouping rule, duration, prompts, artifacts and carry-over rules. |
| [`schemas/string.schema.json`](schemas/string.schema.json)                   | `packages/structures/src/string.ts`    | An **LS string**: an ordered list of structures with the carry-over mappings between them.                                                                                                                                                                                                        |
| [`schemas/expanded-string.schema.json`](schemas/expanded-string.schema.json) | `packages/structures/src/string.ts`    | The same string with its structure definitions inlined, for export/import without depending on a particular library version.                                                                                                                                                                      |
| [`schemas/structure-plan.schema.json`](schemas/structure-plan.schema.json)   | `packages/protocol/src/plan.ts`        | A resolved structure plan a host runs: the summary, boards and steps a client sends in `start`, `proposeString`, `changeNext` and `proposeProcessChange`.                                                                                                                                         |
| [`schemas/ledger.schema.json`](schemas/ledger.schema.json)                   | `packages/structures/src/ledger.ts`    | A room **ledger** file: the side-board entries their authors kept and the open commitments, carried from one run or room to the next (ADR 0046).                                                                                                                                                  |
| [`schemas/room-rule.schema.json`](schemas/room-rule.schema.json)             | `packages/protocol/src/room-rules.ts`  | One **room rule** (ADR 0063): the group’s own text and the deterministic check a state host runs — nine closed kinds, no regular expressions.                                                                                                                                                     |
| [`schemas/charter.schema.json`](schemas/charter.schema.json)                 | `packages/protocol/src/charter.ts`     | One **charter field** (ADR 0071): a closed field (`aim`, `visibility`, `joinRule`, `size`, `identity`, `agents`, `languages`, `nudges`, `oneSeatPerModel`) and its value, the working group’s founding decision by consent.                                                                       |
| [`protocol/schemas/`](protocol/schemas/)                                     | `packages/protocol/src/json-schema.ts` | The wire envelope, plaintext message bodies and the validated `flow-command` `Command` payload (Phase 1).                                                                                                                                                                                         |

Grouping rules a structure may declare, exactly as the schema spells them: `solo`, `pairs`,
`groupsOf` (`min`/`max`), `merge` (`size`, optional `max` — the 1-2-4 move), `rotatePairs`
(`rotating`, `avoidRounds`) and `all`. The engine's interpreter also understands two rules no
shipped definition uses yet (`exact` and `callout`); they are part of the engine's plan
vocabulary but **not** of the published schema, so a definition may not declare them. An
agent that can read these documents can design and validate a structure without importing any
application code.

Phase 3 adds the vocabulary the four shipped structures need, all described by these same
schemas: the artifact kinds `notes`, `list`, `votes` and `commitment` (with their scope and
carry rules), the optional per-step timer policy, a structure's optional summary screen, and
the per-use `invitation`/`prompt`/`durationMs` a string entry may set. The engine reads all
of it from the plans a session carries, which is why a new structure is a definition file and
nothing else — `packages/engine/test/fixture-structure.test.ts` runs a fifth structure that
these schemas describe but `packages/structures` does not list.

The structures published here are **1-2-4-All**, **Impromptu Networking**, **What, So What,
Now What?** and **15% Solutions** (plus the small "Next Step" follow-up a string can use
between two of them), each described in our own words under CC BY-SA 4.0, with attribution
to Henri Lipmanowicz and Keith McCandless and a link to its canonical page. See `../NOTICE`
and `../docs/CONTENT_GUIDELINE.md`.

Phase 6 (0.2) fills [`agent-interface/`](agent-interface/): the capability scopes, the
knock fields an agent uses, agents-excluded semantics, the encrypted envelope written out,
and the MCP resources/tools. [`conformance/`](conformance/) now holds the spec-only agent
check (a peer implemented from that document) for Phase 6 criterion 6.3; the full suite is
still Phase 10. Adding files is an additive (minor) change.

## Versioning policy

The spec follows **semantic versioning**, independent of the application version:

- **Minor versions are additive.** New optional fields, new message types, new structure
  fields with defaults. A peer that implements 0.4 can talk to a 0.5 peer: unknown optional
  fields are ignored, and unknown message types are ignored or answered with an error
  rather than treated as fatal.
- **Major versions are breaking.** Removing or renaming fields, changing field types,
  changing required-ness, changing encryption or sequencing semantics.
- **Patch versions** only fix errors in the document (typos, clarifications) without any
  behavioural change.

Peers negotiate versions in the envelope: a minor mismatch is accepted, a major mismatch is
**refused with a clear message**. That behaviour is itself part of the spec.

## Generating the schemas

The JSON Schemas are generated from `packages/protocol` — never hand-edited — so the spec
and the code cannot drift. That is why contributions to `packages/protocol` and to this
directory are offered under **both MIT and CC BY-SA 4.0** (see `../CONTRIBUTING.md`).

## Conformance

Everything in this spec is implemented by the reference client and the MCP bridge, and both
must pass the conformance suite once it exists. Until then, this directory records intent,
not guarantees.

## Licensing

MIT — see [`LICENSE`](LICENSE). The application code outside this directory is CC BY-SA
4.0 (the MCP bridge in `packages/mcp-bridge` stays GPLv3); see the repository root
`LICENSE` and `NOTICE`.
