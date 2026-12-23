/**
 * The engine's vocabulary: what a session *is* (state), what peers ask for (commands) and
 * what the state host announces (events). See ROADMAP §3 "Core model".
 *
 * Everything here is plain data. Commands are requests — an unprivileged peer may send any
 * of them; the engine decides whether they are permitted and whether they make sense in the
 * current state, then turns them into events. Events are facts: they carry the seq the state
 * host assigned and are applied in order by every peer.
 *
 * The engine is pure: no clock, no randomness, no I/O. A peer id is an opaque string chosen
 * by the caller (the transport's relay id, or any stable id in a test).
 *
 * The engine is also structure-agnostic: it reads a structure only through {@link StructurePlan}
 * — the summary an LS string carries — and never imports a definition. Phase 3 adds the LS
 * string vocabulary below (plans, entries, the summary between two structures, the four artifact
 * kinds) without naming any structure.
 */
import type { ScoreCriterion, ScoreQuestion, ScoreScale, ScoreTotal, ScoreValue } from './score.js';

/** One person's role in the session, per ROADMAP §3. */
export interface SessionMember {
  /** Opaque, stable id of the peer in this room. */
  readonly peer: string;
  /** Free-text display name, chosen per session. */
  readonly name: string;
  /**
   * The capabilities this member holds. `host:*` capabilities are ordinary capabilities:
   * the host holds them at admission, and the host may grant any of them to someone else.
   */
  readonly capabilities: readonly string[];
  /** Agent peers are flagged so the UI can badge them and so agents can be excluded. */
  readonly agent: boolean;
  /** Admission order, used to pick deterministic tie-breaks (e.g. a new host). */
  readonly joinedAt: number;
  /**
   * How the peer joined (`browser`, `node`, `bridge`), from its knock. Phase 4's deputy rule
   * prefers browser peers; absent means unknown, which ranks with the non-browsers.
   */
  readonly kind?: string;
  /**
   * The hash of the seat secret the person minted at admission. A rejoin that presents the
   * secret is the same person (see `identityChanged`); absent means the seat was never taken.
   */
  readonly seat?: string;
  /**
   * True while a personally invited member has not opened their link yet. The member is on the
   * roster for every rule already; the first identity claim clears the flag (`identityChanged`).
   */
  readonly invited?: boolean;
  /**
   * A guest respondent's scope (ADR 0047): one artifact of one step, optional read-back and
   * the record of their consent. Present only on a member whose `kind` is `guest`.
   */
  readonly guest?: GuestInvite;
  /**
   * Step runs in which a steward already nudged this member (`recordReach`). Keyed by string
   * entry and step id, so the same step id running again in a later entry starts fresh.
   */
  readonly nudgedSteps?: readonly { readonly entry: number; readonly stepId: string }[];
  /** Host-clock timestamp of the last daily digest a steward sent this member. */
  readonly lastDigestAt?: number;
}

/** A guest respondent's one-artifact scope (ADR 0047). */
export interface GuestInvite {
  /** The step declaring the artifact the guest may write to. */
  readonly stepId: string;
  /** The artifact the guest may write to. */
  readonly artifactId: string;
  /** An optional artifact whose public values the guest may read back, text only. */
  readonly readBack?: { readonly stepId: string; readonly artifactId: string };
  /** Host-clock timestamp when the guest consented; absent until consent. */
  readonly consentedAt?: number;
}

/** The pseudo-step a string-level side board's notes live on (ADR 0035 §5). */
export const BOARD_STEP_ID = '@board';

/** Where the session is in its structure: an index into the structure's steps. */
export interface StepPosition {
  readonly structureId: string;
  /** Index into the structure's `steps`. */
  readonly stepIndex: number;
}

/**
 * The step an `advanceStep` leaves, as the sender saw it. The engine refuses the advance when the
 * session has moved on (`stale-step`), so a repeated click or a late command cannot skip a step.
 */
export interface StepRef {
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepIndex: number;
  readonly round: number;
}

/**
 * A widening step the engine skipped (`skipWhenWhole`): the room is too small for its groups, so
 * the session went past it. `people` is the human count that makes one group; `landedOn` is the
 * index of the step the session went to instead. `round` is set when the step was a rotating
 * round no group had a client for (a Troika round past the largest group's size).
 */
export interface SkippedStep {
  readonly stepIndex: number;
  readonly people: number;
  readonly landedOn: number;
  readonly round?: number;
  /** Set on a stations round the walk has no station for: how many stations the walk seats. */
  readonly stations?: number;
}

/** One column of a `grid` artifact, as the engine needs it (ADR 0043). */
export interface GridColumnPlan {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  /** What a cell holds: a tick (`true`), a short text, or a score on the grid's scale. */
  readonly cell: 'tick' | 'text' | 'score';
}

/** A labelled row of a `grid` artifact. */
export interface GridLabelPlan {
  readonly id: string;
  readonly label: string;
}

/** Where a `grid` artifact's rows come from (ADR 0043). */
export type GridRowsPlan =
  | { readonly kind: 'people' }
  | { readonly kind: 'labels'; readonly labels: readonly GridLabelPlan[] }
  | { readonly kind: 'notes'; readonly of: string };

/** Who may write in which row of a `grid`: own row, any row, or everyone's but their own. */
export type GridWritePlan = 'own-row' | 'any' | 'others-rows';

/** A `grid` artifact's declaration: rows, columns, optional score scale and write rule (ADR 0043). */
export interface GridPlan {
  readonly rows: GridRowsPlan;
  readonly columns: readonly GridColumnPlan[];
  readonly scale?: { readonly min: number; readonly max: number };
  readonly write: GridWritePlan;
}

/** What one artifact declares, as the engine needs it (never the whole definition). */
export interface ArtifactPlan {
  readonly id: string;
  /** `notes`, `list`, `votes`, `choice`, `placement`, `commitment`, `rating`, `grid`, `score` or `none`. */
  readonly kind: string;
  /** `participant` or `group`: who a value belongs to. */
  readonly scope: 'participant' | 'group';
  /** `none`, `own` or `group`: how it travels into later steps of the same structure. */
  readonly carry: 'none' | 'own' | 'group';
  /** `votes`: how many points each voter may place (the plan's allocation; 3 when absent). */
  readonly jar?: number;
  /** `votes`: the points one dot is worth (ADR 0035 §12); absent means 1. */
  readonly step?: number;
  /** `votes`: the points allowed on one entry, in points (ADR 0035 §12). */
  readonly maxPerEntry?: number;
  /** `votes`: apply the allocation to each slot separately (ADR 0035 §8). */
  readonly perSlot?: boolean;
  /** The definition's label ("My 15%"); absent means the client shows the artifact id. */
  readonly label?: string;
  /** Values stay private to their author until a facilitator releases the artifact. */
  readonly held?: boolean;
  /** When held values open (ADR 0035 §3): `step-end` also opens them when the step is left; `gate` opens them when an async step's gate closes; `never` keeps them private to their author. */
  readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
  /** `choice` / `placement` / `score`: the notes artifact of this step whose cards are chosen, placed or scored. */
  readonly of?: string;
  /** `score`: the scale every value takes: 1–3, 1–5, 0–10 or RAG (ADR 0042). */
  readonly scale?: ScoreScale;
  /** `score`: the criteria each card is scored on, in display order (one to three; ADR 0042). */
  readonly criteria?: readonly ScoreCriterion[];
  /** `score`: the fixed survey questions answered once each (one to twelve; ADR 0042). */
  readonly questions?: readonly ScoreQuestion[];
  /** `score`: derived sort key per card (`sum` or first-minus-second; ADR 0042). */
  readonly total?: ScoreTotal;
  /** `score`: a survey reveals aggregate totals only, never per-person values (ADR 0042). */
  readonly anonymous?: true;
  /** `choice`: the options a card may take, in declaration order (ADR 0035 §12). */
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  /** `choice`: the options are the fixed per-card consent set (ADR 0035 §7). */
  readonly consent?: true;
  /** `notes`: the sentence-composer starter (ADR 0035 §8). */
  readonly prefix?: string;
  /** `notes`: the columns a slot card fills (2–6, unique ids; ADR 0035 §8). */
  readonly slots?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prefix?: string;
  }[];
  /** `notes`: the assembled sentence template with `{slotId}` placeholders (ADR 0035 §8). */
  readonly sentence?: string;
  /** A notes artifact whose cards each hang on a card of this artifact (the step's `attachTo`). */
  readonly attachTo?: string;
  /** A self-attaching notes artifact's maximum chain depth, the root counting as 1 (ADR 0035 §4). */
  readonly depth?: number;
  /** A commitment that asks for a by-when date (ADR 0035 §11). */
  readonly due?: boolean;
  /** A commitment others may join as helpers (ADR 0035 §11). */
  readonly joinable?: boolean;
  /** `facilitator`: only a peer with `facilitate` may write it (the step's `writer`). */
  readonly writer?: 'facilitator';
  /** `client`: the step's client (its `roles`) cannot see these values, and cannot write them. */
  readonly hiddenFrom?: 'client';
  /** `position` / `placement`: the axes a value places on, in declaration order. */
  readonly axes?: readonly string[];
  /** `links`: the notes artifact whose cards a link joins, and the relations a link may name. */
  readonly between?: string;
  readonly relations?: readonly string[];
  /** `notes`: the statuses a card may carry in this step (circled, kept/struck); absent: none. */
  readonly statuses?: readonly string[];
  /** `notes` with `statuses`: who may set a card's status; absent means `author`. */
  readonly marker?: 'author' | 'group';
  /** `notes`: the zones a card may be placed in (ADR 0040 §6), by id and label. */
  readonly zones?: readonly {
    readonly id: string;
    readonly label?: string;
    readonly prompt?: string;
    /** Most cards the zone holds (1–50, ADR 0044); absent means no limit. */
    readonly capacity?: number;
  }[];
  /** `notes`: many cards per person (`multiple: true`); absent means one answer. */
  readonly multiple?: boolean;
  /** `notes` carried with a status filter: only cards whose status is listed travel into the step. */
  readonly carryStatus?: readonly string[];
  /** `notes` carried: cards whose status is listed do not travel into the step (`carryStatus`'s inverse). */
  readonly dropStatus?: readonly string[];
  /** `grid`: the rows, columns, scale and write rule (ADR 0043). */
  readonly grid?: GridPlan;
}

/** A grouping rule, as the engine needs it: the kind and the numbers that shape it. */
export interface GroupingPlan {
  /** `solo`, `pairs`, `groupsOf`, `merge`, `rotatePairs`, `exact`, `callout`, `fold`, `stations` or `all`. */
  readonly kind: string;
  /** `groupsOf`: the smallest group. */
  readonly min?: number;
  /** `groupsOf` / `merge`: the largest group. */
  readonly max?: number;
  /** `merge` / `exact`: the target size. */
  readonly size?: number;
  /** `callout`: how many people make the call. */
  readonly count?: number;
  /** `fold`: the position artifact of the step being left whose values order the line. */
  readonly from?: string;
  /** `fold`: which of that artifact's axes orders the line (absent: its first axis). */
  readonly axis?: string;
  /** `stations`: the round (1-based) whose seating the rule makes. */
  readonly round?: number;
  /**
   * `groupsOf`, a refinement that needs the step's `roles`: the round's spotlight (its client
   * and consultants) is left out of the groups, and each is seated in no group.
   */
  readonly without?: 'spotlight';
}

/** Which timer actions a step allows (a definition declares it; the engine obeys it). */
export interface TimerPlan {
  readonly pausable: boolean;
  readonly extendable: boolean;
  readonly skippable: boolean;
}

/** What an asynchronous step's gate waits for (the plan's own copy; the engine names no structure). */
export interface Gate {
  /** An absolute instant (ISO-8601) the gate closes at; per run in practice. */
  readonly deadline?: string;
  /** A deadline relative to the step's start, from one minute to thirty days. */
  readonly afterMs?: number;
  /** How many contributors close the gate: a count, everyone, or everyone but a few. */
  readonly quorum?: number | 'all' | { readonly allBut: number };
  /** Close when every eligible member has marked themself done. */
  readonly whenAllDone?: boolean;
  /** True: a closed gate stays on its step until a facilitator advances it. */
  readonly hand?: boolean;
  /** What a deadline means for a member who has not contributed. */
  readonly silence: 'abstain' | 'not-yet';
}

/** How a step runs: `sync` (a step timer), `async` (a gate), or `cohort` (a gate per node). */
export type Tempo =
  | { readonly kind: 'sync' }
  | { readonly kind: 'async'; readonly gate: Gate; readonly personalTimerMs?: number }
  | { readonly kind: 'cohort'; readonly gate: Gate };

/** Why a step's gate closed. */
export type GateCloseReason = 'deadline' | 'quorum' | 'all-done' | 'hand';

/**
 * One node of a cohort span: a group at one step, waiting for its inputs. Its `id` is the
 * group-scoped owner for values written in the node while it is open.
 */
export interface CohortNode {
  readonly id: string;
  readonly stepIndex: number;
  readonly members: readonly string[];
  readonly inputs: readonly string[];
  readonly gate: {
    /** Host-clock timestamp the node opened, or null while it waits for its inputs. */
    readonly opened: number | null;
    /** Null while open; the close time and reason once closed. */
    readonly closed: null | { readonly at: number; readonly reason: GateCloseReason };
    readonly done: readonly string[];
    readonly abstained: readonly string[];
  };
}

/**
 * A cohort span: a maximal run of consecutive steps in one structure running with cohort
 * tempo. Its DAG of nodes is fixed when the span opens.
 */
export interface CohortSpan {
  readonly stringIndex: number;
  readonly structureId: string;
  readonly firstStep: number;
  readonly lastStep: number;
  readonly nodes: readonly CohortNode[];
  readonly openedAt: number;
}

/**
 * The open or closed gate of the current async step. A cohort node's gate carries the same
 * closed/done/abstained facts in {@link CohortNode}.
 */
export interface GateState {
  /** The step the gate belongs to. */
  readonly stepId: string;
  /** The string entry (index into `string.steps`) the step belongs to. */
  readonly entry: number;
  /** Host-clock timestamp the gate opened. */
  readonly openedAt: number;
  /** Resolved host-clock deadline: the earlier of `deadline` and `openedAt + afterMs`; null for none. */
  readonly deadlineAt: number | null;
  /** Null while the gate is open; the close time and reason once closed. */
  readonly closed: null | { readonly at: number; readonly reason: GateCloseReason };
  /** Peers who marked themself done in this step. */
  readonly done: readonly string[];
  /** Set at close when silence is `abstain`: eligible members who contributed nothing. */
  readonly abstained: readonly string[];
}

/**
 * One step of a structure, as the engine interprets it: a summary the caller supplies, so the
 * engine can run any structure without importing a definition.
 */
export interface StepPlan {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  /** Extra guidance for the facilitator, carried from the plan (ADR 0040 §1). */
  readonly facilitatorNote?: string;
  /** Words the facilitator reads aloud for this step, carried from the plan. */
  readonly say?: string;
  readonly grouping: GroupingPlan;
  /** Length of one round. */
  readonly durationMs: number;
  /** How many rounds the step runs (a rotation of pairs may run three). */
  readonly rounds: number;
  /** Which timer actions the step allows; absent means every action is allowed. */
  readonly timer?: TimerPlan;
  /** How the step runs; absent means `{ kind: 'sync' }`. An async step has no running timer. */
  readonly tempo?: Tempo;
  /**
   * Who may see what this step writes: everybody (`all`), each group its own values
   * (`group`, the default), or everybody human (`agents-excluded`: an agent sees only its
   * own values). Enforced in the view and in the snapshot an agent is served.
   */
  readonly visibility?: 'all' | 'group' | 'agents-excluded';
  /**
   * The purpose-built surface the step renders (Phase 7). Opaque data the engine carries and
   * never reads: a client picks the component, the engine's behaviour is unchanged by it.
   */
  readonly surface?: {
    readonly component: string;
    readonly artifacts?: readonly string[];
    /** The SVG board this step draws (ADR 0040 §4); an id declared on the structure's `boards`. */
    readonly board?: string;
    /** `template-board`: one journal page per zone rather than a board people fill (opaque). */
    readonly pages?: true;
    /** `chain-ladder`: the direction its chain grows (ADR 0040 §8); opaque to the engine. */
    readonly direction?: 'down' | 'up' | 'left';
    readonly highlight?: readonly string[];
    /** `drawing-board`: the drawing artifacts of earlier steps the board shows. */
    readonly drawingsFrom?: readonly string[];
    /** `network-map`: the step whose links the map weaves. */
    readonly weaveFrom?: string;
    /** `template-board`: the one zone this step lights; the others dim. */
    readonly activeZone?: string;
    /** Client-only: draw the surface read-only (a chain's share step). */
    readonly readOnly?: boolean;
  };
  /**
   * The step's client part. `rotate` (a consulting trio): in round `round` the group's
   * `round`-th member is the client, in group order. `chosen` (a spotlight): the facilitator
   * and the client pick the round's spotlight (see {@link Spotlight}); `round` 0 marks the step
   * that chooses every round's client, and any other `round` marks the step that runs that
   * round. Absent: the step has no client.
   */
  readonly roles?: {
    readonly round: number;
    readonly pick: 'rotate' | 'chosen' | 'open';
    /** `pick: 'open'`: how many seats the circle holds (3–8; ADR 0035 §13). */
    readonly seats?: number;
  };
  /**
   * Blind routing (the card mill): the notes artifact `of` whose cards this step hands out,
   * and `round` (1 to 5), which sets the offset (see `routing.ts`). `action` is `rate` (the
   * default: 25/10 scores) or `build` (a notes artifact attaching to `of` must hang on the card
   * routed to the writer). `deal` is `rotate` (the seat shift) or `shuffle` (a deterministic
   * derangement per round; ADR 0035 §9). Absent: no routing.
   */
  readonly routing?: {
    readonly of: string;
    readonly round: number;
    readonly action?: 'rate' | 'build';
    readonly deal?: 'rotate' | 'shuffle';
  };
  /**
   * A widening step (the next step's conversation in smaller groups): skipped when its groups
   * and the next step's would both seat the whole room. Absent: the step always runs.
   */
  readonly skipWhenWhole?: boolean;
  readonly artifacts: readonly ArtifactPlan[];
}

/** One axis line on an SVG board (ADR 0040 §6), opaque data the engine carries. */
export interface SvgBoardAxis {
  readonly id: string;
  readonly label: string;
  readonly low: string;
  readonly high: string;
}

/** One slot on an SVG board (ADR 0040 §6): fixed text or the rank-th voted card. */
export type SvgBoardSlot =
  | { readonly id: string; readonly text: string }
  | { readonly id: string; readonly from: { readonly artifact: string; readonly rank: number } };

/** An SVG board a step draws (ADR 0040 §4), opaque data the engine carries and never reads. */
export interface SvgBoardPlan {
  readonly id: string;
  readonly title: string;
  readonly svg: string;
  readonly axes?: SvgBoardAxis[];
  readonly slots?: SvgBoardSlot[];
}

/** A structure, as a session and its LS string describe it. */
export interface StructurePlan {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** One sentence on what the structure makes possible; carried from the plan for clients. */
  readonly promise?: string;
  /** Short tips: traps and variations; carried from the plan for clients. */
  readonly tips?: readonly string[];
  /** Team conditions the structure tends (ADR 0045); carried from the plan for clients. */
  readonly tends?: readonly string[];
  readonly invitation: string;
  readonly attribution: {
    readonly authors: string;
    readonly url?: string;
    readonly note?: string;
  };
  /** The screen shown between this structure and the next one in a string. */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  /** The SVG boards the structure's steps draw, by id (ADR 0040 §4); opaque to the engine. */
  readonly boards?: readonly SvgBoardPlan[];
  readonly steps: readonly StepPlan[];
}

/** What one structure hands to the next: artifact `from` of the earlier one becomes `to`. */
export interface CarryOver {
  readonly fromArtifact: string;
  readonly toArtifact: string;
  readonly scope: 'own' | 'group';
}

/** How often a string runs again (ADR 0048). */
export type CadenceEvery = 'day' | 'week' | 'fortnight' | 'month';

/** A string's cadence: when the next run is due, who starts it, and whether askers rotate. */
export interface Cadence {
  readonly every: CadenceEvery;
  readonly start: 'hand' | 'auto';
  readonly asker?: 'rotate';
}

/** One run of a string: when it started and, once the closing summary is up, when it ended. */
export interface RunRecord {
  readonly run: number;
  readonly startedAt: number;
  readonly endedAt?: number;
}

/** The cadence status a view exposes: the string's schedule and the current run. */
export interface CadenceStatus {
  readonly every: CadenceEvery;
  readonly start: 'hand' | 'auto';
  readonly run: number;
  /** When the next run is due, while the current run is finished; null otherwise. */
  readonly nextRunAt: number | null;
  /** The peer named as this run's asker, or null when no asker rotates. */
  readonly asker: string | null;
}

/** One string-level side board (ADR 0035 §5): a label, optional prompt and ledger flag (ADR 0046). */
export interface BoardPlan {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  /** A ledger board (ADR 0046): entries their author marks Keep outlive the run. */
  readonly keep?: boolean;
}

/** One person a ledger entry is credited to; `peer` lets a same-room re-import keep ownership. */
export interface LedgerPerson {
  readonly name: string;
  readonly peer?: string;
}

/** One kept entry on a ledger board (ADR 0046). */
export interface LedgerEntry {
  readonly text: string;
  readonly by: LedgerPerson;
  readonly at: number;
  readonly status?: 'addressed';
}

/** One board in a room ledger file. */
export interface LedgerBoard {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  readonly entries: readonly LedgerEntry[];
}

/** One open commitment in a room ledger file. */
export interface LedgerCommitment {
  readonly text: string;
  readonly by: LedgerPerson;
  readonly due?: string;
  readonly helpers: readonly string[];
  readonly at: number;
}

/** The room ledger interchange file (ADR 0046): kept entries and open commitments. */
export interface Ledger {
  readonly format: 'libcon.ledger';
  readonly version: '0.1';
  readonly roomId: string;
  readonly title?: string;
  readonly exportedAt: number;
  readonly boards: readonly LedgerBoard[];
  readonly commitments: readonly LedgerCommitment[];
}

/**
 * Where an entry came from when it was seeded from a ledger (ADR 0046). Its presence marks an
 * imported entry: its text is read-only, and its author's name and time travel with it.
 */
export interface LedgerProvenance {
  readonly kind: 'board' | 'commitment';
  readonly by: LedgerPerson;
  readonly at: number;
  /** The helper names carried with an imported commitment. */
  readonly helpers?: readonly string[];
}

/** One entry of an LS string, as the session runs it. */
export interface StringEntry {
  readonly structureId: string;
  /** Override of the structure's own invitation for this use. */
  readonly invitation?: string;
  /** Override of the structure's own prompt for this use. */
  readonly prompt?: string;
  /** Per-use tempo overrides by step id of this structure. */
  readonly tempo?: Readonly<Record<string, Tempo>>;
  /** Run every step (`full`), or this entry's next-step screen only (`next-step`). */
  readonly run: 'full' | 'next-step';
  readonly carryOver: readonly CarryOver[];
}

/**
 * The LS string a session runs, resolved: the string's own text, its entries, and the
 * structures those entries name. A single structure is a string of one entry, which is why
 * the engine needs no separate "run a structure" path.
 */
export interface LsStringPlan {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly steps: readonly StringEntry[];
  readonly structures: readonly StructurePlan[];
  /** How often the string runs again and who asks each run (ADR 0048). */
  readonly cadence?: Cadence;
  /** String-level side boards carried across every step and structure (ADR 0035 §5). */
  readonly boards?: readonly BoardPlan[];
}

/**
 * One group of participants in the current step.
 *
 * `members` are peer ids. `artifactId` values are the ids the step's artifacts use, so a
 * later step that carries artifacts `own` can find a person's notes.
 */
export interface Group {
  readonly id: string;
  readonly members: readonly string[];
}

/**
 * The card a note was brought up from: where it sat on an earlier rung and who wrote it. The
 * engine keeps ids; the view resolves the author's name.
 */
export interface NoteOrigin {
  readonly noteId: string;
  readonly owner: string;
  readonly artifactId: string;
  readonly stepId: string;
}

/**
 * One artifact value. A `notes` value is one note card: writing appends a card, it never
 * replaces another — each card keeps its identity (`noteId`), its author, its place on the
 * board and the step it was born in, across carry-over, export and rejoin. Lists, votes and
 * commitments stay one value per owner, as they always were.
 */
export interface Artifact {
  readonly stepId: string;
  readonly artifactId: string;
  /**
   * Who the value belongs to: a peer id for a participant-scoped artifact, a group id for a
   * group-scoped one. This is what makes "my notes" unambiguous — an agent or a neighbour
   * reading the same state sees other people's notes as their own owner's.
   */
  readonly owner: string;
  /** `participant` or `group`, copied from the artifact declaration that collected it. */
  readonly scope: 'participant' | 'group';
  /** The text a note holds, or a compact JSON value for other kinds. */
  readonly text: string;
  /**
   * The card's stable identity (`notes` values only). Assigned once, at the first write, and
   * kept by every later edit, move, carry and rejoin — the board animates by it and exports
   * name it. Absent on lists, votes and commitments.
   */
  readonly noteId?: string;
  /**
   * The step the card was born in, kept across carry-over so the harvest can be traced back
   * to a rung. Absent means "born where it sits" (the value's own `stepId`).
   */
  readonly bornStepId?: string;
  /**
   * The card a person brought up from an earlier rung (a copy keeps its provenance). Absent
   * for a card written on the spot.
   */
  readonly broughtFrom?: NoteOrigin;
  /**
   * Where the card sits on its board: fractions of the board's width/height (0–1), so the
   * same arrangement renders at any size. Absent means the board places it in flow order.
   * Shared state: the group sees the same arrangement.
   */
  readonly pos?: { readonly x: number; readonly y: number };
  /**
   * The zone this card sits in (ADR 0040 §7), an id its notes artifact declares in `zones`.
   * Stored beside `pos`: the position says where the card is drawn, the zone what it means.
   */
  readonly zone?: string;
  /**
   * The card (noteId) of the step's `attachTo` artifact this note hangs on; kept by every edit,
   * move and carry. Absent on every other value.
   */
  readonly attachedTo?: string;
  /**
   * The ink the author chose for this note card (0–5, an index of the participant palette),
   * kept by every edit, move, carry and rejoin. Absent means the card takes its author's own
   * roster ink. Colour is a preference, never state: every renderer reads what a card means
   * from its fields, not its colour (ADR 0041).
   */
  readonly ink?: number;
  /**
   * The card (noteId) this note answers on the same notes artifact (ADR 0041). Stacks are one
   * level deep: a reply to a reply carries the root card's noteId. The reply stacks under its
   * parent; an orphan (its parent deleted or not carried) renders as a root. Absent on a card
   * that stands alone.
   */
  readonly replyTo?: string;
  /** A commitment's by-when date (`YYYY-MM-DD`), when its artifact asks for one (ADR 0035 §11). */
  readonly due?: string;
  /**
   * On a ledger board (ADR 0046), true once the entry's author marked it Keep so it goes into
   * the room's ledger for next time. Absent until then.
   */
  readonly kept?: boolean;
  /** Present on an entry seeded from a ledger file (ADR 0046); its text is read-only. */
  readonly ledger?: LedgerProvenance;
  /**
   * The slot (id) this card fills on a slotted notes artifact (ADR 0035 §8); kept by every edit,
   * move and carry. Absent on every other value.
   */
  readonly slot?: string;
  /** The status a card carries (a `statuses` artifact); absent on a card with none. */
  readonly status?: string;
  /** The peer who set `status`, so a marker's rule and the record both name them. */
  readonly statusBy?: string;
  /** Why a card carries its status (`struck` with a reason, a commitment); absent when none. */
  readonly reason?: string;
  /**
   * A torn-off card: removed from every live board, kept in the session record (`outputs`)
   * so the export still names it and an undo can re-post it. Never carried into a new step.
   */
  readonly deleted?: boolean;
  /**
   * A held submission: written and broadcast, but visible to its author alone until a
   * facilitator releases the step's artifact (Phase 7). Omitted for an ordinary value, so a
   * non-held artifact is byte-identical to one written before holding existed.
   */
  readonly held?: boolean;
  /**
   * The peer that wrote this value on its author's behalf (proxy authorship, `relayFor`). The
   * value's `owner` stays its author; absent on a value written by its owner.
   */
  readonly relayedBy?: string;
  /**
   * True when the value was written by a guest respondent (ADR 0047). Guests are outside the
   * room; their contributions are always marked as external in the room, exports and views.
   */
  readonly external?: true;
  /**
   * The string entry (index into `string.steps`) the value was written in, recorded on the
   * session's `outputs`. Step ids repeat across structures of one string, so a record is
   * matched to its structure instance by this index. Absent on values written before it existed.
   */
  readonly entry?: number;
  /** The last command that wrote it, so a later write can be ordered and audited. */
  readonly updatedAt: number;
}

/** One cluster of artifact values: a label and the values it gathers (Phase 6 "organize"). */
export interface Cluster {
  readonly label: string;
  readonly members: readonly { readonly owner: string; readonly artifactId: string }[];
}

/** A proposed string, waiting for a human to accept or reject it (Phase 6 "design"). */
export interface StringProposal {
  readonly id: string;
  /** The peer that proposed it. */
  readonly by: string;
  /** Host-clock timestamp of the proposal. */
  readonly at: number;
  readonly string: LsStringPlan;
}

/** The timer for the current step, as the state host knows it.
 *
 * `endsAt` is a timestamp on the **host's** clock. Clients render the remaining time using
 * their clock offset for the host, so the engine never has to know any peer's clock.
 * A paused timer keeps `remainingMs` and clears `endsAt`; resuming re-anchors `endsAt`.
 * `round` and `rounds` say which of a step's rounds is running (`rotatePairs` with
 * `rounds: 3` runs the same step three times, a fresh grouping each round).
 */
export interface TimerState {
  /** The round within the step (1-based), and its length. */
  readonly round: number;
  /** How many rounds the step runs in total. */
  readonly rounds: number;
  readonly durationMs: number;
  /** Milliseconds left while paused; undefined while running. */
  readonly remainingMs?: number;
  /** Host-clock timestamp when the running timer ends; undefined while paused. */
  readonly endsAt?: number;
}

/** The authoritative session state, held by the state host and rebuilt by every peer. */
export interface SessionState {
  readonly sessionId: string;
  /** The LS string (or single structure) this session runs. */
  readonly string: LsStringPlan;
  /** The peer running the engine: a runtime role, independent of who holds `host:settings`. */
  readonly stateHost: string;
  /**
   * The peer the host duties were delegated *from* — the person the room belongs to. Host
   * protection follows the person, not the engine, so it survives a state-host migration: no
   * delegate may grant to or revoke from this peer. Defaults to the state host.
   */
  readonly roomHost: string;
  /**
   * The acting host while the room host is away (ADR 0033): who holds the owner's host duties,
   * the owner they act for, and the scopes they held before, given back on the owner's return.
   * Null while the owner is in the room.
   */
  readonly acting: {
    readonly peer: string;
    readonly owner: string;
    readonly scopes: readonly string[];
  } | null;
  /** Where every admitted peer is. */
  readonly roster: readonly SessionMember[];
  /** Pending knocks, in arrival order (host-only decisions). */
  readonly lobby: readonly PendingKnock[];
  /** Which entry of the string is running, or null before the session starts. */
  readonly stringIndex: number | null;
  /** The current structure step, or null before the session starts. */
  readonly current: StepPosition | null;
  /**
   * How far each string entry ran: the highest step index it reached. A structure finished
   * early must not apply a later step's carry filter to the cards it never carried.
   */
  readonly reached?: readonly { readonly stringIndex: number; readonly stepIndex: number }[];
  /**
   * The widening steps the running structure has skipped so far, in order. Reset when the next
   * entry starts; kept across rounds. The client shows these so nobody thinks a step vanished.
   */
  readonly skipped: readonly SkippedStep[];
  readonly groups: readonly Group[];
  readonly artifacts: readonly Artifact[];
  /**
   * Every artifact value the session produced, kept across steps and structures: the export
   * record. `artifacts` is the current step only; this one is upserted by the same
   * (step, artifact, owner) key and never cleared by a step transition.
   */
  readonly outputs: readonly Artifact[];
  readonly timer: TimerState | null;
  /** The gate of the current async step; null on a sync step, before start and on a summary. */
  readonly gate: GateState | null;
  /**
   * The active cohort span, or null. While set, `current` points at the span's first step and
   * `gate` is null; `positionOf(state, peer)` gives the step a member is on.
   */
  readonly cohorts: CohortSpan | null;
  /**
   * The summary shown between the current structure and the next one, once the facilitator
   * has finished the structure. Null while a structure is running and after the last one.
   */
  readonly summary: SummaryState | null;
  /**
   * A `rotatePairs` step's own rotation state, fixed when the step starts; null in any other
   * step. It is what makes a rotation avoid repeating a partner without remembering anything
   * about other steps (see {@link RotationState}).
   */
  readonly rotation: RotationState | null;
  /**
   * The running rotating-roles round's fixed seats (`roles.pick: 'rotate'`), set when the
   * round's first step starts and reused by its later steps; null outside such a round.
   */
  readonly roleRound: RoleRound | null;
  /**
   * A `stations` walk's snapshot, taken when the setup step ended: the station cards and the
   * audience groups dealt once, reused by every station round. A card created after setup
   * never seats anyone.
   */
  readonly stationWalk: StationWalk | null;
  /**
   * Helpers who joined a joinable commitment (ADR 0035 §11), keyed by (step, artifact, owner).
   * One record per commitment somebody has joined.
   */
  readonly joins: readonly CommitmentJoin[];
  /**
   * Who sits in an open-seat step (ADR 0035 §13), keyed by (string entry, step id). Only steps
   * created since the first seat was taken have a record here.
   */
  readonly openSeats: readonly OpenSeats[];
  /**
   * Held artifacts of a step a facilitator released (ADR 0035 §3), keyed by (step, artifact).
   * A release that revealed a value makes later writes to that artifact in the same step post
   * unheld, so a ballot's tallies cannot silently shrink after they become public.
   */
  readonly releases: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    /** The owners whose values this release opened; absent means every owner. */
    readonly owners?: readonly string[];
  }[];
  /**
   * True once the string's closing summary is up: the session has run out of structures. The
   * roster and the artifacts stay, so the room can still read what it produced.
   */
  readonly stopped: boolean;
  /** The current run, 1-based; absent means 1 (ADR 0048). */
  readonly run?: number;
  /** Every run of the string so far, in order (ADR 0048). */
  readonly runs?: readonly RunRecord[];
  /** The peer named as this run's asker when askers rotate (ADR 0048). */
  readonly asker?: string;
  /**
   * Peer ids the host kicked, with the seq of the kick. A kick is permanent for the session:
   * the capability to remove somebody would be pointless if they could knock again.
   */
  readonly banned: readonly string[];
  /** The last `settingsChanged` value; `{}` before any has been applied. */
  readonly settings: SessionSettings;
  /** Clusters an `organize` holder built over a step's artifact values, by step and artifact. */
  readonly clusters: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly clusters: readonly Cluster[];
  }[];
  /** Tags an `organize` holder put on a value, keyed by (step, artifact, owner). */
  readonly tags: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly owner: string;
    readonly tags: readonly string[];
  }[];
  /**
   * Flags an author put on one entry of its own list, keyed by (step, artifact, owner, entry)
   * (Phase 7). Per entry, not per value: "this one is within my control" is a statement about
   * one line of a 15% list. The engine stores the tag strings and never interprets them.
   */
  readonly entryTags: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly owner: string;
    readonly entry: string;
    readonly tags: readonly string[];
  }[];
  /** Spotlights chosen for the rounds of a running structure entry (a spotlight). */
  readonly spotlights: readonly Spotlight[];
  /** Strings proposed for this room and not yet accepted or rejected, newest last. */
  readonly proposals: readonly StringProposal[];
  /** Host-clock timestamp of the last applied event. */
  readonly updatedAt: number;
  /** The highest event seq applied. 0 means "no events yet". */
  readonly seq: number;
}

/**
 * The spotlight of one round of a structure entry (catalog §1). Its client is a
 * human member; its consultants are 1–3 other human members. Keyed by the string entry, so a
 * structure run twice keeps each run's spotlights apart. No client: the round has no spotlight.
 */
export interface Spotlight {
  readonly stringIndex: number;
  readonly round: number;
  readonly client?: string;
  readonly consultants: readonly string[];
}

/** A station of a `stations` step: the card that names it, and the presenter who wrote it. */
export interface Station {
  readonly id: string;
  readonly presenter: string;
}

/**
 * The fixed seats of one rotating-roles round (a consulting trio): the groups in seat order,
 * fixed when the round's first step starts. Later steps of the same round reuse them, and the
 * round's client is member `round - 1` of each group, so a rejoin or a late arrival mid-round
 * cannot hand the client's chair to somebody else.
 */
export interface RoleRound {
  readonly stringIndex: number;
  readonly structureId: string;
  readonly round: number;
  /** The human groups in seat order (agents are seated apart by `groupsForStep`). */
  readonly groups: readonly (readonly string[])[];
}

/**
 * A `stations` walk's snapshot, taken when the setup step ended. The station cards are fixed
 * for the whole walk (a card created afterwards seats nobody) and the audience groups are
 * dealt once, so the same people travel together from round to round.
 */
export interface StationWalk {
  readonly stringIndex: number;
  readonly structureId: string;
  readonly from: string;
  readonly stations: readonly Station[];
  /** The audience groups by base station index, without the presenter. */
  readonly audiences: readonly (readonly string[])[];
}

/**
 * The rotation state of a `rotatePairs` step, in session state (Phase 3 rotation decision).
 *
 * The seat order is fixed once, at step start, by the injected randomness (`seats`); round
 * `round` is then computed directly as the `round`th turn of the circle over those seats. So
 * the engine stores no past groupings: earlier steps cannot affect a rotation, and replaying
 * the same events gives the same grouping.
 *
 * - `seats` is a permutation of the rotation's participants. A late joiner is appended, a
 *   departure is removed — nobody else changes seat, so the circle goes on from where it is.
 * - `round` is how many rounds of this step have been played (0 before the first).
 * - `seen` is every partnership (and every trio, as its three pairs) the step has used, so
 *   the round after a change of roster can avoid repeating one.
 */
export interface RotationState {
  readonly stepId: string;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepIndex: number;
  readonly id: string;
  readonly seats: readonly string[];
  readonly round: number;
  readonly seen: readonly (readonly [string, string])[];
}

/** The helpers of one joinable commitment (ADR 0035 §11). */
export interface CommitmentJoin {
  readonly stepId: string;
  readonly artifactId: string;
  readonly owner: string;
  readonly helpers: readonly string[];
}

/** The seated people of one open-seat step (ADR 0035 §13). */
export interface OpenSeats {
  readonly stringIndex: number;
  readonly stepId: string;
  readonly seated: readonly string[];
}

/** The summary screen between two structures, as the session holds it. */
export interface SummaryState {
  /** The entry that just finished. */
  readonly stringIndex: number;
  readonly structureId: string;
  readonly title: string;
  /** The prompt with `{structure}` and `{next}` filled in. */
  readonly prompt: string;
  /** The artifacts the finished structure left behind, for the screen to show. */
  readonly artifacts: readonly Artifact[];
  /** True when this summary ends the string: there is no structure after this one. */
  readonly last: boolean;
}

/** A peer waiting in the lobby. Admitted peers never appear here. */
export interface PendingKnock {
  readonly peer: string;
  readonly name: string;
  readonly agent: boolean;
  readonly requested: readonly string[];
  readonly at: number;
  /** The knock's `kind` (`browser`, `node`, `bridge`), kept so admission can record it. */
  readonly kind?: string;
  /** The seat hash the knock presented (see `seat.ts`), carried into the admitted member. */
  readonly seat?: string;
}

/** The capability a command needs; `null` means any admitted participant may send it. */
export type Capability =
  | 'observe'
  | 'contribute'
  | 'organize'
  | 'facilitate'
  | 'design'
  | 'relay'
  | 'host:admit'
  | 'host:grant'
  | 'host:kick'
  | 'host:settings';

/** What one command asks for. */
export type Command =
  | {
      readonly type: 'inviteMember';
      readonly name: string;
      /** The seat hash (see `seat.ts`): the invited member's 64-hex seat. */
      readonly seat: string;
    }
  /**
   * Invite a guest respondent (ADR 0047): one guest link to answer or choose on one artifact
   * of one step, optionally reading back another artifact's public values. Permission
   * `host:admit`; the guest is never part of groups, quorums or counts.
   */
  | {
      readonly type: 'inviteGuest';
      readonly name: string;
      /** The seat hash (see `seat.ts`): the guest's 64-hex seat. */
      readonly seat: string;
      readonly stepId: string;
      readonly artifactId: string;
      readonly readBack?: { readonly stepId: string; readonly artifactId: string };
    }
  /**
   * A guest agrees to the consent sentence (ADR 0047), or an agent holding `relay` records
   * the guest's own consent with `relayFor`.
   */
  | { readonly type: 'giveConsent'; readonly relayFor?: string }
  | { readonly type: 'admit'; readonly peer: string; readonly capabilities?: readonly string[] }
  | { readonly type: 'deny'; readonly peer: string }
  | { readonly type: 'grant'; readonly peer: string; readonly capabilities: readonly string[] }
  | { readonly type: 'revoke'; readonly peer: string; readonly capabilities: readonly string[] }
  | { readonly type: 'kick'; readonly peer: string }
  | { readonly type: 'settings'; readonly settings: SessionSettings }
  /**
   * Start the session. `structureId` starts a string of that one structure;
   * `string` (Phase 3) runs a resolved LS string instead.
   */
  | {
      readonly type: 'start';
      readonly structureId?: string;
      readonly string?: LsStringPlan;
      /** Kept entries and open commitments brought in from a room ledger (ADR 0046). */
      readonly ledger?: Ledger;
    }
  | { readonly type: 'advanceStep'; readonly from?: StepRef }
  /** Mark the sender done with the current async step's gate (any admitted participant). */
  | {
      readonly type: 'markDone';
      readonly done: boolean;
      readonly stepId?: string;
      readonly relayFor?: string;
    }
  /** Close the current async step's gate, or one cohort node, by hand (`facilitate`). */
  | { readonly type: 'closeGate'; readonly stepId?: string; readonly nodeId?: string }
  /**
   * Record a nudge or a daily digest sent to a human member (`facilitate`). One nudge per
   * member per open async step run; one digest per member per 24 hours.
   */
  | {
      readonly type: 'recordReach';
      readonly peer: string;
      readonly kind: 'nudge' | 'digest';
    }
  /** End the current structure and show its summary screen (or finish the string). */
  | { readonly type: 'finishStructure' }
  /**
   * Start the next run of a string with cadence, seeded from this run's ledger (`facilitate`,
   * ADR 0048). Refused `no-cadence` or `run-not-finished`.
   */
  | { readonly type: 'startNextRun' }
  /** Name a different human member as this run's asker (`facilitate`, ADR 0048). */
  | { readonly type: 'setAsker'; readonly peer: string }
  /** Leave the summary screen: start the next entry, or the current entry's next step. */
  | { readonly type: 'nextStructure' }
  /**
   * On the summary screen, run a different structure next (`facilitate`): `entry` replaces the
   * string's next entry. `structure` is the plan of the structure `entry` names, needed only
   * when the string does not carry that structure yet (the engine holds no library); a carried
   * plan always wins. `following` replaces the carry-overs of the entry after the new one, which
   * were wired to the replaced structure; without it, the ones the new structure can still feed
   * stay. Only an entry that has not run yet can change, and the closing summary has none.
   */
  | {
      readonly type: 'changeNext';
      readonly entry: StringEntry;
      readonly structure?: StructurePlan;
      readonly following?: readonly CarryOver[];
    }
  | { readonly type: 'startTimer' }
  | { readonly type: 'pauseTimer' }
  | { readonly type: 'resumeTimer' }
  /** Add time to the timer, or take it away with a negative `byMs` (at most an hour either way). */
  | { readonly type: 'extendTimer'; readonly byMs: number }
  | { readonly type: 'skipTimer' }
  /**
   * Card-mill scoring: score the card routed to you this round, from 1 to 5. A rating is one
   * value per rater per step; a second `rate` in the same step replaces the first.
   */
  | {
      readonly type: 'rate';
      readonly artifactId: string;
      readonly noteId: string;
      readonly score: number;
    }
  /**
   * Score one card on one criterion, or answer one survey question (ADR 0042). A second
   * `score` for the same card/criterion (or question) replaces the first. `noteId` and
   * `criterion` belong to a card score; `question` to a survey answer.
   */
  | {
      readonly type: 'score';
      readonly artifactId: string;
      readonly noteId?: string;
      readonly criterion?: string;
      readonly question?: string;
      readonly value: ScoreValue;
      /** Proxy authorship: the member whose score this is (`relay` capability required). */
      readonly relayFor?: string;
    }
  /**
   * A dot: round `side` votes for the artifact `forId` (owned by `forOwner`). The same command
   * takes the dot back. In a budget vote (`step` above 1) each dot is one chip and chips stack
   * on a card up to `maxPerEntry`, so `remove: true` takes one chip back instead of toggling.
   * `allocation` is the step's declared allocation in points (each dot is worth the artifact's
   * `step`). `noteFor` names one note card of a `notes` target: a board holds many cards per
   * owner, so a dot lands on a card, not on the artifact as a whole.
   */
  | {
      readonly type: 'vote';
      readonly artifactId: string;
      readonly forOwner: string;
      readonly forId: string;
      readonly noteFor?: string;
      readonly side: 'yes' | 'no';
      readonly allocation?: number;
      /** Budget votes: take one chip back from the card instead of adding one. */
      readonly remove?: boolean;
      /** Proxy authorship: the member whose vote this is (`relay` capability required). */
      readonly relayFor?: string;
    }
  /**
   * Choose an option for one card of a `choice` artifact (ADR 0035 §12); `null` clears the
   * card's choice. `noteId` must name a live card of the artifact's `of`.
   */
  | {
      readonly type: 'choose';
      readonly artifactId: string;
      readonly noteId: string;
      readonly option: string | null;
      /** Proxy authorship: the member whose choice this is (`relay` capability required). */
      readonly relayFor?: string;
    }
  /**
   * Set or clear one cell of a `grid` artifact (ADR 0043). `row` is a peer id (people rows),
   * a declared label id, or a live card's noteId (notes rows); `column` is a declared column.
   * `value` is matched to the column's cell type (`true` for a tick, a short text, a score on
   * the grid's scale); `null` clears the sender's entry in that cell. Each author's cells live
   * in their own value, so several people can write in one cell.
   */
  | {
      readonly type: 'setCell';
      readonly artifactId: string;
      readonly row: string;
      readonly column: string;
      readonly value: boolean | number | string | null;
      /** Proxy authorship: the member whose cell this is (`relay` capability required). */
      readonly relayFor?: string;
    }
  /**
   * Place one card of a `placement` artifact on some of its axes (fractions 0–1, rounded to
   * three decimals); `null` takes the card off the owner's map (ADR 0035 §2). The given axes
   * merge with the card's other axes.
   */
  | {
      readonly type: 'placeCard';
      readonly artifactId: string;
      readonly noteId: string;
      readonly values: Readonly<Record<string, number>> | null;
      /** Proxy authorship: the member whose placement this is (`relay` capability required). */
      readonly relayFor?: string;
    }
  /**
   * Write an entry. `artifact` is the receiving artifact, `artifactId` the alias some
   * structures use (a list built from another artifact); `text` wins over `list`.
   */
  | {
      readonly type: 'postNote';
      readonly artifactId: string;
      readonly text?: string;
      /** The card of the `attachTo` artifact this note hangs on; required when the artifact declares one. */
      readonly attachedTo?: string;
      /** The card (noteId) this note answers on the same notes artifact; one level deep. */
      readonly replyTo?: string;
      /** The ink the card takes (0–5, notes only); absent means the author's own roster ink. */
      readonly ink?: number;
      /** A commitment's by-when date (`YYYY-MM-DD`); only when the commitment artifact asks for one. */
      readonly due?: string;
      /** The slot this card fills; required when the notes artifact declares `slots` (ADR 0035 §8). */
      readonly slot?: string;
      readonly artifact?: string;
      readonly list?: readonly string[];
      /** Which entry a list replaces (a callout for a "call out the name" step). */
      readonly entry?: string;
      /** Write on behalf of the owner: only a facilitator may name somebody else. */
      readonly forOwner?: string;
      /** Proxy authorship: the member whose note this is (`relay` capability required). */
      readonly relayFor?: string;
      /** A card brought up from an earlier rung: the card it was copied from. */
      readonly broughtFrom?: NoteOrigin;
    }
  /** Edit one note card in place (`notes`): the card keeps its id, place and provenance. */
  | {
      readonly type: 'editNote';
      readonly artifactId: string;
      readonly noteId: string;
      readonly text: string;
      /** Re-hang the card on another live card of the step's `attachTo` artifact. */
      readonly attachedTo?: string;
    }
  /**
   * Recolour one of the sender's own note cards (`notes`): `ink` is a palette index 0–5, or
   * `null` to return the card to its author's own roster ink. Identity, text, place and
   * provenance stay; undo is the same command with the previous ink (ADR 0041).
   */
  | {
      readonly type: 'colorNote';
      readonly artifactId: string;
      readonly noteId: string;
      readonly ink: number | null;
    }
  /**
   * Join or leave a joinable commitment as a helper (ADR 0035 §11). `owner` names the person
   * whose commitment is joined (never the sender); `stepId` defaults to the current step.
   */
  | {
      readonly type: 'joinCommitment';
      readonly artifactId: string;
      readonly owner: string;
      readonly join: boolean;
      readonly stepId?: string;
      /** Proxy authorship: the member joining or leaving as helper (`relay` capability required). */
      readonly relayFor?: string;
    }
  /**
   * Take a free seat in an open-seat step (`roles.pick: 'open'`, ADR 0035 §13). Agents never sit.
   */
  | { readonly type: 'takeSeat' }
  /**
   * Leave an open seat (ADR 0035 §13). A facilitator may name `peer` to free a seat for somebody
   * who is away; anybody else leaving their own seat names nobody.
   */
  | { readonly type: 'leaveSeat'; readonly peer?: string }
  /** Write a note on one string-level side board (`@board`, ADR 0035 §5). */
  | { readonly type: 'postBoardNote'; readonly boardId: string; readonly text: string }
  /** Edit one of the sender's own board notes. */
  | {
      readonly type: 'editBoardNote';
      readonly boardId: string;
      readonly noteId: string;
      readonly text: string;
    }
  /** Tear off one of the sender's own board notes. */
  | { readonly type: 'deleteBoardNote'; readonly boardId: string; readonly noteId: string }
  /** Mark a board note `addressed`, or clear it with `null` (anyone admitted may, ADR 0035 §5). */
  | {
      readonly type: 'markBoardNote';
      readonly boardId: string;
      readonly noteId: string;
      readonly status: 'addressed' | null;
    }
  /**
   * Keep or unkeep one of the sender's own entries on a ledger board (ADR 0046). Author only:
   * nobody else, not even a facilitator, chooses whether somebody's words outlive the run.
   */
  | {
      readonly type: 'keepBoardNote';
      readonly boardId: string;
      readonly noteId: string;
      readonly keep: boolean;
    }
  /**
   * Mark a commitment `done` or `dropped`, or clear it back to open with `null` (ADR 0046).
   * A step's commitment is its owner's alone (helpers may not mark); a commitment carried over
   * from a ledger may also be marked by a facilitator.
   */
  | {
      readonly type: 'markCommitment';
      readonly stepId: string;
      readonly artifactId: string;
      readonly status: 'done' | 'dropped' | null;
    }
  /** Join two cards of a `links` artifact with a relation (one link per unordered pair and relation). */
  | {
      readonly type: 'link';
      readonly artifactId: string;
      readonly from: string;
      readonly to: string;
      readonly relation: string;
    }
  /** Add one mark to the sender's drawing (`drawing`): an encoded stroke or stamp (see `drawing.ts`). */
  | { readonly type: 'draw'; readonly artifactId: string; readonly mark: string }
  /** Take back the sender's last mark on a `drawing`. */
  | { readonly type: 'undoMark'; readonly artifactId: string }
  /**
   * Move one note card on its board (`notes`, ADR 0040 §7): fractions of the board, 0–1, and/or
   * the id of a zone the artifact declares. At least one of a position or a zone is required.
   * A position-only move keeps the stored zone; a zone-only move leaves `pos` unchanged.
   */
  | {
      readonly type: 'moveNote';
      readonly artifactId: string;
      readonly noteId: string;
      readonly x?: number;
      readonly y?: number;
      readonly zone?: string;
    }
  /**
   * Place oneself on one axis of a `position` artifact: `value` is a fraction of the axis, 0–1.
   * The owner's other axes are kept.
   */
  | {
      readonly type: 'setPosition';
      readonly artifactId: string;
      readonly axis: string;
      readonly value: number;
    }
  /** Tear one note card off the board (`notes`). The event carries the card, so undo re-posts it. */
  | { readonly type: 'deleteNote'; readonly artifactId: string; readonly noteId: string }
  /**
   * Take one presenter's station card down, so that presenter listens instead (a facilitator's
   * gesture, before the walk starts). The card goes as its owner's `deleteNote` would take it.
   */
  | { readonly type: 'makeListener'; readonly artifactId: string; readonly noteId: string }
  /**
   * Set or clear one card's status (`notes` with `statuses`). `null` clears it; `reason` comes
   * only with a status, trimmed, 1–140 characters.
   */
  | {
      readonly type: 'markNote';
      readonly artifactId: string;
      readonly noteId: string;
      readonly status: string | null;
      readonly reason?: string;
    }
  /**
   * Choose a round's spotlight (`roles.pick: 'chosen'`). `client` sets the round's client
   * (`null` clears it, and its consultants with it); changing the client clears the round's
   * consultants. `consultants` sets 1–3 distinct human members, none the client. The client
   * needs `facilitate`; the consultants may be set by the round's client or a facilitator.
   */
  | {
      readonly type: 'spotlight';
      readonly round: number;
      readonly client?: string | null;
      readonly consultants?: readonly string[];
    }
  /**
   * Gather this step's artifact values into labelled clusters (`organize`). Clusters are held
   * next to the values, never written into them, so the artifact text stays as written.
   */
  | {
      readonly type: 'cluster';
      readonly artifactId: string;
      /** The step the values belong to; absent means the current step. */
      readonly stepId?: string;
      readonly clusters: readonly Cluster[];
    }
  | {
      readonly type: 'tag';
      readonly artifactId: string;
      readonly owner: string;
      readonly stepId?: string;
      readonly tags: readonly string[];
    }
  /**
   * Reveal every held value of an artifact to the room (Phase 7). Idempotent: releasing an
   * empty or already-released artifact is accepted and changes nothing.
   */
  | { readonly type: 'release'; readonly artifactId: string; readonly stepId?: string }
  /**
   * Flag one entry of the sender's own list, named by its text, or one of the sender's own note
   * cards, named by its `noteId` (Phase 7). There is no way to name someone else: a flag is a
   * statement the author makes about their own line.
   */
  | {
      readonly type: 'flagEntry';
      readonly artifactId: string;
      readonly entry: string;
      readonly tags: readonly string[];
    }
  /** Propose a string for this room, before the session runs (`design`). */
  | { readonly type: 'proposeString'; readonly string: LsStringPlan }
  | { readonly type: 'acceptProposal'; readonly proposalId: string }
  | { readonly type: 'rejectProposal'; readonly proposalId: string };

/** Session-wide settings the host may change (a `host:settings` capability). */
export interface SessionSettings {
  /** Which structure to run (by id), when a session has not started yet. */
  readonly structureId?: string;
  /**
   * The host asks everyone not to keep a local copy of this session. Absent or false means
   * local saving is allowed. It is a social contract the UI states plainly, not an
   * enforcement mechanism: every peer receives every artifact anyway.
   */
  readonly disableLocalSaving?: boolean;
}

/** One applyable fact, written by the engine from a permitted, valid command. */
export type Event =
  | {
      readonly type: 'memberJoined';
      readonly member: SessionMember;
      /** A running rotation's state with the newcomer appended; omitted when none runs. */
      readonly rotation?: RotationState | null;
    }
  /** A person was invited by a personal link; on the roster until their first claim. */
  | {
      readonly type: 'memberInvited';
      readonly peer: string;
      readonly name: string;
      readonly seat: string;
    }
  /** A guest respondent was invited (ADR 0047): on the roster with kind `guest` and a scope. */
  | {
      readonly type: 'guestInvited';
      readonly peer: string;
      readonly name: string;
      readonly seat: string;
      readonly guest: GuestInvite;
    }
  /** A guest recorded their consent to the consent sentence (ADR 0047). */
  | {
      readonly type: 'guestConsented';
      readonly peer: string;
      readonly at: number;
      readonly relayedBy?: string;
    }
  | { readonly type: 'lobbyJoined'; readonly knock: PendingKnock }
  | {
      readonly type: 'lobbyDenied';
      readonly peer: string;
      /** Who it was, for the log once they are gone (absent on older events). */
      readonly name?: string;
    }
  /**
   * A person re-joined under a new relay id (a tab refresh, a network change). The room gives
   * every socket a fresh opaque id, so this event is how the session keeps one person one
   * member: their entry moves from `from` to `peer`, and so do their own artifacts, their
   * place in the current grouping and in a running rotation.
   */
  | {
      readonly type: 'identityChanged';
      readonly from: string;
      readonly peer: string;
      /** The name they knocked with this time, when it is known. */
      readonly name?: string;
      /** When the new socket was admitted (their new admission order). */
      readonly at: number;
    }
  | { readonly type: 'memberLeft'; readonly peer: string; readonly rotation: RotationState | null }
  | {
      readonly type: 'kicked';
      readonly peer: string;
      readonly rotation: RotationState | null;
      /** Who it was, for the log once they are gone (absent on older events). */
      readonly name?: string;
    }
  /**
   * The room host is away: `acting` holds the owner's host duties until the owner returns
   * (ADR 0033). `scopes` is what `acting` held before, given back on the return.
   */
  | {
      readonly type: 'roomHostActing';
      readonly acting: string;
      readonly owner: string;
      readonly scopes: readonly string[];
    }
  /** The owner is back: the acting host gives back `scopes`, and `owner` hosts again. */
  | {
      readonly type: 'roomHostReturned';
      readonly owner: string;
      readonly acting: string;
      readonly scopes: readonly string[];
    }
  | {
      readonly type: 'capabilitiesGranted';
      readonly peer: string;
      readonly capabilities: readonly string[];
    }
  | {
      readonly type: 'capabilitiesRevoked';
      readonly peer: string;
      readonly capabilities: readonly string[];
    }
  | { readonly type: 'settingsChanged'; readonly settings: SessionSettings }
  /** The session started, on entry `stringIndex` of its string, at `stepIndex`. */
  | {
      readonly type: 'sessionStarted';
      /** The string the session runs, carried whole so every peer can interpret its steps. */
      readonly string: LsStringPlan;
      readonly stringIndex: number;
      readonly structureId: string;
      readonly stepIndex: number;
      readonly groups: readonly Group[];
      readonly artifacts: readonly Artifact[];
      readonly timer: TimerState | null;
      /** The rotation state when entry 0 starts on a `rotatePairs` step; null otherwise. */
      readonly rotation?: RotationState | null;
      /** A rotating-roles round's fixed seats when entry 0 starts on one; null otherwise. */
      readonly roleRound?: RoleRound | null;
      /** A stations walk's snapshot when entry 0 starts on a station walk; null otherwise. */
      readonly stationWalk?: StationWalk | null;
      /** The widening steps the start went past, if the room was too small for them. */
      readonly skipped: readonly SkippedStep[];
      /** The cohort span this start opens, when entry 0 starts with cohort tempo. */
      readonly cohorts?: CohortSpan | null;
      /** The run this start opens, 1-based; absent means the first run (ADR 0048). */
      readonly run?: number;
      /** The peer named as this run's asker when askers rotate (ADR 0048). */
      readonly asker?: string;
    }
  /**
   * The session entered one step: the next step of the structure, the next round of the same
   * step, or the first step of the next entry of the string.
   */
  | {
      readonly type: 'stepStarted';
      readonly structureId: string;
      readonly stepIndex: number;
      /** The string entry this step belongs to. */
      readonly stringIndex: number;
      /** `step`: the next step of the structure; `round`: the next round of the same step. */
      readonly from: 'start' | 'step' | 'round' | 'next';
      readonly groups: readonly Group[];
      readonly artifacts: readonly Artifact[];
      readonly timer: TimerState | null;
      /** The rotation state of the step being entered, or null when it is not a rotation. */
      readonly rotation: RotationState | null;
      /** The rotating-roles round's fixed seats, or null outside such a round. */
      readonly roleRound?: RoleRound | null;
      /** A stations walk's snapshot, or null outside a station walk. */
      readonly stationWalk?: StationWalk | null;
      /**
       * The widening steps this transition went past. Empty for a new round; a `next` entry starts
       * a fresh list (see `SessionState.skipped`).
       */
      readonly skipped: readonly SkippedStep[];
      /** The cohort span this step opens; absent when no span starts. */
      readonly cohorts?: CohortSpan | null;
    }
  | { readonly type: 'rosterChanged'; readonly rotation: RotationState | null }
  /** The current step's async gate opened (emitted alongside `stepStarted`, rounds included). */
  | {
      readonly type: 'gateOpened';
      readonly stepId: string;
      readonly entry: number;
      readonly deadlineAt: number | null;
    }
  /** A participant marked themself done (`true`) or no longer done (`false`) in the step. */
  | {
      readonly type: 'doneMarked';
      readonly peer: string;
      readonly stepId: string;
      readonly done: boolean;
      readonly relayedBy?: string;
    }
  /** The current step's gate closed; `abstained` is set when silence is `abstain`. */
  | {
      readonly type: 'gateClosed';
      readonly stepId: string;
      readonly reason: GateCloseReason;
      readonly abstained: readonly string[];
    }
  /** A cohort node opened: its inputs are closed and its gate clock starts at `at`. */
  | { readonly type: 'nodeOpened'; readonly nodeId: string; readonly at: number }
  /** A cohort node closed by its gate rule or a facilitator's hand. */
  | {
      readonly type: 'nodeClosed';
      readonly nodeId: string;
      readonly reason: GateCloseReason;
      readonly abstained: readonly string[];
    }
  /** A steward recorded a nudge or digest to a human member, for transparency and limits. */
  | {
      readonly type: 'reachRecorded';
      readonly peer: string;
      readonly kind: 'nudge' | 'digest';
      readonly stepId: string;
      readonly at: number;
    }
  /** This run's asker was named or changed (ADR 0048). */
  | { readonly type: 'askerSet'; readonly peer: string }
  /** The structure ended: its summary screen is now showing. */
  | { readonly type: 'summarized'; readonly summary: SummaryState }
  /**
   * The facilitator changed the next structure on the summary screen: the entry that changed
   * (`stringIndex`), the string as it now runs, and the summary prompt filled in again with the
   * new structure's title.
   */
  | {
      readonly type: 'nextChanged';
      readonly stringIndex: number;
      readonly string: LsStringPlan;
      readonly prompt: string;
    }
  | { readonly type: 'timerChanged'; readonly timer: TimerState | null }
  | { readonly type: 'groupingChanged'; readonly groups: readonly Group[] }
  | { readonly type: 'artifactPosted'; readonly artifact: Artifact; readonly relayedBy?: string }
  /** One note card was edited in place; its identity, place and provenance are unchanged. */
  | { readonly type: 'noteEdited'; readonly artifact: Artifact }
  /** One note card's ink was set or cleared; the record is the whole card, so undo can restore it. */
  | { readonly type: 'noteColored'; readonly artifact: Artifact }
  /** One note card moved on its board. */
  | { type: 'noteMoved'; readonly artifact: Artifact }
  /** One note card was torn off. The removed card travels with the event: undo re-posts it. */
  | { readonly type: 'noteDeleted'; readonly artifact: Artifact }
  /** One note card's status was set or cleared; the record is the whole card. */
  | { readonly type: 'noteMarked'; readonly artifact: Artifact }
  /** A board note was marked Keep (or unkept) for the ledger (ADR 0046). */
  | { readonly type: 'noteKept'; readonly artifact: Artifact }
  /** A commitment was marked done or dropped, or cleared back to open (ADR 0046). */
  | { readonly type: 'commitmentMarked'; readonly artifact: Artifact }
  /** A vote was added (`points` > 0) or taken back (`points` = 0). */
  | {
      readonly type: 'voted';
      readonly artifact: Artifact;
      readonly voter: string;
      readonly forId: string;
      readonly forOwner: string;
      readonly side: 'yes' | 'no';
      readonly relayedBy?: string;
    }
  /** A rating was written, or the same rater replaced it within the step. */
  | { readonly type: 'rated'; readonly artifact: Artifact }
  /** A score or survey answer was written, or the same owner replaced it (ADR 0042). */
  | { readonly type: 'scored'; readonly artifact: Artifact; readonly relayedBy?: string }
  /** A helper joined (`joined: true`) or left (`joined: false`) a commitment (ADR 0035 §11). */
  | {
      readonly type: 'commitmentJoined';
      readonly stepId: string;
      readonly artifactId: string;
      readonly owner: string;
      readonly helper: string;
      readonly joined: boolean;
      readonly relayedBy?: string;
    }
  /** A person took a seat in an open-seat step (ADR 0035 §13). */
  | {
      readonly type: 'seatTaken';
      readonly stringIndex: number;
      readonly stepId: string;
      readonly peer: string;
    }
  /** A person left a seat in an open-seat step (ADR 0035 §13). */
  | {
      readonly type: 'seatLeft';
      readonly stringIndex: number;
      readonly stepId: string;
      readonly peer: string;
    }
  /** One person's choices for a `choice` artifact were written (`option` absent: cleared). */
  | { readonly type: 'chose'; readonly artifact: Artifact; readonly relayedBy?: string }
  /** One owner's placements for a `placement` artifact were written (`null`: a card removed). */
  | { readonly type: 'placed'; readonly artifact: Artifact; readonly relayedBy?: string }
  /** One author's cells for a `grid` artifact were written (a cleared cell is removed). */
  | { readonly type: 'cellSet'; readonly artifact: Artifact; readonly relayedBy?: string }
  /** A step's artifact values were gathered into labelled clusters (`organize`). */
  | {
      readonly type: 'artifactsClustered';
      readonly stepId: string;
      readonly artifactId: string;
      readonly clusters: readonly Cluster[];
    }
  /** One value was tagged; an empty `tags` list removes the value's tags. */
  | {
      readonly type: 'artifactTagged';
      readonly stepId: string;
      readonly artifactId: string;
      readonly owner: string;
      readonly tags: readonly string[];
    }
  /**
   * A held artifact of a step was released: every value matching (step, artifact) becomes
   * visible to the room. One event for the whole artifact, so a wall fills in one apply.
   */
  | {
      readonly type: 'released';
      readonly stepId: string;
      readonly artifactId: string;
      /** Limit the release to these owners; absent releases every owner of the artifact. */
      readonly owners?: readonly string[];
    }
  /**
   * One entry of a list (by text) or one note card (by noteId) was flagged; an empty `tags` list
   * clears the entry's flags.
   */
  | {
      readonly type: 'entryTagged';
      readonly stepId: string;
      readonly artifactId: string;
      readonly owner: string;
      readonly entry: string;
      readonly tags: readonly string[];
    }
  /** A round's spotlight changed: the whole record after the change. */
  | { readonly type: 'spotlightSet'; readonly spotlight: Spotlight }
  /** A string was proposed for the room (design mode). */
  | { readonly type: 'stringProposed'; readonly proposal: StringProposal }
  /** A human accepted a proposal: its string replaces the room's carried string. */
  | {
      readonly type: 'proposalAccepted';
      readonly proposalId: string;
      readonly string: LsStringPlan;
    }
  | { readonly type: 'proposalRejected'; readonly proposalId: string };

/** An event as it travels on the wire: the fact plus the seq and time the host gave it. */
export interface SequencedEvent {
  readonly seq: number;
  /** Host-clock timestamp. */
  readonly at: number;
  /** The command's sender, so a peer can see who caused the change. */
  readonly by: string;
  readonly event: Event;
}

/** Why the engine refused a command. */
export type RejectionReason =
  | 'not-member'
  | 'missing-capability'
  | 'unknown-structure'
  | 'no-session'
  | 'invalid'
  | 'no-timer'
  | 'not-last-step'
  | 'stale-step'
  | 'unknown-peer'
  | 'cannot-target-host'
  | 'cannot-grant-unheld'
  | 'cannot-change-own-scope'
  | 'unknown-artifact'
  | 'unknown-note'
  | 'empty-note'
  | 'no-core-group'
  | 'agents-excluded'
  | 'rate-limited'
  | 'unknown-proposal'
  | 'stations-unseated'
  | 'gate-closed'
  | 'not-yet-open'
  | 'already-nudged'
  | 'digest-too-soon'
  | 'zone-full'
  | 'anonymous-closed'
  | 'ledger-full'
  | 'ledger-board-full'
  | 'not-owner'
  | 'guest-scope'
  | 'guest-consent'
  | 'no-cadence'
  | 'run-not-finished';

/** The outcome of asking the engine to apply a command. */
export type CommandResult =
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string };
