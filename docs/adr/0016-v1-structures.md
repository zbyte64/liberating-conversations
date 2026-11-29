# 16. v1 structures: 1-2-4-All, Impromptu Networking, What So What Now What, 15% Solutions

## Context

The engine needs to be proven against real structures with different shapes: pairs, small
groups, rotations, and multi-phase debriefs. Shipping too many structures before the engine
is stable multiplies rework.

## Decision

v1 supports exactly four structures:

| Structure                | Shape it exercises                                              |
| ------------------------ | --------------------------------------------------------------- |
| 1-2-4-All                | solo → pairs → foursomes → all, with notes carried across steps |
| Impromptu Networking     | rotating pairs, three rounds                                    |
| What, So What, Now What? | small groups, three sequential debrief phases collecting items  |
| 15% Solutions            | solo commitment then small-group consultation                   |

## Consequences

- Together these cover grouping, rotation, small groups and multi-phase debriefs, which is
  the whole engine surface v1 needs.
- Additional structures are definitions plus optional view components, not engine changes;
  a test-only fifth structure proves this in Phase 3.
- All four follow `docs/CONTENT_GUIDELINE.md`: our own words, canonical link.
