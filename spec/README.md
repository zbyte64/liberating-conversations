# Liberating Conversations — public spec

This directory is the **public, versioned spec** for Liberating Conversations: the wire
protocol, the structure and LS-string JSON Schemas, and the agent peer interface. It is
licensed **MIT** (`LICENSE`), so anyone can use it to build clients, agents, or bridges
against any instance.

> **Status:** draft. Current version [`0.1.0-draft`](VERSION) — a 0.x draft. Nothing here
> is frozen until the spec reaches 1.0 (ROADMAP Phase 8).

## What lives here

| Path                                   | Contents                                                                                                  | Filled in |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------- |
| [`protocol/`](protocol/)               | Wire protocol: envelope, message types, encryption, sequencing                                            | Phase 1   |
| [`schemas/`](schemas/)                 | JSON Schemas for structure definitions, LS strings and session state — generated from `packages/protocol` | Phase 2–3 |
| [`agent-interface/`](agent-interface/) | The MCP surface and the raw peer protocol an agent uses                                                   | Phase 6   |
| [`conformance/`](conformance/)         | Fixtures and checks third parties run to prove compatibility                                              | Phase 8   |

Every directory currently holds a `README.md` placeholder describing what will go there.
Adding files is an additive (minor) change; there is no content yet to break.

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
directory are offered under **both MIT and GPLv3** (see `../CONTRIBUTING.md`).

## Conformance

Everything in this spec is implemented by the reference client and the MCP bridge, and both
must pass the conformance suite once it exists. Until then, this directory records intent,
not guarantees.

## Licensing

MIT — see [`LICENSE`](LICENSE). The application code outside this directory is GPLv3; see
the repository root `LICENSE` and `NOTICE`.
