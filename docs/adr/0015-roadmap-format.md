# 15. Roadmap format: phases with exit criteria, no dates

## Context

This is a spare-time, single-maintainer-shaped project with a large scope. Dated plans age
badly and create pressure to declare work done before it is demonstrable.

## Decision

The roadmap is a list of **phases**, each ending in **exit criteria** that can be verified
in CI or by a scripted manual check. There are no delivery dates. Progress is tracked in
`docs/PROGRESS.md`, where every phase and criterion carries an honest status and the
command or external step that would prove it.

## Consequences

- "Done" always means "the exit criteria pass", not "the code exists".
- Criteria that need credentials or a second machine are marked
  `done-needs-external-verification` rather than claimed.
- Phases can be re-ordered or split without rewriting a calendar.
