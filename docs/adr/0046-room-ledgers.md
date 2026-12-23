# 46. Room ledgers

## Context

ADR 0035 §5 gave a string up to three side boards (parking lot, agreements, decisions) that
live through every step of one run. A group that meets again, or runs an async string in
sittings, keeps wanting the few things it **chose** to remember — a decision, an agreement, an
open promise — without keeping everything anyone ever wrote on a board. A commitment made in
one run is also still open (or done, or dropped) in the next; the string model has no
cross-run carry.

Two constraints shape the answer. First, the app keeps nothing on a server: whatever outlives
a run has to travel as a file people hold and import, or as a file a bridge they run keeps for
them. Second, D4 and D6 say the facilitator holds the process, never the content: keeping
somebody's words for next time is their own choice, and carrying a commitment is not a
decision a helper or a facilitator makes for the person who promised it.

## Decision

### 1. Ledger boards and per-entry consent

`sideBoardSchema` gains an optional `keep?: boolean`; `BoardPlan` carries it, and the shipped
parking lot, agreements and decisions boards stay ordinary unless a string sets `keep: true`.
A board note on a keep board is **not** kept by default. Command
`keepBoardNote { boardId, noteId, keep: boolean }` (`contribute`) marks or clears it, and only
the entry's **author** may send it — refusal `not-owner` for everyone else, including a
facilitator. The command is refused `invalid` on a board that is not a keep board. The event is
`noteKept { artifact }`; the card carries `kept: true` until unkept.

The board shows the rule once: "Entries you mark Keep go into this room's ledger for next
time. Others' entries stay theirs." Own entries on a keep board have a "Keep for next time"
toggle and kept entries show a small `kept` marker.

### 2. Commitments are open, done or dropped

A commitment had no closed state. `Artifact.status` now carries `'done' | 'dropped'` for a
commitment, set by command `markCommitment { stepId, artifactId, status: 'done' | 'dropped' |
null }` (`contribute`), event `commitmentMarked { artifact }`. A commitment in a step belongs
to its owner alone: another peer, a helper who joined it, and a facilitator are all refused
`not-owner`. Clearing with `null` returns it to open.

**Open commitments (live, not done or dropped) go into the ledger.** A commitment is not
private writing: it is a promise a person already stated to the group, so carrying it forward
needs no second grant. A promise marked done or dropped is not carried.

### 3. The ledger file

`packages/structures/src/ledger.ts` defines the interchange document (`ledger.schema.json`,
`format: 'libcon.ledger'`, `version: '0.1'`):

```ts
{
  format: 'libcon.ledger', version: '0.1', roomId, title?, exportedAt,
  boards: [{ id, label, prompt?, entries: [{ text, by: { name, peer? }, at, status?: 'addressed' }] }],
  commitments: [{ text, by: { name, peer? }, due?, helpers: string[] /* names */, at }],
}
```

Caps mirror the room: at most 3 boards, 200 entries per board, 200 commitments, board-note text
(2000 characters), 48-character labels and 200-character prompts. The room enforces them:
`postBoardNote` and `editBoardNote` refuse more than 2000 characters (`invalid`), `keepBoardNote`
refuses a 201st kept entry on a board (`ledger-board-full`), and `seedLedger` refuses a seed that
would put a board past 200 kept entries or carry more than 200 commitments (`ledger-full`);
`ledgerOf` also clamps its output to the schema caps. `exportedAt` is capped at the largest
timestamp `Date` can format (`8.64e15`), so a file always summarises. `peer` is what lets a
re-import into the **same room id** keep a person's ownership when that peer is on the roster;
in any other room the entry is by-name only. `by.name` is always carried.

### 4. Engine: `ledgerOf` and `seedLedger`

`packages/engine/src/ledger.ts` exports two pure functions, so a later cadence feature can
call them for an in-room rerun without new wiring:

- `ledgerOf(state, { exportedAt?, title? }): Ledger` collects every declared keep board and
  its live kept entries (authored and imported alike), then every live open commitment from
  the run (newest live copy per owner and born step, helpers named through the session's
  joins) and every carried but still-open commitment. A ledger is shared material: values that
  are held or author-only (`!isVisibleTo(state, card, null)`) are left out, so a download or
  file never leaks unrevealed writing.
- `seedLedger(state, plan, ledger, now)` validates the ledger, adds ledger boards absent from
  the string as keep boards (merging `keep: true` onto an existing board with the same id) and
  returns the artifacts to seed with. If adding boards would pass the string's three-board
  limit, it refuses with `ledger-full`.

`start` accepts an optional `ledger`. The `sessionStarted` event carries the seeded entries in
its `artifacts`, and the reducer records them in `outputs` alongside any board notes posted
before the start. Seeded board entries are note cards on `@board` under the board id, with
`kept: true`, the original status and a `ledger` provenance `{ kind: 'board', by, at }`. Seeded
commitments are read-only cards on `@board` under reserved artifact ids
`@ledger-commitment-<n>` (`kind: 'commitment'`, with the original `helpers` names), never
carried into a step artifact. They appear in `FlowView.openCommitments` as "Open commitments".

Ownership rules for seeded entries:

- same `roomId` and `by.peer` on the roster → owner is that peer;
- otherwise → the synthetic owner `'earlier'` (the `'anonymous'` pattern of ADR 0042), carrying
  `by.name`; every view names the author `"Ada (earlier)"`;
- **nobody** may edit an imported entry's text (`invalid`); its same-room original author or a
  facilitator may delete it (`not-owner` otherwise); anyone with `contribute` may mark it
  addressed, as on any board;
- a carried commitment may be marked done or dropped by its owner (when same-room) or by a
  facilitator; helpers cannot mark either kind.

Privacy is unchanged: board notes on `@board` carry no artifact declaration, so `state.ts`
treats them as visible to every member and to agents, and `privacy.ts` keeps that. Imported
entries are part of the room's record once seeded and appear in exports. The ledger file itself
is plain JSON: it is the interchange file people carry and import, not sealed storage.

### 5. Web, bridge and CLI

- **Web.** The export panel gains "Download ledger" (`<title>-ledger-<date>.json`), built with
  `ledgerOf` and available wherever the session export is. Before the session starts, the
  facilitator can choose a ledger file; it is validated with the zod schema and summarised in
  one line ("12 entries on 2 boards, 3 open commitments, from 2026-12-22") before "Start the
  session" carries it as the `start` seed. The Markdown/JSON session export marks kept entries,
  shows `(earlier)` authors and lists carried entries and commitments. The builder has a
  "Ledger board" checkbox for a side board.
- **MCP bridge.** `start_session` accepts an optional `ledger` object; `libcon://ledger`
  serves `ledgerOf` over the agent's redacted view; `keep_board_note` and `mark_commitment`
  map the new commands. The bridge's ledger file is built from that same
  `redactForAgent(state, ownPeer)` view, and a host injects its unapplied startup seed into any
  `start` it receives while the session is fresh (including a remote browser's), never
  overwriting the file before the seed has been applied.
- **CLI.** `--ledger <path>` reads the file at startup (if it exists) as the seed for a fresh
  session. While the bridge is hosting, it rewrites the file after a short debounce whenever
  the ledger's content changes, using the same atomic temp + rename pattern as the state file
  and mode `0600`. The file stays **plain JSON**, deliberately: it is the interchange document
  people import, so it is not encrypted. Keep it private like the state file's content.

## Consequences

- Side boards with `keep` and the `ledger` field on `start` are additive; strings without
  `keep` and rooms that pass no ledger behave exactly as before.
- Ledger boards absent from a string are added by seeding, so a group that keeps an entry on a
  board another string omits still has a place to see it; a seed needing more than three
  boards is refused rather than dropping entries.
- Imported text is immutable in the room. If a group wants to change an imported decision, it
  writes a new entry on the board (or deletes the old one), so the record keeps the difference
  between what earlier people said and what this room decides.
- The bridge's ledger file is only as private as the file system; the ADR and the steward skill
  say so. The sealed state file remains the encrypted record; the ledger is the hand-carried
  excerpt.
- Engine tests cover author-only keep marks, open/done/dropped commitments, `ledgerOf`,
  round-trip through `ledgerSchema` and seeding, same-room versus pseudo-owner ownership,
  read-only imported text, delete rules, carried commitment marking and the `ledger-full`
  refusal. The bridge test covers the `--ledger` file write and restart seed; the web test
  covers download and import parsing.
