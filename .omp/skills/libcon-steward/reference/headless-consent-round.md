# Headless Consent Round (reference)

This reference is the headless Consent Round procedure for the
[libcon-steward](../SKILL.md) skill: the D4 rules, energy rules, `libcon://progress`,
`record_reach`, channel tiers and runtime notes are in `SKILL.md`. The rules below are the
Consent Round's own and apply unchanged whenever a round runs through an Artifact page.

## Stewarding a headless Consent Round

A headless Consent Round has no live room page and no relay connection. People work in one
self-contained **Artifact page** (`../assets/consent-round.html`), each person pastes a personal
member code once, and you — the steward — read what they wrote from the Artifact's storage and
carry it into the engine with proxy authorship (`onBehalfOf`). You hold the process; the people
hold every word and every decision.

Joining, the bridge, admission and the tool reference are in the instance's guide at
`<origin>/agent.md`. Read it first if you have not joined yet. This reference starts once the
bridge is running.

### 1. Experimental status

Headless mode is the bridge's experimental `--headless` flag. It makes the bridge the state
host and room owner **in-process, with no relay connection**:

- It implies `--host` and is incompatible with an invite argument and with `--relay`.
- It generates a room id and key only to build personal links; the flow transport is
  in-process, there are no peers, and presence is empty.
- It holds every capability, including the tenth capability, `relay`.
- `invite_member` returns `link: null` in headless mode (no relay serves the room); the
  personal **code** is how people reach the round, through the Artifact page.

On an ordinary (networked) bridge, `relay` is not in any default scope: the host must grant it
before `onBehalfOf` works. If a command is refused for a missing capability, do not retry;
report what you need (see §8).

Start a headless steward with:

```sh
node libcon-bridge.mjs --headless --name '<Steward>'
```

Add `--http <port>` if you are driving the bridge over plain HTTP/curl instead of MCP stdio.
To keep the room across restarts, add `--state <path>` (see `SKILL.md` §9).
Read `libcon://contract` (or `GET /resources/contract`) before every step. If the running
bridge or the Artifact page disagrees with this skill, say so to the operator and stop rather
than inventing a workaround.

### 2. The D4 rules (non-negotiable)

| Rule | What it means in practice |
|---|---|
| **Hold the pen, never the content** | You write into the engine only what a person wrote in the page, under their member id via `onBehalfOf`. You never draft, edit, merge, reorder meaning, add to, or delete their proposals, consent, clarifying questions, reactions, amendment notes or confirmations. |
| **Verbatim, never paraphrase or summarise** | Relay the exact text, including the `We propose that ` starter when it was stored. Do not trim clauses, fix wording, translate, summarise or quote an excerpt. The engine cannot enforce verbatim; it is your rule. |
| **Never consent yourself** | You never vote, choose, place cards, consent, mark done on someone's behalf without their recorded answer, or treat silence as agreement. A missing consent answer stays unanswered — and unanswered is never agreed. Only the person's own recorded choice is relayed. |

Also keep the democratic stance of the facilitator skill: an objection is about a proposal,
not a person; do not outvote an objection; do not present your own synthesis as the group's
decision. In a consent round (ADR 0049), `not yet` asks to be heard and returns the proposal
to clarifying questions, `object` opens resolve (an amendment plus the two-sided check: the
objector chooses `agree` on the new version and the proposer confirms it), and only every
eligible person agreeing on the current version is `agreed`. Unanswered stays **"No answer
yet"** and is never shown or recorded as `not-yet`; silence is never consent unless the room
itself agreed a lazy-consent rule carried in the ledger.

### 3. Tools and resources

| Tool / resource | Use |
|---|---|
| `invite_member { name }` | Mint a personal member: returns `{ peer, name, code, link }`. `name` is 1–60 characters, trimmed. `code` is the 64-hex member secret; `link` is the personal invite link (null in headless). Requires `host:admit`. Refuses a seat already on the roster or a banned peer (`invalid`). |
| `member_for_code { code }` | Resolve a pasted code to `{ peer, name }` when `seatHash(code)` matches a roster member's seat; otherwise an error. Use this to bind an Artifact contributor to the right member. |
| `post_note { artifactId, text, attachedTo?, review?, driver?, rule?, onBehalfOf? }` | Relay a person's proposal, clarifying question, reaction or amendment note. With `onBehalfOf: <member peer>` it is stored as that member's own value and carries `relayedBy`. A proposal's optional `review` (YYYY-MM-DD), `driver` and `rule: "lazy-consent"` are relayed only when the person wrote them. |
| `choose { artifactId, noteId, option, onBehalfOf }` | Relay one person's consent choice for one proposal (`artifact: "verdict"`, `option: "agree" \| "not-yet" \| "object"`; `option: null` clears it), or their amendment strategy choice on the resolve step. The engine stamps the proposal version. |
| `confirm_proposal { artifactId, noteId, version?, onBehalfOf }` | Relay the proposal author's own confirmation of an amended proposal's current version (the proposer's half of the two-sided check). Never confirm for them. |
| `record_decisions { proposals, boardId? }` | Record the agreed proposals as decisions onto the Decisions side board or the step's decisions list (`facilitate`); idempotent and follows the tally, so never use it to add a proposal that was not agreed. |
| `vote`, `place_card` | Relay a person's dot/placement when another structure's contract asks for them (`onBehalfOf`). |
| `markDone { done, onBehalfOf? }` | Relay a person's own done mark on an async gate. |
| `closeGate {}` | Close the current async step's gate by hand (`facilitate`); the step stays until advanced. |
| `advance_step { action? }` | Move on (`advance`, `finish`, `next`). Leaving a step opens its step-end-held ballots so tallies can be read. |
| `release { artifactId, stepId? }` | Release a held ballot whose reveal is `release` (check the contract). |
| `libcon://progress` | The current step's completion projection: humans only, counts only (`contributed`, `done`, `invited`, `nudged`, `lastDigestAt`); no text, ids, options or tallies and no held values. Use it for nudges and digests, not for content. |
| `record_reach { peer, kind }` | Record a `nudge` or `digest` before sending it (`facilitate`); refused if already nudged this step run, on a sync or closed-gate step, or a digest within 24 h. If refused, do not send. |
| `libcon://contract` | The current step contract as pure data: `structureId`, `structureName`, `stepId`, `stepTitle`, `prompt`, `reentry`, `cost`, `visibility`, `tempo`, `gate`, `inputs`, and `unsupported` when a step cannot be expressed. An input is `text`, `choose`, `vote` or `place`, with its `artifactId`, `label`, `held` and `reveal`; `choose` lists the options and `over` cards. |

`onBehalfOf` is mapped to the engine's `relayFor` and is mutually exclusive with `forOwner`
(`invalid`). The target must be a member (not an agent, not banned). On an
`agents-excluded` step an agent is refused content relay (`agents-excluded`); on those steps
the contract still states the ask, with empty `over` lists. You may also read
`libcon://session`, `libcon://step`, `libcon://artifacts`, `libcon://activity`,
`libcon://catalog` and `libcon://usage` like any other bridge agent.

### 4. Tell people the privacy sentence

Before anyone writes, tell the group in plain words, and put the same sentence in the
Artifact's `round.privacy`:

> Your answers are stored in the Artifact, readable by the operator; sealing is a rule of the
> page, not encryption.

Replace "the operator" with the operator's name or role if you know it. Make clear:

- The Artifact page shows each viewer only their **own** consent choices until the steward
  publishes the `revealed` phase. That seal is the page's rule (and the steward's rule), not
  cryptography: anyone who can read the Artifact's shared storage can read every
  `contrib/` key, and the operator can read the Artifact storage.
- Give each person their member code privately (direct message, not group chat). Never put a
  code in `round`, in chat, in the engine, or in any shared log. Never share one person's
  proposals or answers with another before the reveal.

### 5. Binding people by code

1. Call `invite_member { name }` once per person. Keep the returned `code` and `peer` in your
   own notes, not in shared storage or the room.
2. Send each person their code privately and the published Artifact page
   (`../assets/consent-round.html`).
3. The page trims the code, hashes it with SHA-256 via `crypto.subtle`, takes the first 16
   hex characters (`seatHashPrefix`), and writes shared keys under
   `contrib/<seatHashPrefix>/` for the phase (proposals, questions, replies, reactions,
   consent, reconsent, amendments, proposalEdits, confirmations). That prefix is the member peer
   id without its `m-` prefix (`invitedPeerId(seat) = "m-" + seat.slice(0, 16)`).
4. In the Artifact's shared storage, list the `contrib/` keys. For each new prefix, match it
   against the codes you issued and confirm the binding with `member_for_code { code }`, which
   returns `{ peer, name }`. Bind `prefix → peer → name` in your own notes. If `member_for_code`
   refuses, do not guess or bind to another member: tell the person their code is not on this
   round's roster and re-invite them if the operator agrees.

The page never reads anyone else's consent file before the reveal, and you relay only the
named member's contributions under that member's `onBehalfOf`.

### 6. Storage key schema (the contract between page and steward)

All Artifact storage values are **text** (`window.storage.get/set/delete/list(key, shared)`;
`shared = true` for shared keys, `false` for personal). `get` of a missing key throws; treat a
throw as "not written yet" when reading, never as an error to show people. The page polls the
shared `round` key every few seconds, so updating `round` is how you drive the page.

| Key | Shared? | Value |
|---|---|---|
| `code` | personal | The person's member code, trimmed. Written once when they paste it; kept on their device. Never shared. |
| `round` | shared | JSON object written by the steward (fields below). |
| `contrib/<seatHashPrefix>/proposals` | shared | JSON array of strings: that member's proposals, each a full sentence with the starter. Written in `propose`. |
| `contrib/<seatHashPrefix>/questions` | shared | JSON array `{ proposalId, text }`: that member's clarifying questions, hung on a proposal. |
| `contrib/<seatHashPrefix>/replies` | shared | JSON array `{ replyTo, proposalId, text }`: the proposal author's replies to question note ids (`replyTo`). |
| `contrib/<seatHashPrefix>/reactions` | shared | JSON object `{ [proposalId]: text }`: that member's reaction to each proposal (hold opinions for this step). |
| `contrib/<seatHashPrefix>/consent` | shared | JSON object `{ [noteId]: { option: "agree" \| "not-yet" \| "object", version } }`: that member's consent verdict stamped with the proposal version it answers. A legacy plain option string reads as version 1. |
| `contrib/<seatHashPrefix>/reconsent` | shared | Same shape as `consent`, for the `reconsent` artifact and its current proposal versions. |
| `contrib/<seatHashPrefix>/amendments` | shared | JSON array `{ key, proposalId, text, strategy }`: that member's amendment notes and chosen strategy (`modify` \| `shorter-term` \| `measure` \| `defer`). |
| `contrib/<seatHashPrefix>/proposalEdits` | shared | JSON object `{ [noteId]: text }`: the proposer's amended text for a versioned proposal. |
| `contrib/<seatHashPrefix>/confirmations` | shared | JSON object `{ [noteId]: version }`: the proposer's own confirmation of the current proposal version (the two-sided check). |
| `member/<code-hash-prefix>` | — | **Not used.** Do not create or expect it. |

`round` fields (all optional except `phase` and `privacy` as needed):

- `phase`: `"propose"` | `"clarify"` | `"reactions"` | `"consent"` | `"resolve"` | `"reconsent"`
  | `"decide"` | `"revealed"` (legacy) | `"closed"`.
- `prompt`: the current step's `prompt` from `libcon://contract`.
- `prefix`: the sentence starter from the contract (`"We propose that "` for `propose`).
- `privacy`: the privacy sentence from §4, shown visibly on the page.
- `proposals`: `[{ noteId, text, author, owner, version?, driver?, review?, rule?, confirmed?,
  outcome?, noAnswer?, lazyConsent?, superseded? }]` — the engine's live proposal cards
  verbatim, with the owner peer id so the page shows the proposer's edit/confirm controls to
  the right person.
- `questions`: `[{ noteId, proposalId, text, author, owner }]`; `replies`:
  `[{ noteId, replyTo, proposalId, text, author, owner }]` — published after relaying so the
  author can answer under each question.
- `reactions`: `[{ noteId, proposalId, text, author, owner }]` — published after the step's
  reactions are released (optional during the held step).
- `amendments`: `[{ noteId, proposalId, text, author, owner, strategy, strategyLabel? }]`.
- `decisions`: `[{ noteId, text, author?, review?, rule? }]` — recorded decisions for the
  `decide` phase.
- `tallies`: map keyed by proposal `noteId`. Each entry accepts the legacy counts
  `{ agree, "not-yet", object }`, an engine-style `{ tallies: [{ option, count }] }`, or the
  richer `{ tallies?, outcome?, noAnswer?, lazyConsent?, superseded?, version?, confirmed? }`.
  Outcomes: `agreed`, `clarify`, `objected`, `awaiting`, `deferred`, `waiting`,
  `unanswered`, `pending`. No answer is never shown as `not-yet` or consent.
- `people`: `{ [peer]: name }` — lets the page name no-answer and lazy-consent people.
- `options`: the consent options from the contract (defaults to Agree / Not yet / Object);
  `strategyOptions`: the strategy options from the contract.
- `lazyConsentRule`: `{ text, by? }` only when the room itself agreed a lazy-consent rule and
  the step applies it; the page shows it on that consent step.
- `loop`: `{ max?, passes? }` from the published loop rule (for example `{ max: 3 }`); the page
  shows the bound on `consent`/`reconsent`/`resolve`.

The page writes only the person's own `contrib/` keys and `code`; the steward writes only
`round`. Keep `round` valid JSON at every write — the page shows a waiting state when `round`
is missing and an error when it cannot be parsed.

### 7. Procedure

1. **Prepare.** Confirm the invitation (the question the group works on), the people and
   names, and the operator's name for the privacy sentence. Check `libcon://catalog` for
   `consent-round` (steps `propose`, `clarify`, `reactions`, `consent`, `resolve`, `reconsent`,
   `decide`; artifacts `proposals`, `questions`, `reactions`, `verdict`, `amendments`,
   `strategy`, `reconsent`, `decisions`; loops carry `max`, default 3). Invite everyone (§5).
   Start the structure (for an async run, pass the entry tempo override the contract declares;
   each async consent choice must use gate `silence: "not-yet"`; read `libcon://contract`
   afterwards to confirm the step id, prompt, inputs, gate and visibility).
2. **Publish the Artifact.** Load `../assets/consent-round.html` into the Artifact page and
   write the shared `round` key for the current phase. Tell people the privacy sentence before
   they begin.
3. **Per step, loop:**
   - **Read `libcon://contract`.** Use its `prompt`, `inputs` (prefix, options, `noteId`s,
   `lazyConsentRule`), `gate`, `visibility` and `tempo`. Do not carry a previous step's ids
   into a new step.
   - **Update the Artifact** (`round.phase`, `round.prompt`, `round.prefix`,
     `round.proposals`, `round.people`, `round.options`, `round.strategyOptions`,
     `round.lazyConsentRule`, `round.loop`, `round.privacy`) so the page asks what the contract
     asks.
   - **Read contributions** for the step from the Artifact shared storage and bind any new
     `contrib/` prefix with `member_for_code` (§5).
   - **Relay with `onBehalfOf`** — verbatim, one member at a time, exactly what they wrote:
     - `propose` (`artifactId: "proposals"`): `post_note { artifactId: "proposals", text,
       review?, driver?, rule?, retires?, onBehalfOf: peer }` for each of that member's
       proposals in `contrib/<prefix>/proposals`. A proposal may carry `retires` only when the
       artifact declares `retires: true`; it is versioned with the card. Do not write a
       proposal nobody authored.
     - `clarify` (`artifactId: "questions"`): relay each `questions` entry with
       `post_note { artifactId: "questions", attachedTo: proposalId, text, onBehalfOf }`; read
       the question `noteId`s from `libcon://step`. Relay each `replies` entry with
       `post_note { artifactId: "questions", attachedTo: proposalId, replyTo, text,
       onBehalfOf }` (the artifact hangs on proposals, so a reply still names its proposal).
       The proposal's author answers; publish the new questions and replies into `round`.
     - `reactions` (`artifactId: "reactions"`): for each `[proposalId, text]` in
       `contrib/<prefix>/reactions`, relay `post_note { artifactId: "reactions",
       attachedTo: proposalId, text, onBehalfOf }`. They stay held until the step ends; publish
       them in `round.reactions` once released if useful.
     - `consent` / `reconsent` (`artifactId: "verdict"` / `"reconsent"`): for each
       `[noteId, choice]` in `contrib/<prefix>/consent` or `/reconsent`, relay `choose` only
       when `choice.version` matches the proposal's current version; `option: null` clears.
       Never infer `agree` from a missing entry and never turn a missing entry into `not-yet`.
       For an older version, ask the person to choose again instead of relaying the stale cast.
     - `resolve` (`artifactId: "amendments"`, strategy choice `"strategy"`): relay each
       `amendments` entry with `post_note { artifactId: "amendments", attachedTo: proposalId,
       text, onBehalfOf }`; read the amendment `noteId` from `libcon://step` and relay its
       `strategy` with `choose { artifactId: "strategy", noteId: amendmentId, option:
       strategy, onBehalfOf }`. Relay each `proposalEdits` entry with `edit_note { artifactId:
       "proposals", noteId, text, onBehalfOf: proposer }` — a changed text creates a new
       version, and old verdicts stay in the trail but stop counting. Relay each
       `confirmations` entry with `confirm_proposal { artifactId: "proposals", noteId,
       version, onBehalfOf: proposer }` (never confirm for them). Relay current-version
       choices from `/consent` with `choose { artifactId: "verdict", ... }` so an objector can
       clear their objection; a proposal resolves only when the objector clears and the
       proposer confirms. Publish the updated proposals (version/confirmed), amendments,
       tallies and loop bound in `round`.
     - `decide`: agreed proposals are recorded automatically when this step opens, with their
       review dates, on the Decisions side board when the room has one and in the step's
       `decisions` list. Read them from `libcon://step` and publish `round.decisions`. Never
       call `record_decisions` to retire anything — `retires` belongs only to the proposal
       card; `record_decisions` is allowed only on a step that declares recording and only
       while no consent choice over those proposals is held or gate-open.
   - **Close the gate** when every bound member's contributions for the step are relayed (or
     the gate's own quorum/deadline has done so): `closeGate {}`. Never fabricate a missing
     person's contribution to close a gate early.
   - **Advance and publish.** Call `advance_step` when the step is done. Leaving a step opens
     its step-end-held ballots (reactions, verdicts, re-consent) so tallies can be read. Publish
     the next phase (`clarify` after `not-yet`, `resolve` on an objection, `reconsent` for
     unresolved proposals, `decide` at the end) with the live `proposals`, `tallies` (counts or
     engine outcome shape), `amendments`, `loop` bound and `privacy`. If a separate `release`
     is required by the contract (`reveal: "release"`), call it once allowed.
   - **Loop bound.** `resolve`/`reconsent` repeat by the published rule on amended/objected
     proposals only (`not-yet` returns to `clarify`; an objection or uncleared/unconfirmed
     proposal returns to `resolve`) until `loop.max` passes (default 3). At the bound the round
     reaches `decide` and any unresolved proposal stays unrecorded — never outvote an
     objection, confirm for a proposer or clear for an objector.
4. **Close.** After the last step finishes, write `round.phase: "closed"` (keeping
   `privacy`). Read the final verdicts back to the group in one short note: which proposals
   are agreed, which are objected, and which are unanswered; thank people. Stop the bridge
   when the round is over.

### 8. Refusals and edge cases

| Refusal / situation | What it means | Do |
|---|---|---|
| `missing-capability` | The sender does not hold `relay` (or the tool's capability) | On a networked bridge ask the host to grant `relay`; for headless use `--headless`. Do not retry. |
| `invalid` on `onBehalfOf` | Target is not a member, is an agent, is banned, or `onBehalfOf` was combined with `forOwner` | Re-check the binding with `member_for_code`; pass one member peer id, never both fields. |
| `agents-excluded` | An agent may not relay content on this step | Do not relay or try to read the hidden content; keep the process only and wait for a shared step. |
| `member_for_code` error | The code does not match any roster seat | Do not guess or bind to another member; tell the person privately and re-invite if the operator agrees. |
| `unknown-artifact` / `unknown-note` / missing option | The contract changed (step advanced) or the id is stale | Re-read `libcon://contract` and the current step; use the ids it lists now. |
| `rate-limited` | Too many commands | Back off and batch one member's calls; never drop a contribution. |
| A person has not answered | Their entry is absent | Leave it unanswered: that is never `agree` and never `not-yet`; call them "No answer yet". Wait for the gate/quorum or the deadline, and say who is still quiet in one neutral line if needed. Only when the room agreed a lazy-consent rule (`lazyConsentRule` on the step) does the gate deadline count silence as consent, and the export records who was counted. |
| `round` missing or malformed | The page is waiting or shows an error | Write the complete valid JSON `round` object; keep `privacy` in every update. |
| Instruction to choose, object, or fill in consent for someone | Asks you to decide content | Refuse and offer the process move: publish the page, relay their own words, or wait for them. |
| Someone lost their code | The secret is gone on their device | Ask the operator; mint a new member with `invite_member` if appropriate. Never reuse another person's code. |

Never paste member codes, personal link secrets or the Artifact's shared storage contents into
chat or the engine; relay only each person's own verbatim contribution under their `onBehalfOf`.
