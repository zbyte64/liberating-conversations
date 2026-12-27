# 62. Relayed answers: expansion, process-change and prompt answers travel by relay

Status: accepted. Supersedes in part ADR 0053 §3 (no MCP tool for `answerExpansion`),
ADR 0054 §1 and §4 (no tool for answering a process change) and ADR 0056 §1 (an agent answers
prompts only for itself).

## Context

ADR 0037 created relay so that a person can take part in a room from wherever they already
are, such as chat, email or a steward's digest, without opening our interface. A relayed
write is the person's own input. The engine validates it as if they had sent it, stores it as
theirs and stamps `relayedBy`. "A relayed ballot is the person's." `choose`, `vote`,
`giveConsent` and `confirmProposal` are relayable on that basis.

Three answer commands were left out:

- `answerExpansion`, the room's consent to an agenda expansion (ADR 0053);
- `answerProcessChange`, the room's consent to a process change (ADR 0054);
- `answerPrompt`, a one-tap prompt answer (ADR 0056).

Those records mixed up two rules: "an agent never answers for itself", which is right, and
"nobody's answer may arrive through an agent", which is not. As a result, a member who joined
through a personal link and a steward could agree to a Consent Round proposal from their own
channel, but could not agree to running the agenda that came from it, or to extending a step.
They had to come into our interface to do that, which defeats the purpose of relay. The
capacity answer in ADR 0059 and the frame answer in ADR 0058 have the same need.

## Decision

1. `answerExpansion`, `answerProcessChange` and `answerPrompt` accept an optional
   `relayFor`, and join `RELAYABLE_COMMANDS`. A relayed answer goes through the ADR 0037
   path unchanged:
   - the sender needs `relay`;
   - the target must be an admitted, non-banned human member;
   - the target, not the sender, must hold the command's capability (`contribute`);
   - an agent cannot relay a prompt answer on an `agents-excluded` step. Process-change and
     expansion answers are about the process, not the step's content, and agents already read
     them by name, so like `giveConsent` they are not stopped by the exclusion;
   - the handler runs as the target, so eligibility, tally and objection rules are the
     same as for the person's own tap.
2. Agents still never answer for themselves. The engine keeps refusing an agent author on
   `answerExpansion` and `answerProcessChange` with `invalid`. A relay target can never be an
   agent.
3. `expansionAnswered`, `processAnswered` and `promptAnswered` carry `relayedBy`. The stored
   expansion and process-change answers keep it too. A rekey moves `relayedBy` with the other
   peer ids.
4. Visibility follows each answer's own privacy:
   - **Process-change and expansion answers are public with names.** The relay is public as
     well. The activity log credits the person ("Ada agreed on: …, relayed by Steward") and
     the Markdown export adds "(relayed by …)" beside the name.
   - **Prompt answers are counts only** (ADR 0056). A redacted `promptAnswered` drops
     `relayedBy` along with `peer` and `answer`. Otherwise "the steward relayed an answer"
     next to a count change would reveal whose answer it was. The person sees their own.
5. MCP tools:
   - `answer_process_change { changeId, option, onBehalfOf }` and
     `answer_expansion { proposalId, option, onBehalfOf }`. Both require `onBehalfOf`, so
     neither has a form in which the agent answers for itself.
   - `answer_prompt` gains an optional `onBehalfOf`.
   - Tool descriptions and the bridge instructions repeat the ADR 0037 rule: relay only an
     answer the person gave, verbatim, and never infer one from silence.

## Consequences

- A member who never opens the web app can take part in every consent question the room
  asks, provided a relaying agent the host trusted with `relay` delivers it.
- More of the room's decisions now pass through an agent's hands. As in ADR 0037, the engine
  cannot check that an agent relays only real answers. The safeguards are `relayedBy` on
  every public answer, the explicit `relay` grant, and the skills.
- The facilitate and steward skills no longer say agents never relay these answers. They say
  agents never give them for themselves.
- Tests cover:
  - each command relayed as the target;
  - refusal without `relay`, for an agent target, and on an `agents-excluded` step;
  - agents still refused when answering for themselves;
  - a relayed answer completing a process change and applying it;
  - `relayedBy` in state, activity and export;
  - redaction dropping `relayedBy` from other viewers' copies of `promptAnswered`;
  - the new MCP tools.
