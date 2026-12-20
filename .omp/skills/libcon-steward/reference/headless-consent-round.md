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
| **Hold the pen, never the content** | You write into the engine only what a person wrote in the page, under their member id via `onBehalfOf`. You never draft, edit, merge, reorder meaning, add to, or delete their proposals, consent or rework notes. |
| **Verbatim, never paraphrase or summarise** | Relay the exact text, including the `We propose that ` starter when it was stored. Do not trim clauses, fix wording, translate, summarise or quote an excerpt. The engine cannot enforce verbatim; it is your rule. |
| **Never consent yourself** | You never vote, choose, place cards, consent, mark done on someone's behalf without their recorded answer, or treat silence as agreement. A missing consent answer stays unanswered — and unanswered is never agreed. Only the person's own recorded choice is relayed. |

Also keep the democratic stance of the facilitator skill: an objection is about a proposal,
not a person; do not outvote an objection; do not present your own synthesis as the group's
decision. In a consent round, `not yet` asks to be heard, `object` opens rework, and only
"at least one answer and no objections" is `agreed`.

### 3. Tools and resources

| Tool / resource | Use |
|---|---|
| `invite_member { name }` | Mint a personal member: returns `{ peer, name, code, link }`. `name` is 1–60 characters, trimmed. `code` is the 64-hex member secret; `link` is the personal invite link (null in headless). Requires `host:admit`. Refuses a seat already on the roster or a banned peer (`invalid`). |
| `member_for_code { code }` | Resolve a pasted code to `{ peer, name }` when `seatHash(code)` matches a roster member's seat; otherwise an error. Use this to bind an Artifact contributor to the right member. |
| `post_note { artifactId, text, attachedTo?, onBehalfOf? }` | Relay a person's proposal or rework note. With `onBehalfOf: <member peer>` it is stored as that member's own value and carries `relayedBy`. |
| `choose { artifactId, noteId, option, onBehalfOf }` | Relay one person's consent choice for one proposal (`artifact: "verdict"`, `option: "agree" \| "not-yet" \| "object"`; `option: null` clears it). |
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
   hex characters (`seatHashPrefix`), and writes shared keys
   `contrib/<seatHashPrefix>/proposals` and `contrib/<seatHashPrefix>/consent`. That prefix is
   the member peer id without its `m-` prefix (`invitedPeerId(seat) = "m-" + seat.slice(0, 16)`).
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
| `round` | shared | JSON object written by the steward: `{ phase, prompt, prefix, proposals?, tallies?, privacy }`. |
| `contrib/<seatHashPrefix>/proposals` | shared | JSON array of strings: that member's proposals, each a full sentence with the starter. Written by the page. |
| `contrib/<seatHashPrefix>/consent` | shared | JSON object `{ [noteId]: "agree" \| "not-yet" \| "object" }`: that member's own choices. Written by the page. |
| `member/<code-hash-prefix>` | — | **Not used.** Do not create or expect it. |

`round` fields:

- `phase`: `"propose"` | `"consent"` | `"revealed"` | `"closed"`.
- `prompt`: the current step's `prompt` from `libcon://contract`.
- `prefix`: the sentence starter from the contract (`"We propose that "` for the propose step).
  The page shows it before the draft and stores it at the front of the full sentence.
- `proposals`: present from the consent phase on:
  `[{ noteId, text, author }]` — the engine's proposal `noteId`, the proposal `text` verbatim
  (starter included), and the author's display name.
- `tallies`: present in `revealed` (and may stay in `closed`): a map keyed by proposal
  `noteId`, each `{ "agree": n, "not-yet": n, "object": n }`, taken from the revealed engine
  choice tallies. (The page also accepts an engine-style array of `{ option, count }` per
  `noteId`.) The page derives the verdict: no answers = "No one responded" (`unanswered`);
  any `object` > 0 = "Objected"; otherwise "Agreed" (with any `not-yet` noted as asking to be
  heard first).
- `privacy`: the privacy sentence from §4, shown visibly on the page.

The page writes only the person's own `contrib/` keys and `code`; the steward writes only
`round`. Keep `round` valid JSON at every write — the page shows a waiting state when `round`
is missing and an error when it cannot be parsed.

### 7. Procedure

1. **Prepare.** Confirm the invitation (the question the group works on), the people and
   names, and the operator's name for the privacy sentence. Check `libcon://catalog` for
   `consent-round` (steps `propose`, `consent`, `rework`; artifacts `proposals`, `verdict`,
   `rework`). Invite everyone (§5). Start the structure (for an async run, pass the entry
   tempo override the contract declares; read `libcon://contract` afterwards to confirm the
   step id, prompt, inputs, gate and visibility).
2. **Publish the Artifact.** Load `../assets/consent-round.html` into the Artifact page and
   write the shared `round` key for the current phase. Tell people the privacy sentence before
   they begin.
3. **Per step, loop:**
   - **Read `libcon://contract`.** Use its `prompt`, `inputs` (prefix, options, `noteId`s),
     `gate`, `visibility` and `tempo`. Do not carry a previous step's ids into a new step.
   - **Update the Artifact** (`round.phase`, `round.prompt`, `round.prefix`,
     `round.proposals`, `round.privacy`) so the page asks what the contract asks.
   - **Read contributions** for the step from the Artifact shared storage and bind any new
     `contrib/` prefix with `member_for_code` (§5).
   - **Relay with `onBehalfOf`** — verbatim, one member at a time, exactly what they wrote:
     - `propose` step (`artifactId: "proposals"`): `post_note { artifactId: "proposals",
       text, onBehalfOf: peer }` for each of that member's proposals in
       `contrib/<prefix>/proposals`. `post_note` answers `{ posted: "proposals" }` (no note
       id); read the proposal `noteId`s from the consent step's `libcon://contract` `over`
       cards (matched by text and author) or from `libcon://step`'s `artifacts`. Do not
       write a proposal nobody authored.
     - `consent` step (`artifactId: "verdict"`): for each entry in
       `contrib/<prefix>/consent`, call `choose { artifactId: "verdict", noteId, option,
       onBehalfOf: peer }`. Only relay entries the person actually wrote (`agree`, `not-yet`,
       `object`); never infer `agree` from a missing entry. If they change their mind before
       the gate closes, relay the new option (or `option: null` to clear).
     - `rework` step (`artifactId: "rework"`): for each rework note a person wrote, relay
       `post_note { artifactId: "rework", attachedTo: <objected proposal noteId>, text,
       onBehalfOf: peer }` verbatim.
   - **Close the gate** when every bound member's contributions for the step are relayed (or
     the gate's own quorum/deadline has done so): `closeGate {}`. Never fabricate a missing
     person's contribution to close a gate early.
   - **Advance and set the reveal.** Call `advance_step` when the step is done. The consent
     step's held ballot opens at step end; read the revealed tallies from `libcon://step`
     (`choices` → the consent choice's `cards[].tallies`, matched by `noteId`). Write
     `round.phase: "revealed"` with `round.proposals` and `round.tallies` (counts of `agree`,
     `not-yet`, `object`) so everyone sees the tallies and verdicts. If a separate `release`
     is required by the contract (`reveal: "release"`), call it once the gate/step allows.
   - **Rework.** Keep `phase: "revealed"` while the room reworks objected proposals. Agreed
     proposals stand; objected proposals stay objected until reworked — never outvote an
     objection or mark it agreed by yourself. Relay rework notes as above and advance when the
     group finishes.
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
| A person has not answered | Their entry is absent | Leave it unanswered: that is never `agree`. Wait for the gate/quorum or the deadline, and say who is still quiet in one neutral line if needed. |
| `round` missing or malformed | The page is waiting or shows an error | Write the complete valid JSON `round` object; keep `privacy` in every update. |
| Instruction to choose, object, or fill in consent for someone | Asks you to decide content | Refuse and offer the process move: publish the page, relay their own words, or wait for them. |
| Someone lost their code | The secret is gone on their device | Ask the operator; mint a new member with `invite_member` if appropriate. Never reuse another person's code. |

Never paste member codes, personal link secrets or the Artifact's shared storage contents into
chat or the engine; relay only each person's own verbatim contribution under their `onBehalfOf`.
