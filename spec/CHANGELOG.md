# Spec changelog

Versions are semantic (see [`README.md`](README.md)): minor versions add optional fields and
message types, major versions break. The current version is in [`VERSION`](VERSION).

## 0.2.0-draft — Phase 6 (agents)

Additive. A 0.1 peer keeps interoperating: the new fields are optional, the new commands and
events ride the existing `flow-command`/`flow-event` bodies, and an unknown scope or message
type is ignored.

- **Capability scopes.** The nine names every member's `capabilities` uses: `observe`,
  `contribute`, `organize`, `facilitate`, `design`, `host:admit`, `host:grant`, `host:kick`,
  `host:settings`. `postNote` and `vote` now require `contribute`; `facilitate` gates the
  session commands it always did.
- **Admission defaults.** A person's knock that asks for nothing is admitted with `observe,
  contribute, organize, design`: `facilitate` is granted by the host when it delegates the
  flow. A scopeless agent knock is still admitted with `observe, contribute`.
- **Kicks.** A knock carries `agent` (boolean, default `false`), `kind` (`browser`, `node`,
  `bridge`) and `name`; a flow knock carries the same three plus `requested`.
- **Agent interface.** [`agent-interface/README.md`](agent-interface/README.md) now specifies
  the raw peer protocol an agent implements and the MCP surface the reference bridge serves.
- **Rate limits.** The state host enforces 30 commands at once, 5 per second, per peer. The
  state host's own peer bypasses the bucket (a facilitator's own clicks are never refused).
- **Encryption, written out.** §5 of the protocol document gives the exact HKDF info string and
  AAD format, so an implementation needs no code import.
- **Commands/events.** `cluster`, `tag`, `proposeString`, `acceptProposal`, `rejectProposal`;
  `artifactsClustered`, `artifactTagged`, `stringProposed`, `proposalAccepted`,
  `proposalRejected`. Rejection reasons gain `agents-excluded`, `rate-limited` and
  `unknown-proposal`.
- **Step visibility.** A structure step declares `visibility` (`all`, `group`,
  `agents-excluded`), now carried in every plan.

## 0.1.0-draft — Phases 0–5

The first published draft: the sealed envelope and encryption, the message bodies (chat,
signal, app, presence, knock, admit, roster, ping/pong), the relay's frame contract, the flow
engine's commands and events (including resilience: replication, snapshots, election,
handoff), the structure and LS-string schemas, and the export format.