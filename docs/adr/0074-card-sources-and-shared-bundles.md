# 74. Sources on cards, and bundles that share their parts

Status: accepted (implemented 2026-12-29).

To help position libcon for community organizers. Builds on ADR 0001 (data channels only), ADR 0003
(memory-only signalling), ADR 0009 (E2E encryption), ADR 0035 §4 and §14 (chains and `links`),
ADR 0037 (relay), ADR 0040 §7 (zones), ADR 0042 (scoring), ADR 0043 (grid) and ADR 0047
(guests).

## Context

### A card can't say where its claim comes from

A note is plain text of up to 2000 characters (`packages/engine/src/commands/notes.ts`), and no
surface renders a link. A pasted URL is just text that nobody can click, so a sourced fact looks
the same as an opinion. "Is that a hard fact?" is meant to be the group's call (D3). Without
the source on the card, the group has to take the author's word for it, and the trail (D5)
loses the reason the card was kept.

### A fragment can belong to only one thing

Value Mining turns differences into value fragments, then bundles fragments into candidate
offerings. One fragment often feeds two offerings: "smaller" can back both "play anywhere" and
"travel kit". None of today's primitives can express that:

- **`attachTo`** forms a tree. A card has one parent.
- **`cluster`** (`commands/organize.ts`) keys members by owner and artifact, allows "a value
  appears in at most one cluster", and needs the `organize` capability. That makes it a reading
  by the facilitator or an agent, which D4 rules out for grouping content.
- **`links`** joins two cards of its `between` artifact, but its relations (`LINK_RELATIONS` in
  `packages/structures/src/schema.ts`) are `knows`, `influences`, `advises` and `depends-on`.
  None of them means "is part of".

## Decision

### 1. A card may name its source

**Plan.** A `notes` artifact gains `sources?: 'optional' | 'required'`. If it's absent, a
`source` on `postNote` or `editNote` is refused (`invalid`), so no shipped structure changes.

**Command.** `postNote` and `editNote` gain `source?: { url?: string; cite?: string }`.
`editNote` takes `source: null` to clear it. At least one of the two fields must be present.

- `url` must parse with `URL`, use the `https:` scheme, carry no credentials and be at most 500
  characters. Anything else is refused (`invalid`). This also rules out `javascript:`, `data:`
  and `http:`.
- `cite` is 1–120 characters of plain text, such as "their 2026 annual report" or "tenant
  interview, 12 Dec".
- With `sources: 'required'`, a `postNote` without a source is refused (`invalid`, "this board
  asks where each card comes from").

**Storage and travel.** The source is stored as `Artifact.source` and belongs to the card's
author:

- The same rules as the text decide who can edit it: the author, or a relayer for them (ADR
  0037). An agent never adds or changes a source on someone else's card (D4).
- It travels with the card through carries, the same way `zone` and `status` do.
- It is held, revealed and kept author-only together with the card. `privacy.ts` drops the
  whole value, source included.
- A guest's card on a `sources` artifact may carry one too, and stays `external: true`.

**Views and exports.**

- Readable line: `“text” (source: cite, host)`.
- Markdown export: the cite and the full URL under the card.
- JSON export and agent views: the `source` object as stored.

**Rendering.** The card shows the `cite`, or the URL's host if there's no cite, as a link. The
host is always shown next to a cite, so the link text can't pass off one site as another. The
anchor is `target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer"`,
bound as an attribute and never through `{@html}`.

**Nothing in libcon fetches a source.** There are no previews, favicons or unfurls in the app,
the state host, the Worker or the bridge. The only request is the reader's own click. The URL
travels inside the E2E payload like any card text (ADR 0009), so the Worker never sees it. The
board frame's CSP (`img-src data:`) stays as it is.

**No files or images.** The room has data channels only (ADR 0001) and no storage to keep a
file in (ADR 0003). A source can link to a screenshot hosted elsewhere, but it can't be one.

### 2. `part-of` links make bundles

**Relation.** `LINK_RELATIONS` gains `part-of`. `from` is the part and `to` is the whole. Link
identity stays unordered (`linkKey`), so two cards can't each be part of the other.

**The wholes zone.** A `links` artifact gains `wholes?: string`, the id of a zone of its
`between` artifact. The string validator refuses `wholes` unless `relations` includes `part-of`
and the zone exists. When `wholes` is set:

- A `part-of` link is refused (`invalid`) unless `to` is in the wholes zone and `from` isn't.
- `moveNote` refuses to move a whole that has parts out of the zone, and refuses to move a part
  into it ("unlink its parts first"). A bundle never silently becomes a fragment, or the other
  way round.
- A whole holds at most 12 parts. A part can belong to any number of wholes, which is the
  many-to-many case.

**Who bundles.** Anyone who may write the links artifact (`writerRefusal`) can bundle. It needs
no `organize` capability, so it is the group's act and not a reading by the facilitator (D4).
Each link keeps its author (D5). Unlinking is `deleteNote` on the link card, as it is today.

**Torn-off cards.** A link whose end has been torn off is skipped in readable lines, exports
and surfaces, for every relation, so a bundle never lists a fragment the room deleted.

**Surface `bundle-board`.** It has two lanes:

- **Parts:** each part shows "in N bundles".
- **Bundles:** each bundle card lists its parts as chips.

Dragging a part onto a bundle sends `link` with `part-of`, and a chip's × sends `deleteNote`.
The keyboard path is to select a part, then choose "Add to bundle…", a menu of the wholes. This
follows ADR 0057's column view, so dragging is never the only way.

**Markdown export.** One heading per bundle, listing its parts with their sources.

**Choosing.** The decide step's `votes` are `of` the same notes artifact. A single fragment may
win on its own, because an offering can rest on one value.

## Consequences

**Easier:**

- Only Is Better Than Best, Contrarian Value, Category Clichés, Invisible Rules and Superfan
  Secrets can all show their evidence.
- Value Mining's bundle step runs as written.

**Harder:**

- A URL in a card is a new way out of the page. The https-only parse, the attribute-only
  binding and the visible host are the guards, and each needs a test.
- Links can now point anywhere, including to a phishing page. The room shows where a link goes
  but does not vouch for it.
- The spec takes a minor version bump (ADR 0014). `postNote` is a non-strict object, so a state
  host older than this change would silently drop `source`. The composer hides the source field
  unless the host's version supports it.
- `bundle-board` is another purpose-built surface to maintain (ADR 0031).

**Tests:**

- Engine, sources: the scheme, credential, length and cite refusals; a `required` refusal;
  `source: null` clearing it; carry keeping the source; a held card's source hidden from
  everyone but the author; relay edits.
- Engine, bundles: the `part-of` zone rules; `moveNote` refusals in both directions; one part
  in several wholes; refusing a 13th part; links with a torn-off end skipped in readable lines
  and exports.
- Web: the anchor's attributes, the host shown beside the cite, and no network request when a
  sourced card renders.

**Documents to update:**

- The integration guide and `/agent.md`: the `source` field and `part-of`.
- The brand-tactics catalog: correct its stale gap lines.
