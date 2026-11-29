# 17. Integrations (v1): .ics/invite text and companion mode

## Context

Groups plan meetings in calendars and run them in video tools. Native app integrations are
expensive (per-platform SDKs, review processes) and lock us into one provider.

## Decision

v1 integrates through **formats, not SDKs**:

- generate an `.ics` file and a plain-text invite body with the room link, the string
  agenda and per-structure timings, pasteable next to any video link;
- a compact **companion mode** layout (~360–420 px) designed to sit beside a call window,
  with Document Picture-in-Picture where supported.

## Consequences

- No native Zoom/Meet/Teams apps in v1; the output works with all of them.
- The `.ics` must import cleanly into Google Calendar, Outlook and Apple Calendar (Phase 7
  exit criterion).
- Companion mode constrains the UI early: every view needs a narrow variant.
