# 72. A presence-bound public catalogue that lists groups, never their contents

Status: accepted (implemented 2026-12-29). From
`research/HORIZON.md` §5. Builds on ADR 0003
(memory-only signalling), ADR 0070 (knock-only links) and ADR 0071 (the charter). It extends
the operator's footprint, and the privacy statement must change with it.

## Context

FUTURE_DIRECTIONS allows publicly visible working groups to be kept as a catalogue, but not
their contents, and lets a group become invisible when nobody is online. Prior art:

- **Matrix's room directory** keeps listing, join rule and history visibility separate.
- **Discord Stage instances** delete themselves a few minutes after a stage has no speakers.
- **Nostr NIP-29** lets groups be held by relays and move between them.

Constraints:

- The signalling Worker routes rooms to one Durable Object each, keeps only opaque peer ids in
  memory, and never calls storage (ADR 0003). Its only routes are `/health`, `/metrics` and
  `/room/:roomId` (`workers/signaling/src/index.ts`).
- ROADMAP §6 rules out server-side storage of sessions, transcripts, participants or
  analytics.
- A catalogue is, by definition, plaintext the operator can read.

## Decision

### 1. A Directory Durable Object, memory only

The Worker gains one `Directory` Durable Object per deployment. It is held to ADR 0003's rule:
no `ctx.storage`, no SQL and no alarms, checked by the same unit test. When it's evicted, the
catalogue is empty until the next refresh.

An entry is exactly:

```ts
{
  id,          // fingerprint of the group's catalogue public key
  name,        // 1–60 characters
  aim,         // 1–280 characters, the charter's aim (ADR 0071)
  languages,   // 1–3 BCP 47 tags
  members, cap,  // human member count and the charter's size
  joinRule,    // 'knock' | 'invite'
  online,      // how many members are online now
  refreshedAt,
}
```

Each entry also holds one field that is never listed: `knock: { roomId, knockKey }` (ADR 0070)
for `knock` groups. There are no names of members, no room content, no roster and no history.

### 2. Only a listed group publishes, and only while someone is there

- At its `visibility: 'listed'` decision, a group generates an **Ed25519 catalogue keypair**.
  It lives in room state, so it's sealed like everything else, carried by cadence and the
  sealed saved record, left out of the plain ledger file and redacted from agents' views.
- `POST /catalogue/publish` takes an entry signed by that key. The entry's fields come only
  from `charterOf(state)` and the roster count, because the group consented to each of them.
  The web client refuses to publish anything else. The Worker can't check the consent, so it
  checks the signature, the field limits and §4.
- **Presence.** While at least one human member is connected, one browser refreshes the
  entry every 60 seconds: the state host's, or the first present human's if the state host is
  a bridge. An entry not refreshed for 120 seconds is dropped. Agents and bridges never
  publish or refresh, so a group with only an agent awake isn't listed.
- `POST /catalogue/withdraw` (signed) drops the entry at once. The client sends it when the
  group decides `hidden`, and when the last human leaves cleanly.
- If the key is lost, the group decides `listed` again and gets a new key and entry id.

### 3. Reading and knocking

- `GET /catalogue` returns entries without `knock`, filterable by language and paged (at most
  50 per page).
- `POST /catalogue/:id/knock` returns the knock-only link for a `knock` group, after a
  **Cloudflare Turnstile** check. The link opens the ordinary lobby (ADR 0070). Nothing in the
  catalogue can read the room.
- The catalogue page is a plain SvelteKit route and the room page is unchanged. The room's
  existing lobby, join rule, size and `key-required` rules decide who gets in.

### 4. The operator moderates the one plaintext surface

Names and aims are the only things the operator can read, so they're the only thing the
operator has to moderate. Without models:

- **Rules at publish:**
  - length limits;
  - no URLs or email addresses in `name` or `aim`;
  - an operator word list, set at deploy time in `wrangler.toml`, in the same phrase form as
    ADR 0063;
  - Turnstile on publish.
- **Reports:** a "Report this listing" button (Turnstile-checked) counts reports in memory per
  entry. Five reports from distinct Turnstile sessions hide the entry for 24 hours, or until
  the DO is evicted.
- **Blocks:** the operator can block catalogue key fingerprints through deploy configuration.
  That's a list of public keys, with nothing about people.

Classifier-based screening of listings is left to the model-moderation record.

### 5. Stated plainly

The privacy statement (ROADMAP §4) gains a section:

- The catalogue is the one place the operator sees plaintext: listed groups' names, aims,
  languages and member counts, held in memory while a member is online.
- Report counts are kept in memory too.
- Worker logs exclude bodies, as for signalling.
- Turnstile is Cloudflare's, and Cloudflare says it doesn't store form data.

The listing panel in the room shows exactly what's published.

## Consequences

- "Invisible when nobody is online" comes for free from memory and presence, the same promise
  signalling already makes. ROADMAP §6 still holds: nothing about participants is stored, and
  the counts are not analytics.
- Eviction or a redeploy empties the catalogue for up to 60 seconds. A listing is a sign on a
  door that's open, not a directory of record.
- Any member can publish and refresh, because every member holds the catalogue key. A member
  who leaves still holds it until the group decides `listed` again, which makes a new key.
  That's acceptable because the entry carries only charter fields and a knock-only link.
- The operator now runs content moderation for listings. It's small in volume and the rules
  are stated, but it's a new duty, and a self-hoster inherits it. A deployment can switch the
  catalogue off (`CATALOGUE=off`).
- Moving a group between instances means publishing it in the new instance's catalogue.
  NIP-29-style federation is left open.
- To test:
  - no storage API reachable from `Directory`;
  - signature, field and limit checks;
  - publish refused without `listed` in the client;
  - the refresh and 120-second expiry;
  - agents never publishing;
  - withdraw;
  - `knock` withheld from the listing and returned only after Turnstile;
  - publish rules and the word list;
  - report hiding;
  - fingerprint blocks;
  - `CATALOGUE=off`;
  - the listing panel matching the published entry.

## Implementation note (2026-12-29)

The server half has landed; the client half stays open until ADR 0071's charter exists. What
is implemented:

- `packages/protocol/src/catalogue.ts` (also exported as the dependency-free
  `@libcon/protocol/catalogue` subpath so the Worker bundle stays Zod-free): `CatalogueEntry`
  and listing types, field limits, entry id = SHA-256 fingerprint of the Ed25519 public key,
  canonical domain-separated signing bytes, `generateCatalogueKeypair` /
  `signCatalogueEntry` / `verifyCatalogueEntry` on Web Crypto Ed25519, and the pure publish
  rules (length, no URLs/email, ADR 0063's case-folded Unicode-normalised word/phrase list
  with literal matching and no regular expressions) plus deploy-variable parsers.
- The memory-only `Directory` Durable Object (`workers/signaling/src/directory.ts`, backed by
  the pure `DirectoryStore` in `directory-store.ts`): one per deployment, no `ctx.storage`,
  SQL or alarms (covered by the storage-throws test), lazy 120-second expiry on every read
  and write, 50-per-page listings, and report counting. Memory is bounded: at most 500 entries
  (`DIRECTORY_MAX_ENTRIES`), so a new id is refused with `429 catalogue_full` while existing
  ids can still refresh; each entry keeps at most four distinct report-session keys (the
  fifth hides and clears the set) and rejects session keys longer than 64 characters.
  `workers/signaling/wrangler.toml` adds the `DIRECTORY` binding and a `v2` migration.
- The Worker routes in `workers/signaling/src/catalogue.ts`: `GET /catalogue`,
  `POST /catalogue/publish`, `POST /catalogue/withdraw`, `POST /catalogue/:id/knock` and
  `POST /catalogue/:id/report`. `CATALOGUE=off` returns 404 for all of them. Turnstile is
  verified through Cloudflare's siteverify endpoint with `TURNSTILE_SECRET`: a token is
  required on the first publish of an entry id and on every knock/report; a signed refresh of
  an existing id needs none. `CATALOGUE_WORD_LIST` and `CATALOGUE_BLOCKED_FINGERPRINTS` are
  deploy variables; the local/e2e default secret is Cloudflare's always-pass test key.
- App-origin forwarding: `apps/web/src/lib/signaling-proxy.ts`/`hooks.server.ts` hand
  `/catalogue` and `/catalogue/*` to the same signaling Worker target as `/room/*`; the
  Playwright test server routes them the same way. `/groups` remains free for the catalogue
  page.

Design details worth knowing: `refreshedAt` is stamped by the Directory and is not part of
the signature; withdraw sends the same signed entry body as publish; `GET /catalogue` takes
`language`, `page` (1-based) and `limit` (default 20, capped at 50) and returns
`{ entries, page, limit, total, hasMore }`; `/knock` returns `{ url }` with the ADR 0070
`/r/<roomId>#n=<knockKey>` link only for a visible `knock` group; report sessions are
identified by the SHA-256 hash of the verified Turnstile token so a repeated session is not
counted twice, and a hidden entry still needs its 120-second refresh to outlive its presence
window.

### Client half (implemented 2026-12-29)

- **Consented name and assembly label.** The charter gained a `name` field (1–60 characters,
  the catalogue's validation), offered in the founding string's first sitting beside `aim`
  (ADR 0071's note), because the entry's name has to be consented like every other field.
  `CatalogueEntryInput`/`CatalogueListing` gained `assembly: boolean`, included in the signed
  canonical bytes and held by the Directory; `/groups` shows an "Agent assembly" label and
  never ranks assemblies with people's rooms (ADR 0073 §6).
- **Keypair in room state.** A `visibility: 'listed'` decision makes the state host generate an
  Ed25519 keypair (`generateCatalogueKeypair`); the recording event (`artifactPosted`) carries
  it as `catalogueKey`, so the reducer stays deterministic. A later `hidden` decision drops it
  and a new `listed` decision mints a new keypair and entry id. The keypair is a sealed state
  field: it survives clones/snapshots, cadence runs and the sealed owner-state record; the
  plain `ledgerOf` file leaves it out; `redactForAgent` and the flow event stream strip it from
  agents' snapshots and events (in assemblies too). The JSON session export (including the
  "Download JSON" action) and the device history cache strip `state.catalogue` and any event
  carrying `catalogueKey`, so a shared review file cannot re-sign the entry. The host keeps a
  synchronous `run` and adds an async `runAsync`/`tickAsync` path that generates the keypair
  only when a listed decision is actually being recorded; `FlowHost`/`FlowSession` route that
  one command path through it.
- **Entry building.** `catalogueEntryOf(state, online, { knock? })` in `@libcon/engine` builds
  the entry only from `charterOf(state)` (name, aim, languages, size as cap, joinRule, plus
  `assembly` from the room kind), `humanMemberCount` and the online human count; it returns
  null unless `visibility === 'listed'`, requires name/aim/languages, defaults `joinRule` to
  `invite` and `cap` to 40, and requires the knock-only door for a `knock` group. The web
  helper derives that door from the current room key and `knockEpoch`; the client checks
  nothing else can be published.
- **Publisher election and refresh.** `CataloguePublisher`
  (`apps/web/src/lib/catalogue/publisher.ts`) elects one human browser member: the state host's
  browser when it is human and present, otherwise the first present human browser (the host is
  a bridge/agent). Agents, bridges, nodes and guests are never elected, and the MCP bridge and
  agent peer have no publish path. The elected browser publishes immediately, refreshes every
  60 seconds (no token on refreshes), and republishes at once on a charter or knock-link
  (`knockEpoch`) change. It tries a token-less publish first: a refresh of an existing id
  succeeds without Turnstile, so a reloaded or handover publisher keeps the listing alive;
  only a `turnstile_required` answer asks the listing panel for a token (a new id's first
  publish, or an entry that expired after the Directory's 120 seconds). It withdraws the
  cached signed body on a `hidden` decision and, with `keepalive` on
  `pagehide`/`beforeunload`, when the last human leaves cleanly.
- **Listing panel.** The members-only Lobby and You sheets carry `CataloguePanel`
  (`apps/web/src/lib/room/CataloguePanel.svelte`): it renders the exact listing object the
  publish response returned, its last refresh, the Turnstile widget while a first publish
  needs one, and the plain note that the operator can read those fields. The site key comes
  from `PUBLIC_TURNSTILE_SITE_KEY` (resolved in `hooks.server.ts`); local/e2e defaults to
  Cloudflare's always-pass test site key `1x00000000000000000000AA`, and the test widget
  short-circuits without Cloudflare's script. The Worker's `verifyTurnstile` likewise accepts
  a non-empty token without an outbound fetch under Cloudflare's documented always-pass test
  secret `1x0000000000000000000000000000000AA`, which local/e2e already default to; a real
  deploy still calls siteverify.
- **`/groups`.** A non-prerendered SvelteKit route (`apps/web/src/routes/groups`) with a
  server loader: `loadGroupsData` forwards `language`/`page`/`limit` to `/catalogue` (through
  the same signaling target, or a same-origin global fetch where no service binding exists, as
  in the Playwright test server, so SSR reaches the instance's `/catalogue` route rather than
  SvelteKit's internal route handling), pages the list, labels assemblies, and turns
  `CATALOGUE=off`'s 404 into a plain disabled message. `knock` entries show "Ask to join"
  (Turnstile → POST `/catalogue/:id/knock` → validate that the returned link is same-origin
  with a `/r/<roomId>` path and a well-formed `#n=` knock key → navigate); `invite` entries
  say "Invite only"; every entry has "Report this listing" with Turnstile. The page is linked from
  the home and Read-page navigation.
- **Privacy statement.** The `/about` page's Privacy section gained the §5 catalogue section
  (the one plaintext surface, in-memory report counts, logs exclude bodies, Cloudflare's
  Turnstile), and ROADMAP Phase 10's docs bullet points at it.
- **Tests.** Engine tests cover the keypair state transitions, event carriage, redaction,
  ledger omission, cadence carry, entry building and online counts; web tests cover publish
  refusal without `listed`, election (including agents/bridges), fake-timer refresh timing,
  token-less first publish asking for a token only on `turnstile_required`, a reloaded or
  handover publisher refreshing an existing id without a token, republish on rotation/charter
  change, withdraw on hidden and clean leave, catalogue-key stripping from Download JSON and
  the history cache, listing-object identity, `/groups` data loading including `CATALOGUE=off`,
  the SSR same-origin fallback and knock-link validation; Worker tests cover the new `assembly`
  field and test-secret path; a Playwright spec (`e2e/catalogue.spec.ts`) walks listing →
  `/groups` knock → admission → hidden withdrawal (run in Chromium for the review fix).
