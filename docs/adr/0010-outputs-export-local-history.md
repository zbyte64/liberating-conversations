# 10. Outputs: Markdown/JSON export and opt-in local history

## Context

Groups need to take something away from a session, but a server-side record of a
conversation is exactly what this project refuses to keep.

## Decision

- End-of-session (and mid-session, for facilitators) export to **Markdown** and **JSON**,
  generated in the browser.
- **Opt-in local history** in that participant's IndexedDB, with search, delete and "delete
  everything".
- A host can disable local saving for everyone; clients respect it as a social contract and
  say so plainly.

## Consequences

- Nothing in the network trace after a session contains session content.
- Each participant owns their own copy; there is no shared cloud archive.
- Export formats are part of the tested surface (golden-file tests in Phase 5).
