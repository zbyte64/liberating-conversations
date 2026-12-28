# 72. A presence-bound public catalogue that lists groups, never their contents

Status: proposed (not implemented). From `research/HORIZON.md` §5. Builds on ADR 0003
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
