# Architecture decision records

One record per decision in [`ROADMAP.md` §2](../../ROADMAP.md#2-decisions). Each record is
short: context, decision, consequences. Superseding a decision means adding a new record
and marking the old one superseded; decisions are not edited away.

| #   | Decision                                                                                                  | ADR                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Media: data channels only, no audio/video                                                                 | [0001](0001-media-data-channels-only.md)                                                                                      |
| 2   | Group size (v1): up to 40 peers                                                                           | [0002](0002-group-size-v1.md)                                                                                                 |
| 3   | Signaling: Worker + one DO per room, memory only                                                          | [0003](0003-signaling-memory-only.md)                                                                                         |
| 4   | Topology: star around an authoritative state host, with migration                                         | [0004](0004-topology-star-state-host.md)                                                                                      |
| 5   | Facilitation: human or agent, separate from holding state                                                 | [0005](0005-facilitation-roles.md)                                                                                            |
| 6   | Host delegation: host-only duties are capabilities                                                        | [0006](0006-host-delegation.md)                                                                                               |
| 7   | Identity: free-text display names only                                                                    | [0007](0007-identity-free-text-names.md)                                                                                      |
| 8   | LLM agents: external peers through a local MCP bridge                                                     | [0008](0008-llm-agents-external-peers.md)                                                                                     |
| 9   | Access: invite link with a URL-fragment secret, E2E encryption, lobby                                     | [0009](0009-access-invite-key-lobby.md)                                                                                       |
| 10  | Outputs: Markdown/JSON export and opt-in local history                                                    | [0010](0010-outputs-export-local-history.md)                                                                                  |
| 11  | Frontend: SvelteKit + adapter-cloudflare, Svelte 5 runes                                                  | [0011](0011-frontend-sveltekit-cloudflare.md)                                                                                 |
| 12  | Licensing: GPLv3 code, MIT spec, our own words for LS content                                             | [0012](0012-licensing.md), superseded by [0029](0029-cc-by-sa-relicense.md)                                                   |
| 13  | Distribution: public instance, self-hosting, one origin variable                                          | [0013](0013-deployment-origin.md)                                                                                             |
| 14  | Public spec: versioned, MIT, generated from packages/protocol                                             | [0014](0014-public-versioned-spec.md)                                                                                         |
| 15  | Roadmap format: phases with exit criteria, no dates                                                       | [0015](0015-roadmap-format.md)                                                                                                |
| 16  | v1 structures: 1-2-4-All, Impromptu Networking, What So What Now What, 15% Solutions                      | [0016](0016-v1-structures.md)                                                                                                 |
| 17  | Integrations (v1): .ics/invite text and companion mode                                                    | [0017](0017-integrations-v1.md)                                                                                               |
| 18  | Signaling topology: same origin in a deployment, two origins in local runs                                | [0025](0025-same-origin-signaling-and-local-origins.md)                                                                       |
| 19  | Committed events: replication before broadcast, and how a deputy takes over                               | [0026](0026-committed-events-and-migration.md)                                                                                |
| 20  | Node WebRTC: werift for the bridge, relay as the fallback                                                 | [0027](0027-node-webrtc-and-mcp-bridge.md)                                                                                    |
| 21  | Agent capabilities, host protection, and the exclusion boundary                                           | [0028](0028-agent-capabilities-and-privacy.md)                                                                                |
| 22  | Relicense: CC BY-SA 4.0 root, MIT spec, GPLv3 MCP bridge; LS text reusable                                | [0029](0029-cc-by-sa-relicense.md)                                                                                            |
| 23  | Admission defaults: participants do not facilitate until the host grants it                               | [0030](0030-participants-do-not-facilitate-by-default.md)                                                                     |
| 24  | Structure visuals: purpose-built surfaces per structure, not a generic canvas                             | [0031](0031-structure-specific-visual-surfaces.md)                                                                            |
| 25  | Visual libraries: compose MIT libraries (Motion, dnd-kit, …), not a whiteboard SDK                        | [0032](0032-visual-libraries-compose-mit.md)                                                                                  |
| 26  | Room host handover: an acting host while the owner is away                                                | [0033](0033-room-host-handover.md)                                                                                            |
| 27  | Facilitator-directed agents: room instructions, downloadable bridge, agent guide                          | [0034](0034-facilitator-agent-channel-and-downloadable-bridge.md)                                                             |
| 28  | Democratic primitives from a study of workshop techniques                                                 | [0035](0035-democratic-primitives-from-technique-study.md), §1 superseded by [0040](0040-custom-structures-and-svg-boards.md) |
| 29  | Per-step tempo: async steps with gates, and the reveal gate                                               | [0036](0036-per-step-tempo-and-reveal-gate.md)                                                                                |
| 30  | Personal invite links, proxy authorship (`relay`), experimental headless bridge                           | [0037](0037-personal-links-proxy-authorship-headless.md)                                                                      |
| 31  | Steward: completion projection and the reach ledger                                                       | [0038](0038-steward-progress-and-reach-ledger.md)                                                                             |
| 32  | Cohort clocks: a cursor per group inside a span of steps                                                  | [0039](0039-cohort-clocks.md)                                                                                                 |
| 33  | Custom structures in the string; every board an SVG drawn as written                                      | [0040](0040-custom-structures-and-svg-boards.md)                                                                              |
| 34  | Note ink chosen by its author, and one-level reply stacks                                                 | [0041](0041-note-ink-and-replies.md)                                                                                          |
| 35  | Scoring artifacts and surveys: spread per criterion, anonymous aggregate surveys                          | [0042](0042-scoring-and-surveys.md)                                                                                           |
| 36  | Grid artifact and surface: rows × columns with write rules                                                | [0043](0043-grid-artifact.md)                                                                                                 |
| 37  | Board layouts, eight choice options and zone capacity                                                     | [0044](0044-board-layouts-choice-options-and-zone-capacity.md)                                                                |
| 38  | Team-conditions ladder and second-batch starter strings                                                   | [0045](0045-team-conditions-ladder-and-starter-strings.md)                                                                    |
| 39  | Room ledgers: keep boards, open commitments, ledger files and bridge storage                              | [0046](0046-room-ledgers.md)                                                                                                  |
| 40  | Guest respondents: one-artifact links, consent and external contributions                                 | [0047](0047-guest-respondents.md)                                                                                             |
| 41  | Cadence: recurring runs and a rotating asker                                                              | [0048](0048-cadence.md)                                                                                                       |
| 42  | Consent Round v2: proposal versions, the two-sided check, re-consent loop and lazy consent                | [0049](0049-consent-round-v2.md)                                                                                              |
| 43  | Role-scoped writer, person cells, derived roles and Selection Process                                     | [0050](0050-role-scoped-writer-and-selection-process.md)                                                                      |
| 44  | Ledger governance: review dates, retired entries, board zones and agreed decisions                        | [0051](0051-ledger-governance.md)                                                                                             |
| 45  | Speaking-order companion: spoken rounds beside the call                                                   | [0052](0052-speaking-order.md)                                                                                                |
| 46  | Agenda-driven circle meeting: topic tags and time boxes, expansion proposals                              | [0053](0053-agenda-meeting.md)                                                                                                |
| 48  | Open-seat binding (`roles.sameAs`), closed seat records and guest note zones                              | [0055](0055-open-seat-binding-and-guest-zones.md)                                                                             |
| 47  | Process changes by consent and the range-of-tolerance figure                                              | [0054](0054-process-change-consent.md)                                                                                        |
| 49  | One-tap prompt answers: counts, not names                                                                 | [0056](0056-prompt-answers.md)                                                                                                |
| 50  | An accessible stage: category colour, prompt cards on the board, column view, calm mode                   | [0057](0057-accessible-stage.md)                                                                                              |
| 51  | The room agrees its frame (plan and decision rule) at the start of every session                          | [0058](0058-frame-consent-at-session-start.md)                                                                                |
| 52  | Proposed: capacity before consent, a needs check-in that offers the room async time                       | [0059](0059-capacity-before-consent.md)                                                                                       |
| 53  | Proposed: private need guesses, confirmed by the speaker                                                  | [0060](0060-private-need-guesses.md)                                                                                          |
| 54  | Proposed: needs become criteria before proposals                                                          | [0061](0061-needs-as-criteria.md)                                                                                             |
| 55  | Relayed answers: expansion, process-change and prompt answers travel by relay                             | [0062](0062-relay-answers-across-interfaces.md)                                                                               |
| 56  | Room rules are consented data, checked by the state host, shown at session open                           | [0063](0063-room-rules-as-consented-data.md)                                                                                  |
| 57  | Withheld cards, need flags and signs of escalation as counts                                              | [0064](0064-withheld-cards-and-need-flags.md)                                                                                 |
| 58  | Removing a member by consent of everyone else, with a hearing and a term; bans stick to the seat          | [0065](0065-removal-by-consent.md)                                                                                            |
| 59  | Proposed: a private lexicon nudge before posting, on the author's own device                              | [0066](0066-private-nudge-before-posting.md)                                                                                  |
| 60  | Proposed: a tappable feelings-and-needs vocabulary; counts only suggest                                   | [0067](0067-feelings-and-needs-vocabulary.md)                                                                                 |
| 61  | Proposed: repair structures (Empathy Circle, Heard Seen Respected, Restorative Circle) and a reflect turn | [0068](0068-repair-structures.md)                                                                                             |
| 62  | Per-group keys derived from a passkey, unlinkable across groups                                           | [0069](0069-per-group-passkey-identity.md)                                                                                    |
| 63  | Knock-only invites, a link that can knock but can't read                                                  | [0070](0070-knock-only-invites.md)                                                                                            |
| 64  | A working group's charter, founding decisions by consent enforced by the room                             | [0071](0071-working-group-charter.md)                                                                                         |
| 65  | A presence-bound public catalogue in memory that lists groups, never contents                             | [0072](0072-presence-bound-public-catalogue.md)                                                                               |
| 66  | Agent assembly, a room kind fixed at creation where agents are the members who decide                     | [0073](0073-agent-assembly-room-kind.md)                                                                                      |
| 67  | Sources on cards, and `part-of` links that let bundles share their parts                                  | [0074](0074-card-sources-and-shared-bundles.md)                                                                               |
| 68  | Proposed: linked groups, where a subgroup holds one seat in a parent group                                | [0075](0075-linked-groups-subgroup-seats.md)                                                                                  |
| 69  | Proposed: self-selected breakouts over a structure                                                        | [0076](0076-self-selected-breakouts.md)                                                                                       |
| 70  | Proposed: join policies, and free-forming overflow rooms behind a public door                             | [0077](0077-join-policies-and-free-forming-overflow.md)                                                                       |
| 71  | Proposed: personal block lists, kept on the person's own device                                           | [0078](0078-personal-block-lists.md)                                                                                          |
| 72  | A decision names who follows it up, or says "none yet"                                                    | [0079](0079-decisions-name-who-follows-up.md)                                                                                 |
| 73  | Fold a duplicate card into the one it repeats                                                             | [0080](0080-fold-a-duplicate-card.md)                                                                                         |
| 74  | A recorded decision says who agreed, who was silent, who had left and who had no say                      | [0081](0081-decisions-say-who-was-there.md)                                                                                   |
| 75  | Proposed: two-lane maps, with paired opposites and worse paths under each step                            | [0082](0082-two-lane-maps.md)                                                                                                 |
| 76  | Proposed: a pivot trigger is a consented decision with a check date, read against cited signals           | [0083](0083-pivot-triggers-and-signals.md)                                                                                    |
| 77  | Proposed: simulated runs are rehearsals; their evidence is labelled and never meets a trigger             | [0084](0084-simulated-evidence-is-labelled.md)                                                                                |
| 78  | Card fields are declared once; carry, privacy, views, ledger and readable lines derive from it            | [0085](0085-card-fields-declared-once.md)                                                                                     |

## Format

```markdown
# N. Short title

## Context

What forces are at play.

## Decision

What we do, in one or two sentences.

## Consequences

What gets easier, what gets harder, what must be tested or documented because of it.
```

File names are `NNNN-kebab-title.md`, numbered sequentially. New decisions arrive during
implementation; they get the next number and are listed here.
