# 29. Relicense: CC BY-SA 4.0 root, MIT spec, GPLv3 MCP bridge

## Context

The repository was licensed GPLv3 at the root, matching a project that is application code
first. Two forces changed that:

- Liberating Structures now publishes the text on liberatingstructures.com under
  **CC BY-SA 4.0**. The earlier CC BY-NC terms were both non-commercial and
  GPLv3-incompatible, which is why `docs/CONTENT_GUIDELINE.md` demanded that every
  description be rewritten in our own words (see [ADR 0012](0012-licensing.md)).
- The project's value is largely its content and its public spec, not a GPL-style
  copyleft on binaries. A content license that is share-alike and reusable with
  attribution matches both the LS material and the way this project is distributed.

## Decision

- The root license is **CC BY-SA 4.0** (`LICENSE`) for everything outside `spec/`, except
  `packages/mcp-bridge`, which stays **GPLv3** by explicit project decision
  (`packages/mcp-bridge/LICENSE`). The MCP SDK it depends on is MIT, so nothing forces
  that package to stay GPLv3; the exclusion is the owner's choice and can be revisited
  later without any third-party constraint.
- `spec/` stays **MIT** (`spec/LICENSE`).
- Contributions to `packages/protocol` and `spec/` are dual-licensed **MIT and
  CC BY-SA 4.0**, for the same reason as before: the generated schemas must be usable
  under MIT by third parties.
- Liberating Structures text may be copied, translated and adapted with attribution and a
  link to the source; adaptations stay CC BY-SA 4.0. This supersedes ADR 0012's
  no-copy rule, which is replaced by `docs/CONTENT_GUIDELINE.md`.

## Consequences

- ShareAlike applies to redistributed adaptations: anyone shipping a modified version of
  this repository must license it CC BY-SA 4.0 as well.
- CC BY-SA 4.0 is a content license applied to code by project choice. It has no patent
  grant and was not drafted for software, unlike GPLv3 — accepted, because the project
  ships as a hosted web app and a readable TypeScript source tree, not as binaries.
- The one GPLv3 package, `packages/mcp-bridge`, keeps its own license text at
  `packages/mcp-bridge/LICENSE`; it is a separate workspace package with its own metadata,
  and the resulting mixed-license repository is documented in `NOTICE` and
  `CONTRIBUTING.md`.
- The content guideline now permits attributed reuse instead of forbidding copying, so
  structure descriptions can track the canonical text closely; reviewers check attribution
  and ShareAlike instead of originality.
- Installers and package metadata advertise `CC-BY-SA-4.0` in every workspace package
  except `packages/mcp-bridge` and `spec/conformance`.