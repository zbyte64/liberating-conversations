# 42. Scoring artifacts and survey steps

## Context

`research/THEMES.md` §10.2 ranks two missing mechanics highest: a scoring artifact and a
survey step. `rating` already exists for 25/10 Crowdsourcing, but it is deliberately tied to
routing: one routed card per rater per round, a single 1–5 value, held until the countdown.
The techniques in the study need something wider: several named criteria per card, scales of
1–3, 1–5, 0–10 or red / amber / green (RAG), an optional derived sort key, and a fixed-question
survey whose answers are anonymous totals. Scores are ballots: they stay held until the
reveal, and the reveal shows the **spread per criterion** before any total (the existing rule:
use spread, not averages). The total is a sort key, never a verdict.

Surveys add a product decision the other artifact kinds do not have: D5 (a visible trail) and
D6 (opt-in sharing) pull against candour for health and wellbeing questions. A step may
declare itself anonymous, never by default, and must say so on the step and in the pre-start
run sheet. What anonymity means has to be honest. The engine has to keep one answer per person
so a re-answer replaces the previous one, and the room's events and state are sealed rather
than server-blind: every human device in the room receives the unredacted host state and the
raw `scored` events, not just the host. Anonymity is therefore a **view and export contract**,
like `held` (ADR 0028, ADR 0035 §3), not a secret ballot.

Two alternatives were considered and rejected:

- **Widen `rating`.** `rating` is validated by the step's `routing`, must be held, and its
  shape (one score per rater, 1–5) is what the 25/10 countdown reads. Widening it would make
  the routing rules conditional on scale and criteria, and risk changing 25/10's contract.
  Adding `score` as a sibling keeps `rating` and its countdown untouched.
- **A separate survey artifact kind and command.** A survey is the same per-person score
  record with fixed questions instead of cards: same command (`score`), same hold and reveal,
  same spread view and readable aggregate. Two kinds would duplicate all of that. `score`
  therefore has two mutually exclusive forms: `of` (score cards) or `questions` (a survey).

## Decision

### 1. One unrouted `score` artifact kind with two forms

`artifactKindSchema` gains `score`:

- **Cards:** `of` (a notes artifact of the same step) plus `criteria`, one to three unique
  `{ id, label, low?, high? }`. Each person scores every card on every criterion.
- **Survey:** `questions`, one to twelve unique `{ id, label }`, answered once each.
- Exactly one of `of` and `questions` is set. `criteria` is required on cards and forbidden on
  a survey; `total` is allowed on cards only; `anonymous: true` is allowed on a survey only.
- `scale` is required and is one of `'1-3'`, `'1-5'`, `'0-10'` or `'rag'`. Numeric scales
  accept whole numbers in range; RAG accepts the level names `'red'`, `'amber'`, `'green'`.
- `total` is optional: `'sum'` sums every criterion; `'difference'` is the first criterion
  minus the second and requires exactly two criteria. A total needs a numeric scale (it is
  rejected on RAG) and is computed from the spreads, so it is linear in the same counts.
- A score artifact is participant-scoped, like `choice`; each person's value is their own.
- `score` is a ballot kind for defaults (`isBallotArtifact`): held by default and revealed at
  step end unless `held`/`reveal` say otherwise. A step needs no `routing`; the routing and
  `rating` rules for 25/10 are unchanged.

The declaration is carried in plans (`plan-schema.ts`), string files
(`summarizeStructure` and `readStringFile`'s plan reader) and custom-structure reconstruction
(`plan-definition.ts`) as `of`, `scale`, `criteria`, `questions`, `total` and `anonymous`.

### 2. Command and stored value

A new `score` command (`contribute`, relayable with `relayFor`) writes one JSON record per
owner per step:

- cards: `{ "scores": { "<noteId>": { "<criterionId>": <level> } } }`
- survey: `{ "answers": { "<questionId>": <level> } }`

The command names `noteId` and `criterion` for a card score, or `question` for a survey
answer. It refuses an unknown/deleted card, an unknown criterion or question, a value outside
the declared scale, a mismatched form, and (through the normal guards) a closed step, an
excluded agent or an unwritable artifact. A second `score` for the same target replaces the
earlier level in the same record, and the record keeps the held flag while the artifact is
sealed. An anonymous survey refuses new answers once it is released or declared unheld in the
running step (`anonymous-closed`), so a late answer can never arrive already attributed; the
Team Pulse read/focus steps redeclare `pulse` unheld (the read surface is `readOnly`, and the
anonymous revealed panel shows no controls). The event is `scored { artifact, relayedBy? }`;
the reducer upserts it like `chose` and `placed`.

### 3. Spread first, total second

`summarizeScores` folds per-person and redacted records into counts per level. The engine
never computes a mean. A spread is the count per level in scale order, with the numeric min
and max for numeric scales. The derived total is calculated from those spreads only after the
values are open. `linesOf` (shared by summary screens, MCP views and exports) emits, in order:

1. one spread line per criterion (scoring form) or per question (survey), e.g.
   `“Ship it” — Impact: range 2–5 (3 answers: 2×1, 4×1, 5×1)` or `Direction: Amber 1, Green 1`;
2. the total as an explicit **sort key** line, only when declared and open;
3. per-person lines only when the artifact is not anonymous and its values are open.

**Minimum respondents.** An anonymous survey shows no totals for a question until at least
**3** people answered that question. `ANONYMOUS_SURVEY_MIN_RESPONSES = 3` in
`packages/engine/src/score.ts` is the one exported constant; `anonymousSurveyHiddenLine()`
is the one notice: “Fewer than 3 answers; totals stay hidden so nobody is singled out.” Below
the floor, `ScoreView` marks the spread `suppressed` (no count, min, max or distribution),
`linesOf` prints the notice instead of the spread, and the UI renders the notice. Redacted
aggregate records omit any question below the floor, so exports and agent snapshots cannot
carry a small-group total either.

`FlowView` gains `scores: ScoreView[]`. Each view carries the artifact declaration, whether it
is revealed, its items (cards in scoring form, questions in survey form), each item's own
levels for the viewer, the per-criterion spreads once revealed, and, when a total is declared,
the derived total and rank (items sorted by total descending only after the reveal). Raw score
records are not added to the generic `artifacts`, `harvest` or `priorRungs` lists, so the JSON
text and per-rater owners never leak through another surface.

A reusable `ScorePanel` renders the controls and the released spread view; it is used by the
new `score-board` surface and by `ArtifactPanels` for generic steps. Controls are ordinary
buttons (keyboard reachable, wrapped on narrow screens). RAG levels are rendered as glyph plus
word (`▼ Red`, `◆ Amber`, `▲ Green`) in ink, never colour alone; colour is not used because
`DESIGN.md` reserves amber for "now" and has no brand hue.

### 4. Anonymity is a view/export contract, not a secret ballot

A survey may declare `anonymous: true`. It is never the default, and a scoring-form artifact
cannot declare it. The step UI (`ScorePanel`), the pre-start run sheet / structure card and
facilitator copy announce it plainly: **names are never shown, only totals; it is not a secret
ballot, because every device in the room receives the raw answers.**

What the contract does:

- **Storage:** the engine keeps one record per owner so a re-answer replaces the previous one
  and the gate counts contributors. The room state and the raw `scored` events still contain
  the owner ids. Every human member receives the unredacted host state and raw events; the
  state host and anyone holding the room key can see them. This is stated in the ADR and in
  the announcement copy.
- **View:** `ScoreView` never carries other people's per-answer values, and an anonymous
  survey's revealed view carries aggregate spreads only (even the viewer's own selected levels
  are hidden after reveal; before reveal only their own selection is shown so they can answer).
  Below `ANONYMOUS_SURVEY_MIN_RESPONSES` the spread is marked `suppressed` and the panel shows
  the hidden notice.
- **Readable, agents and exports:** `linesOf` returns totals only for an anonymous survey
  (or the hidden notice below the floor). `redactForAgent` and `redactStateForViewer` replace
  all per-person records of an anonymous score artifact with one synthetic aggregate record
  (`owner: 'anonymous'`, `{ "aggregate": ... }`), omitting any question below the floor;
  `redactStateForViewer`/`redactForAgent` share `anonymizeScoreValues` from `privacy.ts`, and
  each value is resolved through its own entry's declaration. `redactEventForViewer` blanks
  `scored` event payloads for anonymous artifacts. MCP resources expose the aggregate `scores`
  view and the redacted session state. The engine's `isVisibleTo` still owns hold visibility;
  anonymity is applied at the same redaction boundary as held values.

What it does not do: it does not stop any device in the room (or a room-key holder or the
event log) from correlating a writer with a record — it is not encryption — and it cannot hide
a respondent's answer in a room of one. Facilitators should say so before using a pulse check.

### 5. Two shipped structures

- **Scored Options** (`scored-options`): write options → score every option on Ease
  (higher is easier, so every criterion points the same way), Impact and Fun (1–5, total
  `sum`, held until step end) → read the spread per criterion and sort by the total. Serves
  `ideas` / `choose`.
- **Team Pulse Check** (`team-pulse`): six fixed questions on a RAG scale declaring
  `anonymous: true` → read the aggregate spread (showing no totals below three answers) →
  agree one next step. Serves `understand` / `problem`. Attribution is our own pattern, no
  invented originator.

Both ship with `promise`, `tips`, per-step `say`, `serves` and `produces`, and the facilitator
playbooks are regenerated.

## Consequences

- The engine gains one artifact kind, one command and one event; 25/10's `rating`, routing and
  countdown are untouched. The web gains a `score-board` surface and shared `ScorePanel`.
- `score` is a gate-reactive command, so an async gate with a quorum closes as soon as the
  last required answer lands.
- A survey reuses hold, release, gate-contribution and export privacy; no second ballot path.
- `score` is intentionally participant-scoped and unrouted. Group-scoped scoring or routed
  card mills with criteria would be new decisions for later.
- Anonymous redaction changes the shape of an exported/served state: an anonymous score
  artifact appears as one aggregate record rather than per-person records (with questions
  below the three-answer floor omitted). The synthetic record is read by the same score
  summariser, so views, readable output and exports agree.
- Anonymous surveys are closed once released or declared unheld in the running step
  (`anonymous-closed`), so a late answer never arrives attributed; Team Pulse's `read` surface
  is `readOnly` and its `focus` panel hides controls once the anonymous survey is revealed.
- The generated JSON schemas (`spec/schemas/`) must be regenerated with
  `pnpm generate:schemas` before release; this ADR's schema changes are additive.
- Tests cover schema rejection edges (criteria count, unknown scale, difference without two
  criteria, total on RAG/survey, anonymous on cards), scoring and re-scoring, hold and
  release, spread per criterion and total ordering, anonymous aggregate-only readable/redacted
  state/event output, the three-answer floor, anonymous-closed refusal, async gate quorum
  closure on a score answer, and string-file round trips for the shipped structures.

## Amended — raw answers stay on the host and its standby

The original §4 said every device in the room receives the raw answers. That is no longer
true for an anonymous survey, and the step copy now says so:

> Anonymous — names are never shown, only totals. Only the host's device and its standby
> hold the raw answers.

- **Per-peer fan-out.** As soon as the room's string carries an anonymous score artifact
  (`hasAnonymousScore`), the state host stops room-wide event broadcasts and uses the same
  peer-by-peer path as guest mode (ADR 0047). Every non-host, non-deputy human member gets
  each `flow-event` batch passed through `redactEventForViewer(state, event, viewer)` and
  every snapshot/resync through `redactStateForViewer(state, viewer)`. A room with no
  anonymous score artifact keeps the ordinary broadcast path.
- **What a member holds.** A member's copy keeps their own per-person records (so their
  selection shows before the reveal and a re-answer still replaces it) beside one synthetic
  aggregate record (`owner: 'anonymous'`) of everyone else's records. `aggregateScoreText`
  records the number of other respondents and applies the three-answer floor using the
  member's own answers too; an aggregate is omitted from a member's copy when nobody else
  has answered. `redactEventForViewer` keeps a member's own `scored` events and replaces other
  people's with that aggregate record, so live totals stay current without ever carrying
  another person's `scored` payload. `stepStarted`, `sessionStarted` and `summarized` event
  artifact lists are redacted the same way.
- **Standby and migration.** The state host's device and the replicating deputy hold the
  raw room state because the deputy must be able to take over (ADR 0026). When the deputy
  changes, the new deputy is announced first and then handed a full raw snapshot; its view
  replica re-syncs from the host's raw snapshot as well. After a host migration the promoted
  host continues the per-peer redaction for every other member. Agents keep the
  `redactForAgent` boundary (aggregate-only anonymous scores).
- **Exports.** `session-export` already passes the exporter as `viewer`; it uses the same
  `redactStateForViewer`/`redactEventForViewer`, so a member's exported JSON keeps their own
  answers and the aggregate of the others, never another person's raw anonymous record.
- **What it still is not.** Anonymity remains a view/export contract, not encryption: the
  host's device and its standby hold the raw answers, and anyone who can read those devices
  or the room key on them can see them. It also does not stop a member from trying to infer
  who answered from timing or from the totals themselves; the floor hides small groups, not
  every correlation. Facilitators should still say plainly what is and is not protected.
