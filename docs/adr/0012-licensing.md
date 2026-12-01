# 12. Licensing: GPLv3 code, MIT spec, our own words for LS content

**Superseded by [ADR 0029](0029-cc-by-sa-relicense.md).**

## Context

Liberating Structures' published text is CC BY-NC. That conflicts with GPLv3 (and with any
commercial redistribution), so copied text would make the repository unlicensable. At the
same time we want third parties to build clients and agents from the spec under any
license.

## Decision

- **Code** (everything outside `spec/`): **GPLv3 or later** (`LICENSE`).
- **`spec/`**: **MIT** (`spec/LICENSE`).
- **Structure content**: written in our own words, with attribution and links to
  liberatingstructures.com (`NOTICE`, `docs/CONTENT_GUIDELINE.md`).
- **`packages/protocol` and `spec/` contributions are dual-licensed MIT + GPLv3**, because
  the spec's schemas are generated from that package.

## Consequences

- Copied LS text is never acceptable, even if it "reads better"; the content guideline
  makes this a review item.
- GPLv3 does not require operators of modified copies to publish their source (that would
  be AGPLv3); self-hosting stays private if you want it to.
- The MIT spec lets third parties copy the schemas into their own clients under any
  license, which is why the generator's source package must also be MIT-offered.
- License headers are not repeated per file; the root licenses and `NOTICE` govern.
