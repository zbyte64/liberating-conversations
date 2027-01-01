/**
 * The files a model-assembly run leaves in its run directory, shared by `run.ts` (writer) and
 * `audit.ts` (reader). Everything is plain JSON or JSON Lines so a run can be re-audited, diffed
 * or read by hand long after the room is gone.
 *
 *   run.json            RunInfo
 *   string.json         the LS string that ran (parsed form)
 *   turns.jsonl         one TurnRecord per seat per turn
 *   steps.jsonl         one StepRecord per step visit
 *   state.json          the state host's final SessionState (every value, with its owner)
 *   events.json         the state host's numbered event log
 *   resources/*.json    final libcon:// resources read by the facilitator (session, activity…)
 *   transcripts/<seat>/<NNN>-<label>.jsonl   the seat's own JSON stream for that turn
 *   reviews/<seat>.json the seat's end-of-run design review (review-schema.json)
 *   caller/             the caller's desk, when `--caller` seated one (see caller.ts)
 *   report.md, metrics.json                 written by audit.ts
 */

/** A conversation that can be continued, with what it had cost and written so far. */
export interface AgentSession {
  /** Claude Code's session id; empty for omp, which goes by directory. */
  readonly id: string;
  readonly usd: number;
  readonly output: number;
}

/** One seat of the assembly: who it is in the room and which model answered for it. */
export interface SeatInfo {
  /** Stable file-safe id, e.g. `seat-a`. */
  readonly slug: string;
  /** The name the room shows (a neutral `Seat A` when the roster is blind). */
  readonly display: string;
  /** The roster's own name for the seat, e.g. `Opus`. */
  readonly name: string;
  /** The roster's model: `sonnet` (Claude Code) or `provider/model` (omp); see `agents.mjs`. */
  readonly model: string;
  /** The full id behind a Claude alias at the time of the run, e.g. `claude-sonnet-5-6`. */
  readonly answeredBy?: string;
  /** The seat's Claude Code conversation, to continue it after the run. */
  readonly session?: AgentSession;
  /** The model id the seat declared to the room (a blind label when the roster is blind). */
  readonly declaredModel: string;
  readonly thinking?: string;
  /** The seat of whoever started the run (`--caller`), not of a roster model. */
  readonly caller?: true;
  /** The seat's peer id in the room. */
  readonly peerId: string;
}

export interface RunInfo {
  readonly runId: string;
  readonly startedAt: string;
  endedAt?: string;
  /** How the run ended: the string finished, the frame was not agreed, a guard tripped… */
  outcome?: 'completed' | 'frame-not-agreed' | 'turn-limit' | 'aborted' | 'error';
  error?: string;
  readonly base: string;
  readonly roomId: string;
  /** The invite link (it carries the room key; the room is ephemeral and local). */
  readonly invite: string;
  readonly stringFile: string;
  readonly stringId: string;
  readonly rosterFile: string;
  readonly blind: boolean;
  readonly operator: string;
  readonly facilitatorPeer: string;
  /** Roster models that did not answer the preflight, with the provider's error. */
  readonly skipped: readonly {
    readonly name: string;
    readonly model: string;
    readonly error: string;
  }[];
  seats: readonly SeatInfo[];
  /** Who the caller was, when `--caller` seated one; it is in `seats` only as a participant. */
  readonly caller?: {
    readonly slug: string;
    readonly display: string;
    readonly roles: readonly string[];
  };
  readonly options: Readonly<Record<string, unknown>>;
}

/** One MCP tool call a seat made in a turn, as its transcript recorded it. */
export interface ToolCallRecord {
  /** The bridge tool name, without the agent's MCP prefix. */
  readonly name: string;
  readonly args: unknown;
  readonly isError: boolean;
  /** The first 400 characters of the result (a refusal names its reason). */
  readonly result: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
}

/**
 * `process`: an extra turn to answer an open process change before the step moves on.
 * `answer`: an extra turn for the seats that have not answered an open consent proposal.
 * `reply`: an extra turn for a seat whose own card got a reply or attached card in the step.
 * `facilitate`: the co-facilitating caller is asked before the room moves on.
 */
export type TurnPhase = 'frame' | 'step' | 'process' | 'answer' | 'reply' | 'facilitate' | 'review';

export interface TurnRecord {
  /** Global turn number across the run (all seats of one step share it). */
  readonly turn: number;
  readonly phase: TurnPhase;
  readonly seat: string;
  /** String entry index (−1 for the frame and the review). */
  readonly entry: number;
  readonly structureId: string;
  readonly stepId: string;
  readonly round: number;
  /** 1 on the first visit of this step, 2+ when a loop brought the room back. */
  readonly visit: number;
  readonly startedAt: string;
  readonly ms: number;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly requests: number;
  readonly tokens: TokenUsage;
  /** Provider-reported cost in USD; 0 when the agent knows no price. On a Claude
   * subscription it is what the tokens would cost on the API. */
  readonly costUsd: number;
  readonly toolCalls: readonly ToolCallRecord[];
  /** The provider's error when a request failed (quota, missing model…). */
  readonly providerError?: string;
  /** The last assistant text (the `DONE:` / `PASS:` line). */
  readonly finalText: string;
  /** The JSON object a review turn answered with, parsed from its reply. */
  readonly yielded?: unknown;
  readonly transcript: string;
}

export interface StepRecord {
  readonly turn: number;
  readonly entry: number;
  readonly structureId: string;
  readonly structureTitle: string;
  readonly stepId: string;
  readonly stepTitle: string;
  readonly round: number;
  readonly visit: number;
  readonly tempo: 'sync' | 'async';
  readonly startedAt: string;
  readonly ms: number;
  /** Held artifacts the facilitator released before moving on. */
  readonly released: readonly string[];
  /** The gate as the facilitator saw it before advancing (async steps). */
  readonly gate: unknown;
}
