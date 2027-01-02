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
import type { z } from 'zod';

import type { RoomRule } from '@libcon/protocol';
import type { CatalogueKeypair, Charter, StarterCard } from '@libcon/protocol';
import type { ActiveCharterField } from './charter.js';
export type {
  CatalogueKeypair,
  Charter,
  RoomRule,
  RoomRuleKind,
  StarterCard,
} from '@libcon/protocol';
import type {
  Command as WireCommand,
  DeepReadonly,
  artifactPlanSchema,
  boardAxisSchema,
  boardPlanSchema,
  boardSchema,
  boardSlotSchema,
  expansionSchema,
  gateSchema,
  gridColumnSchema,
  gridPlanSchema,
  gridRowsSchema,
  gridWriteSchema,
  groupingPlanSchema,
  stepPlanSchema,
  structurePlanSchema,
  tempoSchema,
  timerPlanSchema,
  topicOutcomeSchema,
  zoneSchema,
} from '@libcon/protocol';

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
   * Host-clock time the member was admitted (ADR 0063 §3): slow mode measures from this,
   * never from the admission counter `joinedAt`. Kept across rekeys; absent in older
   * snapshots, where the reducer/engine falls back to `joinedAt`.
   */
  readonly admittedAt?: number;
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
  /** The member's per-group key, a did:key (ADR 0069): replicated in the roster, redacted from agents. */
  readonly key?: string;
  /**
   * True while a personally invited member has not opened their link yet. The member is on the
   * roster for every rule already; the first identity claim clears the flag (`identityChanged`).
   */
  readonly invited?: boolean;
  /**
   * A guest respondent's scope (ADR 0047): one artifact of one step, optional readback and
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
  /** An assembly member's declared model id (ADR 0073 §4): free text, 1–120 characters. */
  readonly model?: string;
  /** An assembly member's declared operator (ADR 0073 §4), free text. */
  readonly operator?: string;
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

/** The pseudo-step the session frame runs on (ADR 0058). */
export const FRAME_STEP_ID = '@frame';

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
  /** Set on a `skipWhenSettled` step: the earlier artifact that had nothing left to settle. */
  readonly settled?: string;
}

/** One column of a `grid` artifact, as the engine needs it (ADR 0043). */
export type GridColumnPlan = DeepReadonly<z.infer<typeof gridColumnSchema>>;

/** A labelled row of a `grid` artifact. */
export type GridLabelPlan = DeepReadonly<
  Extract<z.infer<typeof gridRowsSchema>, { kind: 'labels' }>['labels'][number]
>;

/** Where a `grid` artifact's rows come from (ADR 0043). */
export type GridRowsPlan = DeepReadonly<z.infer<typeof gridRowsSchema>>;

/** Who may write in which row of a `grid`: own row, any row, or everyone's but their own. */
export type GridWritePlan = DeepReadonly<z.infer<typeof gridWriteSchema>>;

/** A `grid` artifact's declaration: rows, columns, optional score scale and write rule (ADR 0043). */
export type GridPlan = DeepReadonly<z.infer<typeof gridPlanSchema>>;

/** What one artifact declares, as the engine needs it (never the whole definition). */
export type ArtifactPlan = DeepReadonly<z.infer<typeof artifactPlanSchema>>;

/** A grouping rule, as the engine needs it: the kind and the numbers that shape it. */
export type GroupingPlan = DeepReadonly<z.infer<typeof groupingPlanSchema>>;

/** Which timer actions a step allows (a definition declares it; the engine obeys it). */
export type TimerPlan = DeepReadonly<z.infer<typeof timerPlanSchema>>;

/** What an asynchronous step's gate waits for (the plan's own copy; the engine names no structure). */
export type Gate = DeepReadonly<z.infer<typeof gateSchema>>;

/** How a step runs: `sync` (a step timer), `async` (a gate), or `cohort` (a gate per node). */
export type Tempo = DeepReadonly<z.infer<typeof tempoSchema>>;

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
export type StepPlan = DeepReadonly<z.infer<typeof stepPlanSchema>>;

/** One axis line on an SVG board (ADR 0040 §6), opaque data the engine carries. */
export type SvgBoardAxis = DeepReadonly<z.infer<typeof boardAxisSchema>>;

/** One slot on an SVG board (ADR 0040 §6): fixed text or the rank-th voted card. */
export type SvgBoardSlot = DeepReadonly<z.infer<typeof boardSlotSchema>>;

/** An SVG board a step draws (ADR 0040 §4), opaque data the engine carries and never reads. */
export type SvgBoardPlan = DeepReadonly<z.infer<typeof boardSchema>>;

/** A structure, as a session and its LS string describe it. */
export type StructurePlan = DeepReadonly<z.infer<typeof structurePlanSchema>>;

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

/** One zone column a side board or notes artifact declares (ADR 0040 §6, ADR 0051). */
export type ZonePlan = DeepReadonly<z.infer<typeof zoneSchema>>;

/** One string-level side board (ADR 0035 §5): a label, optional prompt, ledger flag and zones. */
export type BoardPlan = DeepReadonly<z.infer<typeof boardPlanSchema>>;

/** One kept entry whose review date has come (ADR 0051), recorded on the room's state. */
export interface DueReview {
  readonly boardId: string;
  readonly noteId: string;
  readonly review: string;
  /**
   * Set for a removal coming up for review (ADR 0065): `boardId` and `noteId` are empty and
   * this names the person; the list shows it seven days before `review`.
   */
  readonly removal?: { readonly member: string; readonly name: string };
}

/** One person a ledger entry is credited to; `peer` lets a same-room re-import keep ownership. */
export interface LedgerPerson {
  readonly name: string;
  readonly peer?: string;
  /** The group key (did:key, ADR 0069) the person needs to keep ownership in the same group. */
  readonly key?: string;
}

/** One kept entry on a ledger board (ADR 0046). */
export interface LedgerEntry {
  readonly text: string;
  readonly by: LedgerPerson;
  readonly at: number;
  readonly status?: 'addressed' | 'retired';
  /** Who set `status` (the retire/reopen mark, ADR 0051). */
  readonly statusBy?: LedgerPerson;
  readonly review?: string;
  /** Who set `review` (ADR 0051). */
  readonly reviewBy?: LedgerPerson;
  /** Who follows the entry up, or `none yet` (ADR 0079). */
  readonly followUp?: string;
  /** Who last set `followUp` on the board (ADR 0079 §2). */
  readonly followUpBy?: LedgerPerson;
  /** The situation the decision answers: its proposal's driver line (ADR 0049). */
  readonly driver?: string;
  /** Who was there when the decision was recorded (ADR 0081). */
  readonly presence?: DecisionPresence;
  readonly zone?: string;
  /** A group-consented rule carried as an entry (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A consented room rule carried as an entry (ADR 0063 §2). */
  readonly roomRule?: RoomRule;
  /** A consented charter field carried as an entry (ADR 0071). */
  readonly charter?: Charter;
  /** Cross-kind provenance when imported across room kinds (ADR 0073 §6). */
  readonly provenance?: 'agreed by an agent assembly' | 'agreed by people';
}

/** One board in a room ledger file. */
export interface LedgerBoard {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  readonly zones?: ZonePlan[];
  readonly entries: readonly LedgerEntry[];
}

/** One open commitment in a room ledger file. */
export interface LedgerCommitment {
  readonly text: string;
  readonly by: LedgerPerson;
  readonly due?: string;
  readonly helpers: readonly string[];
  readonly at: number;
  /** Cross-kind provenance when imported across room kinds (ADR 0073 §6). */
  readonly provenance?: 'agreed by an agent assembly' | 'agreed by people';
}

/** One active removal carried in a room ledger (ADR 0065): name, seat hash, key and review date. */
export interface LedgerRemoval {
  readonly name: string;
  readonly seat?: string;
  readonly key?: string;
  readonly review: string;
}

/** The room ledger interchange file (ADR 0046): kept entries, open commitments and active removals. */
export interface Ledger {
  readonly format: 'libcon.ledger';
  readonly version: '0.1';
  /** The room kind the ledger came from (ADR 0073 §6): `'agents'` is an agent assembly; absent means people. */
  readonly assembly?: 'agents';
  readonly roomId: string;
  readonly title?: string;
  readonly exportedAt: number;
  readonly boards: readonly LedgerBoard[];
  readonly commitments: readonly LedgerCommitment[];
  readonly removals?: readonly LedgerRemoval[];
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

/** The outcome a topic asks of the meeting (ADR 0053). */
export type TopicOutcome = DeepReadonly<z.infer<typeof topicOutcomeSchema>>;

/** The published rule that expands consented topics into one structure per agreed topic. */
export type ExpansionRulePlan = DeepReadonly<z.infer<typeof expansionSchema>>;

/** One entry of an LS string, as the session runs it. */
export interface StringEntry {
  readonly structureId: string;
  /** Override of the structure's own invitation for this use. */
  readonly invitation?: string;
  /** Override of the structure's own prompt for this use. */
  readonly prompt?: string;
  /** An absolute time box for this entry in minutes (1–120, ADR 0053). */
  readonly timeBoxMinutes?: number;
  /** Per-use tempo overrides by step id of this structure. */
  readonly tempo?: Readonly<Record<string, Tempo>>;
  /** Run every step (`full`), or this entry's next-step screen only (`next-step`). */
  readonly run: 'full' | 'next-step';
  readonly carryOver: readonly CarryOver[];
  /** Note cards the entry opens with (ADR 0071 §3), posted by the state host. */
  readonly starterCards?: readonly StarterCard[];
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

/** Why a flag names a need (ADR 0064 §2): what the flagger needs, not what the author is. */
export type FlagNeed = 'safety' | 'respect' | 'on-topic' | 'privacy';

/** One person's need flag on one card (ADR 0064 §2). One flag per person per card. */
export interface NoteFlag {
  readonly artifactId: string;
  readonly noteId: string;
  /** The peer who raised the flag (the target, when it arrived by relay). */
  readonly peer: string;
  readonly need: FlagNeed;
  /** The step that was running when the flag was raised (for per-step counts). */
  readonly stepId: string;
  readonly at: number;
  /** The peer who relayed the person's flag (ADR 0062). */
  readonly relayedBy?: string;
}

/** One card that was withheld at some point, kept so old versions stay redacted after return. */
export interface WithheldHistoryEntry {
  readonly artifactId: string;
  readonly noteId: string;
  /** Host-clock time of the last withholding. */
  readonly at: number;
}

/** The record a withheld card carries (ADR 0064 §1). */
export interface WithheldInfo {
  /** The room rule id that withheld it, when a rule did. */
  readonly rule?: string;
  /** The need two or more flags agreed on, when flags did (ADR 0064 §2). */
  readonly need?: FlagNeed;
  /** Host-clock time the card was withheld. */
  readonly at: number;
}

/**
 * Who was there when a decision was recorded (ADR 0081), by display name. Empty lists are
 * left out; `agreed` is always present.
 */
export interface DecisionPresence {
  readonly agreed: readonly string[];
  /** Whose silence the room's lazy-consent rule counted as consent. */
  readonly silent?: readonly string[];
  /** Deciding members who left after the structure began and are not back. */
  readonly left?: readonly string[];
  /** People in the room without a say (watchers, agents in a people room, no `contribute`). */
  readonly notDeciding?: readonly string[];
}

/** What was said against a proposal on the way to its decision (ADR 0081 §4), by display name. */
export interface DecisionRaised {
  /** Each not yet or objection that was open to the room, in the order given. */
  readonly by: readonly {
    readonly name: string;
    readonly option: 'not-yet' | 'object';
    readonly reason?: string;
  }[];
  /** Whether the proposal's words changed after the first of them. */
  readonly changed: boolean;
}

/** A deciding member who left or was removed while a structure ran (ADR 0081 §1). */
export interface Departure {
  readonly peer: string;
  readonly name: string;
  readonly seat?: string;
  readonly at: number;
}

/** One card folded into another (ADR 0080): who wrote it and what it said. */
export interface FoldedCard {
  readonly owner: string;
  readonly noteId: string;
  readonly text: string;
  readonly source?: CardSource;
}

/** A card's source (ADR 0074 §1): at least one of an https link and a short citation. */
export interface CardSource {
  readonly url?: string;
  readonly cite?: string;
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
   * The card this one was first hung on, when that card was folded into the one it hangs on now
   * (ADR 0080): what was said about a duplicate stays with the card that took its words.
   */
  readonly attachedFrom?: string;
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
  /**
   * The reply (noteId) this card answers, when it answers a reply and so stacks under the
   * thread's first card instead (ADR 0041). Absent when `replyTo` already names it.
   */
  readonly answers?: string;
  /** A topic card's outcome tag (ADR 0053), set by its author. */
  readonly outcome?: TopicOutcome;
  /** A topic card's time box in minutes (ADR 0053), set by its author. */
  readonly timeBoxMinutes?: number;
  /** A commitment's by-when date (`YYYY-MM-DD`), when its artifact asks for one (ADR 0035 §11). */
  readonly due?: string;
  /** A note card's review date (`YYYY-MM-DD`, ADR 0049, ADR 0051); absent when it has none. */
  readonly review?: string;
  /** The peer who set `review` (ADR 0051), like `statusBy`. */
  readonly reviewBy?: string;
  /** A group-consented rule this side-board note or proposal states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A consented room rule this proposal or decision card carries (ADR 0063 §2). */
  readonly roomRule?: RoomRule;
  /** A consented charter field this proposal or decision card carries (ADR 0071 §1). */
  readonly charter?: Charter;
  /**
   * Set when this card is withheld from the group (ADR 0064 §1). Its presence hides the card
   * from everyone but its author, excludes it from ledgers and exports, and refuses replies to
   * it; `rule` names the room rule that withheld it.
   */
  readonly withheld?: WithheldInfo;
  /** True on a reply card written under a `replies: 'reflect'` room rule (ADR 0063 §1). */
  readonly reflection?: true;
  /** A proposal card's version (1 when absent; an amendment increments it, ADR 0049). */
  readonly version?: number;
  /** The proposal version the proposer confirmed (`confirmProposal`, ADR 0049). */
  readonly confirmedVersion?: number;
  /** An optional driver line on a proposal card (ADR 0049). */
  readonly driver?: string;
  /**
   * Who follows a proposal or decision up (ADR 0079): a name the room wrote, or `none yet`.
   * Free text, because the carrier is often outside the room.
   */
  readonly followUp?: string;
  /** The peer who last set `followUp` on a board entry (`setBoardFollowUp`, ADR 0079 §2). */
  readonly followUpBy?: string;
  /**
   * Where the card's claim comes from (ADR 0074 §1), when its artifact declares `sources`: an
   * https `url`, a plain-text `cite`, or both. The author's, like the text: held, revealed,
   * carried and blanked with the card.
   */
  readonly source?: CardSource;
  /**
   * Cards their authors folded into this one (ADR 0080), oldest first: each author's own words,
   * shown on the card, carried and blanked with it. The folded cards themselves have left.
   */
  readonly folded?: readonly FoldedCard[];
  /** Who was there when this decision was recorded (ADR 0081): on decision cards only. */
  readonly presence?: DecisionPresence;
  /** What was raised against this decision before it was agreed (ADR 0081 §4). */
  readonly raised?: DecisionRaised;
  /**
   * Earlier board entries this proposal's agreed decision retires (ADR 0049, ADR 0051),
   * declared on the proposal card and versioned with it.
   */
  readonly retires?: readonly { readonly boardId?: string; readonly noteId: string }[];
  /**
   * Present on a decision recorded from an agreed proposal (ADR 0049): the proposal card it
   * came from and the version agreed. Marks the entry as a group decision. An assembly's
   * decision also names the members who agreed (ADR 0073 §6).
   */
  readonly decision?: {
    readonly proposal: string;
    readonly version: number;
    readonly agreedBy?: readonly string[];
  };
  /** True for a note written by a watcher in an agent assembly (ADR 0073 §3). */
  readonly watcher?: true;
  /** The members who agreed when this decision was recorded (ADR 0073 §6). */
  readonly agreedBy?: readonly string[];
  /**
   * Set on a ledger entry imported across room kinds (ADR 0073 §6): the provenance its
   * agreement carries in this room ("agreed by an agent assembly" or "agreed by people").
   */
  readonly provenance?: 'agreed by an agent assembly' | 'agreed by people';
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

/** A proposed string, waiting for a human to accept, object to or reject (Phase 6 "design", ADR 0053). */
export interface StringProposal {
  readonly id: string;
  /** The peer that proposed it. */
  readonly by: string;
  /** Host-clock timestamp of the proposal. */
  readonly at: number;
  readonly string: LsStringPlan;
  /** `agenda-expansion` proposals are derived mid-session from a consented topic list (ADR 0053). */
  readonly kind?: 'string' | 'agenda-expansion';
  /** The string before an expansion, for a readable diff against the proposed string. */
  readonly base?: LsStringPlan;
  /** The source entry an expansion follows (its index in the string). */
  readonly entryIndex?: number;
  /** A one-line explanation of what the expansion includes and leaves out. */
  readonly detail?: string;
  /** When set (host clock), silence can count as consent only under the room's lazy-consent rule. */
  readonly deadlineAt?: number;
}

/** One eligible human's answer to an expansion proposal (ADR 0053). */
export interface ExpansionAnswer {
  readonly proposalId: string;
  readonly peer: string;
  readonly option: 'agree' | 'not-yet' | 'object';
  readonly at: number;
  /** The peer that relayed this answer from the person's own channel (ADR 0062). */
  readonly relayedBy?: string;
}

/** One eligible human's answer to the frame (ADR 0058). */
export type FrameOption = 'agree' | 'not-yet' | 'object';

/** One eligible human's recorded answer to the frame. */
export interface FrameAnswer {
  readonly peer: string;
  readonly option: FrameOption;
  readonly at: number;
  /** The peer that relayed this answer from the person's own channel (ADR 0062). */
  readonly relayedBy?: string;
}

/** The lazy-consent clause a frame may carry (ADR 0058). */
export interface FrameLazyConsent {
  readonly text: string;
  /** The scope the clause covers ("absent members may object within 24 h", …). */
  readonly scope?: string;
}

/** The previous run's frame, carried by a cadence run for its diff and one-tap prefill. */
export interface FrameSnapshot {
  readonly string: LsStringPlan;
  readonly lazyConsent?: FrameLazyConsent;
}

/**
 * The room's frame step (ADR 0058): the plan, its decision rule and any lazy-consent clause
 * agreed before entry 0 starts. The frame stays on state once agreed, because lazy consent
 * belongs only to the session whose agreed frame carries its clause.
 */
export interface FrameState {
  readonly version: number;
  readonly openedAt: number;
  readonly answers: readonly FrameAnswer[];
  readonly status: 'open' | 'agreed';
  /** The room's decision rule: every consent step needs each eligible human's answer. */
  readonly decisionRule: 'each-eligible-human';
  readonly lazyConsent?: FrameLazyConsent;
  /** `async` runs the frame as an async gate with silence `not-yet` (ADR 0036, ADR 0058 §2). */
  readonly tempo: 'sync' | 'async';
  /** On a cadence run: the previous run's agreed frame, for the diff and "Same as last time". */
  readonly previous?: FrameSnapshot;
  readonly agreedAt?: number;
  readonly agreedBy?: readonly string[];
  /** The charter adopted when the frame was agreed (ADR 0071 §2). */
  readonly adoptedCharter?: readonly ActiveCharterField[];
}

/** The four one-tap answers on a prompt card (ADR 0056). */
export type PromptAnswer = 'agree' | 'unsure' | 'disagree' | 'heart';

/**
 * One prompt card's answers (ADR 0056): one answer per peer per target, replaceable and
 * withdrawable. The step card's answers belong to one step instance; a board card's follow the
 * card across steps (`prompt-answers.ts`). `counts` is what the room sees; `answers` names who
 * gave which answer and never leaves the full host state (redacted copies keep the viewer's own
 * answer and the counts).
 */
export interface PromptAnswerCard {
  /**
   * The string entry (structure instance) the step runs in. With `stepId`, `round` and
   * `nodeId` this names the step card's instance; on a board card it is where its latest answer
   * was given.
   */
  readonly entry: number;
  readonly stepId: string;
  readonly round: number;
  /** Set inside a cohort span: the node whose step instance this is. */
  readonly nodeId?: string;
  /**
   * The prompt card: `'step'`, or `'note:<id>'` for one card on the board (a `noteId`, or
   * `<artifactId>@<owner>` for a value without a note id).
   */
  readonly target: string;
  /** How many people gave each answer. */
  readonly counts: Readonly<Record<PromptAnswer, number>>;
  /**
   * In an agent assembly, the watchers' advisory answers (ADR 0073 §3): shown beside the tally
   * and never fed into `counts`. Absent in a people room and when no watcher answered.
   */
  readonly watcherCounts?: Readonly<Record<PromptAnswer, number>>;
  /** One answer per peer who has answered. */
  readonly answers: Readonly<Record<string, PromptAnswer>>;
}

/** The kinds of process change a room may propose by consent (ADR 0054, ADR 0058, ADR 0064, ADR 0065). */
export type ProcessChangeKind =
  | 'extend'
  | 'skip'
  | 'repeat'
  | 'next-structure'
  | 'other'
  | 'frame-rule'
  | 'replies-off'
  | 'return-note'
  | 'remove-member'
  | 'renew-removal'
  | 'lift-removal'
  | 'rebind-seat';

/** Whether a Restorative Circle was offered before a removal proposal (ADR 0065). */
export type RemovalRepair = 'declined' | 'held' | 'not-offered';

/** The person concerned's own words on a removal change, editable while it is open. */
export interface ProcessChangeResponse {
  readonly text: string;
  readonly at: number;
}

/** One removal by consent (ADR 0065): what sticks to the seat until the review date or a lift. */
export interface RemovalRecord {
  /** The peer id of the member removed in this room; '' for one carried from a ledger. */
  readonly member: string;
  readonly name: string;
  readonly seat?: string;
  /** The group key (did:key, ADR 0069) the removal or suspension sticks to. */
  readonly key?: string;
  readonly review: string;
  readonly at: number;
  readonly agreedBy: readonly string[];
}

/** A member kicked while the group decides whether the removal stands (ADR 0065 §3). */
export interface SuspensionRecord {
  readonly member: string;
  readonly name: string;
  readonly seat?: string;
  readonly key?: string;
  readonly changeId: string;
  readonly at: number;
}

/** A human's answer to a process change: agree, not yet or object. */
export type ProcessChangeOption = 'agree' | 'not-yet' | 'object';

/** Whether a process change is still open or how it ended. */
export type ProcessChangeRecordStatus = 'open' | 'applied' | 'withdrawn' | 'expired';

/** One eligible human's recorded answer to a process change. */
export interface ProcessChangeAnswer {
  readonly peer: string;
  readonly option: ProcessChangeOption;
  readonly at: number;
  /** The peer that relayed this answer from the person's own channel (ADR 0062). */
  readonly relayedBy?: string;
}

/** Why an agreed process change could not apply yet; the answers stay recorded. */
export interface ProcessChangeBlocked {
  readonly reason: RejectionReason;
  readonly detail: string;
  readonly at: number;
}

/**
 * A process change proposed during a session (ADR 0054). Any member or agent may propose, but
 * only eligible humans answer; the structured change applies only after every one of them
 * agrees, and the question expires when the step (or summary) it was asked on changes. `other`
 * records the agreement without applying anything automatically.
 */
export interface ProcessChange {
  readonly id: string;
  readonly by: string;
  readonly at: number;
  readonly kind: ProcessChangeKind;
  /** The step or summary a change is about, or `room` for a removal change (ADR 0065). */
  readonly where: 'step' | 'summary' | 'room';
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepId?: string;
  readonly stepIndex?: number;
  readonly round?: number;
  /** `extend`: how many minutes to add. */
  readonly minutes?: number;
  /** `other`: the free text the room is asked to agree to. */
  readonly text?: string;
  /** `next-structure`: the replacement entry, as `changeNext` takes it. */
  readonly entry?: StringEntry;
  /** `next-structure`: the structure plan when it is not carried in the string. */
  readonly structure?: StructurePlan;
  /** `next-structure`: carry-overs of the entry after it, when replaced. */
  readonly following?: readonly CarryOver[];
  /** `frame-rule`: `lazy-consent` for adding/widening a clause, null/absent for dropping it. */
  readonly rule?: 'lazy-consent' | null;
  /** `frame-rule`: the scope the clause covers. */
  readonly scope?: string;
  /** `return-note`: the withheld card the room is asked to return (ADR 0064 §1). */
  readonly noteId?: string;
  /** Removal kinds: the human member concerned (peer id). */
  readonly member?: string;
  /** The person concerned's display name when the change was proposed, kept for the trail. */
  readonly memberName?: string;
  /** `remove-member`: the proposer's account of whether a Restorative Circle was offered. */
  readonly repair?: RemovalRepair;
  /** `remove-member` / `renew-removal`: the UTC date the removal ends unless renewed. */
  readonly review?: string;
  /** `remove-member` / `renew-removal`: hours the person concerned has to be heard. */
  readonly hearingHours?: number;
  /** `rebind-seat` (ADR 0069 §4): the new did:key the old seat and record move to. */
  readonly key?: string;
  /** The person concerned's own words, shown under the proposal while it is open. */
  readonly response?: ProcessChangeResponse;
  /** Set when a human's proposal arrived by relay (ADR 0062). */
  readonly relayedBy?: string;
  readonly status: ProcessChangeRecordStatus;
  readonly answers: readonly ProcessChangeAnswer[];
  /** Set when every eligible human agreed but the effect could not run; the change stays open. */
  readonly blocked?: ProcessChangeBlocked;
  readonly appliedAt?: number;
  /**
   * The change applied because the room agreed, or at once because narrowing or dropping a
   * silence-counts clause protects people (ADR 0058 §4).
   */
  readonly appliedBy?: 'room-agreement' | 'protects-members';
  /** The eligible humans who agreed when the change applied (the room's agreement). */
  readonly agreedBy?: readonly string[];
  readonly withdrawnAt?: number;
  readonly expiredAt?: number;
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
  /**
   * The room's knock-only link epoch (ADR 0070), starting at 0. The knock key is derived as
   * `knockKeyOf(roomKey, knockEpoch)`; `rotateKnockLink` increments it so a published `#n=`
   * link stops working without changing the room key.
   */
  readonly knockEpoch: number;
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
   * How often each step has started in an entry (1 on its first pass). The published consent
   * loop uses it to stop at `loop.max` rather than looping forever (ADR 0049). `loopSeen` is
   * the consent state when a loop last returned to the step, so a pass that changed nothing
   * does not send the room back again.
   */
  readonly stepVisits?: readonly {
    readonly stringIndex: number;
    readonly structureId: string;
    readonly stepId: string;
    readonly count: number;
    readonly loopSeen?: string;
  }[];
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
  /**
   * The round (1-based) the running step is on. Kept on the state, not only on the timer,
   * because ending a round's clock early (`skipTimer`) clears the timer without ending the
   * round: the count must survive so the next round is `round + 1`, not 1.
   */
  readonly stepRound?: number;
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
   * unheld, so a ballot's tallies cannot silently shrink after they become public. A release
   * ends with the visit to its step: entering the step again holds new answers again.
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
   * Kept entries whose review date has come, as the state host last saw on its tick or at a
   * run start (ADR 0051). Absent when none are due.
   */
  readonly dueReviews?: readonly DueReview[];
  /**
   * Peer ids the host kicked, with the seq of the kick. A kick is permanent for the session:
   * the capability to remove somebody would be pointless if they could knock again.
   */
  readonly banned: readonly string[];
  /** Removals by consent (ADR 0065): the seat and key are barred until the review date. */
  readonly removals: readonly RemovalRecord[];
  /** Kicks held as suspensions while the group decides (ADR 0065 §3). */
  readonly suspensions?: readonly SuspensionRecord[];
  /** The last `settingsChanged` value; `{}` before any has been applied. */
  readonly settings: SessionSettings;
  /**
   * The catalogue signing keypair (ADR 0072 §2): generated by the state host when a
   * `visibility: 'listed'` charter decision is recorded, dropped by a later `hidden` decision.
   * It is room state, sealed like every other field, carried by cadence and the sealed saved
   * record, left out of the plain ledger file and redacted from agents' views.
   */
  readonly catalogue?: CatalogueKeypair;
  /**
   * The room kind fixed when the session was created (ADR 0073 §1): `'agents'` is an agent
   * assembly where agents decide and people watch; absent means the room is made of people.
   * No command changes it; it survives migration, cadence runs and exports.
   */
  readonly assembly?: 'agents';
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
  /** The speaking-order round currently running, or null (ADR 0052). */
  readonly turn?: TurnRound | null;
  /** Completed speaking-order rounds of this run, oldest first (ADR 0052). */
  readonly turnRounds?: readonly TurnRecord[];
  /** Lazy-consent records from consent gates closed at their deadline (ADR 0049). */
  readonly lazyConsents?: readonly LazyConsentRecord[];
  /** Strings proposed for this room and not yet accepted or rejected, newest last. */
  readonly proposals: readonly StringProposal[];
  /** The session's frame step (ADR 0058): open until agreed, then kept for the session. */
  readonly frame: FrameState | null;
  /** The planned string of this run, without accepted topic expansions (ADR 0053). */
  readonly plannedString?: LsStringPlan;
  /** Host-clock timestamp when the current string entry started (ADR 0053). */
  readonly entryStartedAt?: number;
  /** Answers to open expansion proposals, one per peer per proposal (ADR 0053). */
  readonly expansionAnswers?: readonly ExpansionAnswer[];
  /**
   * One-tap answers on the running step instance's prompt cards (ADR 0056). Absent until
   * somebody answers in the current step; cleared when the step changes.
   */
  readonly promptAnswers?: readonly PromptAnswerCard[];
  /** Process changes proposed in this session and how each ended (ADR 0054). */
  readonly processChanges?: readonly ProcessChange[];
  /**
   * Need flags on cards (ADR 0064 §2): one per person per card, kept for withdrawal, thresholds
   * and per-step counts. Views never name flaggers.
   */
  readonly flags?: readonly NoteFlag[];
  /** The step whose replies the room agreed to turn off for the rest of the step (ADR 0064 §3). */
  readonly repliesOff?: { readonly stepId: string; readonly at: number };
  /** Humans who left during the running step (ADR 0064 §3 count, no names). */
  readonly stepDepartures?: number;
  /** Deciding members who left or were removed while a structure ran, newest last (ADR 0081). */
  readonly departures?: readonly Departure[];
  /**
   * Cards that were withheld at some point (ADR 0064 §1): when a withheld card returns, its
   * earlier versions stay out of other viewers' event logs even though the live card no
   * longer carries `withheld`. Kept in event order.
   */
  readonly withheldHistory?: readonly WithheldHistoryEntry[];
  /** Host-clock timestamp of the last applied event. */
  readonly updatedAt: number;
  /** The highest event seq applied. 0 means "no events yet". */
  readonly seq: number;
}

/**
 * One lazy-consent record (ADR 0049): when a consent step's gate closed at its deadline with
 * a room lazy-consent rule in force, the silence of eligible people counts as consent for the
 * proposal versions captured at that moment. Never recorded as a personal `agree` or as a
 * `not-yet` verdict.
 */
export interface LazyConsentRecord {
  readonly entry: number;
  readonly stepId: string;
  readonly artifactId: string;
  /** Set inside a cohort span: the node whose gate closed. */
  readonly nodeId?: string;
  /** The eligible people whose silence the gate closed over (counted only where unanswered). */
  readonly peers: readonly string[];
  /** The proposal version each proposal card stood at when the gate closed (`noteId -> version`). */
  readonly versions: Readonly<Record<string, number>>;
  readonly at: number;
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

/** A spoken round's public record (ADR 0052): order and passes only, never words. */
export interface TurnRound {
  /** 1-based within the run. */
  readonly id: number;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepId: string;
  /** Human members present, in the order they will speak (direction already applied). */
  readonly order: readonly string[];
  /** Index into `order` of the current speaker. */
  readonly index: number;
  /** 1 is admission order, -1 reverse; alternates each round. */
  readonly direction: 1 | -1;
  /** Who started this round (the previous round's starter rotates out). */
  readonly starter: string;
  /** Per-speaker seconds, when this round is timed. */
  readonly seconds?: number;
  /** Host-clock deadline of the current speaker, when `seconds` is set. */
  readonly turnEndsAt?: number;
  /** Passing is refused in this round (e.g. a consent-verdict round). */
  readonly noPass: boolean;
  /** Peers who passed their turn in this round. */
  readonly passes: readonly string[];
  readonly startedAt: number;
}

/** One completed speaking round, kept for exports and the next round's rotation (ADR 0052). */
export interface TurnRecord {
  readonly id: number;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepId: string;
  readonly order: readonly string[];
  readonly starter: string;
  readonly direction: 1 | -1;
  readonly passes: readonly string[];
  readonly seconds?: number;
  readonly noPass: boolean;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly ended: 'finished' | 'stopped';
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
  /** The part each helper said they will carry, by helper peer id (absent: none said). */
  readonly parts?: Readonly<Record<string, string>>;
}

/** The seated people of one open-seat step (ADR 0035 §13). */
export interface OpenSeats {
  readonly stringIndex: number;
  readonly stepId: string;
  readonly seated: readonly string[];
  /** Who held the seats when the step ended (ADR 0055); kept when a departure frees a live seat. */
  readonly closed?: readonly string[];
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

/** How a knock reached the room (ADR 0070): knock-only link, room key, or a seat. */
export type KnockVia = 'knock' | 'key' | 'seat';

/** A peer waiting in the lobby. Admitted peers never appear here. */
export interface PendingKnock {
  readonly peer: string;
  readonly name: string;
  readonly agent: boolean;
  readonly requested: readonly string[];
  readonly at: number;
  /** The knock's `kind` (`browser`, `node`, `bridge`), kept so admission can record it. */
  readonly kind?: string;
  /** How the knock arrived (ADR 0070): a knock-only link, the room key, or a seat. */
  readonly via?: KnockVia;
  /** The seat hash the knock presented (see `seat.ts`), carried into the admitted member. */
  readonly seat?: string;
  /** The group key (did:key, ADR 0069) the knock proved with its signature. */
  readonly key?: string;
  /** An assembly member's declared model id (ADR 0073 §4). */
  readonly model?: string;
  /** An assembly member's declared operator (ADR 0073 §4). */
  readonly operator?: string;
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

/** What one command asks for, derived from the protocol's Zod command schema. */
export type Command = WireCommand;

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
      /** The group key proved by this claim (ADR 0069), when it carried one. */
      readonly key?: string;
      /** The seat hash bound by this claim, when it carried one. */
      readonly seat?: string;
    }
  /** A member's group key was bound or moved by consent (ADR 0069 §2, §4). */
  | {
      readonly type: 'keyBound';
      readonly peer: string;
      /** Absent only on the event copy redacted for an agent. */
      readonly key?: string;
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
  /** A kick held as a suspension while the group decides whether to remove the member (ADR 0065 §3). */
  | {
      readonly type: 'memberSuspended';
      readonly suspension: SuspensionRecord;
    }
  /** A suspension was lifted because the change was withdrawn or an eligible human objected. */
  | {
      readonly type: 'suspensionLifted';
      readonly member: string;
      readonly name: string;
      readonly changeId: string;
      readonly reason: 'withdrawn' | 'objected';
      readonly at: number;
    }
  /** The person concerned gave their own words on a removal change (ADR 0065 §1). */
  | {
      readonly type: 'removalResponded';
      readonly changeId: string;
      readonly peer: string;
      readonly text: string;
      readonly at: number;
    }
  /** A removal by consent took effect (ADR 0065 §1). */
  | {
      readonly type: 'memberRemoved';
      readonly member: string;
      readonly name: string;
      readonly seat?: string;
      readonly key?: string;
      readonly review: string;
      readonly agreedBy: readonly string[];
      readonly at: number;
    }
  /** A removal's review date was moved to a new term (ADR 0065 §4). */
  | {
      readonly type: 'removalRenewed';
      readonly member: string;
      readonly name?: string;
      readonly review: string;
      readonly agreedBy: readonly string[];
      readonly at: number;
    }
  /** A removal ended early by the group's consent (ADR 0065 §4). */
  | {
      readonly type: 'removalLifted';
      readonly member: string;
      readonly name?: string;
      readonly at: number;
      readonly agreedBy?: readonly string[];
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
  /** The knock-only link was rotated (ADR 0070): `knockEpoch` moves to `epoch`. */
  | { readonly type: 'knockLinkRotated'; readonly epoch: number }
  /**
   * The session started: its string is chosen and the built-in frame step is open (ADR 0058).
   * Entry 0 starts later, when the room agrees the frame (`stepStarted` from `start`).
   */
  | {
      readonly type: 'sessionStarted';
      /** The string the session runs, carried whole so every peer can interpret its steps. */
      readonly string: LsStringPlan;
      /** The first entry's index, 0 (kept for the string walk). */
      readonly stringIndex: number;
      /** Board notes and ledger-seeded entries that are live from the first moment. */
      readonly artifacts: readonly Artifact[];
      /** The frame the room is asked to agree. */
      readonly frame: FrameState;
      /** The run this start opens, 1-based; absent means the first run (ADR 0048). */
      readonly run?: number;
      /** The peer named as this run's asker when askers rotate (ADR 0048). */
      readonly asker?: string;
      /** Removals seeded from a same-room ledger (ADR 0065 §2). */
      readonly removals?: readonly RemovalRecord[];
    }
  /** One eligible human answered the frame (ADR 0058); `option: null` clears their answer. */
  | {
      readonly type: 'frameAnswered';
      readonly peer: string;
      readonly option: FrameOption | null;
      readonly at: number;
      /** Set when a relaying peer sent the person's own answer (ADR 0062). */
      readonly relayedBy?: string;
    }
  /** Every eligible human agreed to the frame; entry 0 starts after this. */
  | {
      readonly type: 'frameAgreed';
      readonly at: number;
      readonly agreedBy: readonly string[];
      /** The charter fields in force at agreement, adopted for the session (ADR 0071 §2). */
      readonly charter?: readonly ActiveCharterField[];
    }
  /**
   * The open frame was amended (a new string or a new lazy-consent clause): a new version
   * clears every answer (ADR 0058 §1).
   */
  | {
      readonly type: 'frameAmended';
      readonly version: number;
      readonly at: number;
      /** Present when the rule changed; null clears it, absent leaves it as it was. */
      readonly rule?: FrameLazyConsent | null;
    }
  /**
   * The agreed session's lazy-consent clause changed mid-session (ADR 0058 §4): adding or
   * widening needed the room's agreement, narrowing/dropping applied at once.
   */
  | {
      readonly type: 'frameRuleSet';
      readonly rule: FrameLazyConsent | null;
      readonly at: number;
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
      /** `step`: the next step; `round`: the next round; `repeat`: the step started again. */
      readonly from: 'start' | 'step' | 'round' | 'next' | 'repeat';
      readonly groups: readonly Group[];
      readonly artifacts: readonly Artifact[];
      readonly timer: TimerState | null;
      /** The rotation state of the step being entered, or null when it is not a rotation. */
      readonly rotation: RotationState | null;
      /** The rotating-roles round's fixed seats, or null outside such a round. */
      readonly roleRound?: RoleRound | null;
      /** A stations walk's snapshot, or null outside a station walk. */
      readonly stationWalk?: StationWalk | null;
      /** Set when a consent loop returned to this step: the consent state it returned with. */
      readonly loopSeen?: string;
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
  | {
      readonly type: 'artifactPosted';
      readonly artifact: Artifact;
      readonly relayedBy?: string;
      /** The catalogue keypair a `visibility: 'listed'` decision creates (ADR 0072 §2). */
      readonly catalogueKey?: CatalogueKeypair;
    }
  /** One note card was edited in place; its identity, place and provenance are unchanged. */
  | { readonly type: 'noteEdited'; readonly artifact: Artifact }
  /** One note card's ink was set or cleared; the record is the whole card, so undo can restore it. */
  | { readonly type: 'noteColored'; readonly artifact: Artifact }
  /** A topic card's outcome or time box was set or cleared (ADR 0053). */
  | { readonly type: 'topicUpdated'; readonly artifact: Artifact }
  /** One eligible human answered an expansion proposal (ADR 0053). */
  | {
      readonly type: 'expansionAnswered';
      readonly proposalId: string;
      readonly peer: string;
      readonly option: 'agree' | 'not-yet' | 'object' | null;
      readonly at: number;
      /** Set when a relaying peer sent the person's own answer (ADR 0062). */
      readonly relayedBy?: string;
    }
  /**
   * One person gave, changed or withdrew a one-tap answer on a prompt card (ADR 0056).
   * `counts` is the tally after the change so a redacted log still carries the room's counts;
   * `peer` is blank and `answer` null in a redacted copy of somebody else's answer.
   */
  | {
      readonly type: 'promptAnswered';
      readonly entry: number;
      readonly stepId: string;
      readonly round: number;
      readonly nodeId?: string;
      readonly target: string;
      readonly peer: string;
      readonly answer: PromptAnswer | null;
      readonly counts: Readonly<Record<PromptAnswer, number>>;
      /** In an assembly, the watchers' advisory counts (ADR 0073 §3); absent otherwise. */
      readonly watcherCounts?: Readonly<Record<PromptAnswer, number>>;
      readonly at: number;
      /** Set when a relaying peer sent the person's own answer; dropped when redacted (ADR 0062). */
      readonly relayedBy?: string;
    }
  /** One note card moved on its board. */
  | { type: 'noteMoved'; readonly artifact: Artifact }
  /** One note card was torn off. The removed card travels with the event: undo re-posts it. */
  | { readonly type: 'noteDeleted'; readonly artifact: Artifact }
  /**
   * An author folded their card into another (ADR 0080): `artifact` leaves like a torn card,
   * and `into` is the target card as it now reads, with the folded words in `folded`.
   */
  | { readonly type: 'noteFolded'; readonly artifact: Artifact; readonly into: Artifact }
  /** One note card's status was set or cleared; the record is the whole card. */
  | { readonly type: 'noteMarked'; readonly artifact: Artifact }
  /** A card was withheld from the group by a room rule (ADR 0063 §3, ADR 0064 §1). */
  | {
      readonly type: 'noteWithheld';
      readonly artifactId: string;
      readonly noteId: string;
      readonly withheld: WithheldInfo;
    }
  /** A withheld card returned to the group after its author's revision (ADR 0064 §1). */
  | {
      readonly type: 'noteReturned';
      readonly artifactId: string;
      readonly noteId: string;
      readonly by: string;
    }
  /** One person raised, changed or withdrew a need flag on one card (ADR 0064 §2). */
  | {
      readonly type: 'noteFlagged';
      readonly artifactId: string;
      readonly noteId: string;
      readonly peer: string;
      readonly need: FlagNeed | null;
      /** The need being cleared or replaced, when there was one (kept for redacted replay). */
      readonly previousNeed?: FlagNeed;
      /** The step running when the flag was raised, for per-step counts. */
      readonly stepId: string;
      readonly at: number;
      /** Set when a relaying peer sent the person's own flag; dropped when redacted (ADR 0062). */
      readonly relayedBy?: string;
    }
  /** Every flag on one card was cleared (author edit or a `return-note` agreement; ADR 0064 §1–§2). */
  | {
      readonly type: 'noteFlagsCleared';
      readonly artifactId: string;
      readonly noteId: string;
      readonly at: number;
    }
  /** The room agreed to turn replies off for the rest of the step (ADR 0064 §3). */
  | { readonly type: 'repliesDisabled'; readonly stepId: string; readonly at: number }
  /** One board note's review date was set or cleared (ADR 0051). */
  /** A board entry's review date or follow-up changed (ADR 0051, ADR 0079 §2). */
  | { readonly type: 'noteReviewed'; readonly artifact: Artifact }
  /** A proposer confirmed an amended proposal's current version (ADR 0049). */
  | { readonly type: 'proposalConfirmed'; readonly artifact: Artifact }
  /** Silence at a consent gate deadline counted as consent under the room's rule (ADR 0049). */
  | { readonly type: 'lazyConsented'; readonly record: LazyConsentRecord }
  /** A board note was marked Keep (or unkept) for the ledger (ADR 0046). */
  | { readonly type: 'noteKept'; readonly artifact: Artifact }
  /** The kept entries whose review dates have come, as a host tick or run start saw (ADR 0051). */
  | { readonly type: 'reviewsDue'; readonly entries: readonly DueReview[] }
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
      /** When joining: the part of the commitment the helper will carry. */
      readonly part?: string;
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
  /** An open-seat step ended with these people seated; kept for `roles.sameAs` (ADR 0055). */
  | {
      readonly type: 'seatsClosed';
      readonly stringIndex: number;
      readonly stepId: string;
      readonly seated: readonly string[];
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
  /** A spoken round started (ADR 0052): the whole record with the computed order. */
  | { readonly type: 'turnStarted'; readonly turn: TurnRound }
  /** The current speaker moved, passed, was advanced or the timer changed. */
  | { readonly type: 'turnAdvanced'; readonly turn: TurnRound }
  /** The spoken round ended (last speaker done, stopped, or no speaker left). */
  | { readonly type: 'turnEnded'; readonly record: TurnRecord }
  /** A process change was proposed for the room's consent (ADR 0054). */
  | { readonly type: 'processProposed'; readonly change: ProcessChange }
  /** An eligible human answered a process change; `option: null` clears their answer. */
  | {
      readonly type: 'processAnswered';
      readonly changeId: string;
      readonly peer: string;
      readonly option: ProcessChangeOption | null;
      readonly at: number;
      /** Set when a relaying peer sent the person's own answer (ADR 0062). */
      readonly relayedBy?: string;
    }
  /** The proposer withdrew their open process change. */
  | { readonly type: 'processWithdrawn'; readonly changeId: string; readonly at: number }
  /** Every eligible human agreed: the engine applies the change for the room's agreement. */
  | {
      readonly type: 'processApplied';
      readonly changeId: string;
      readonly at: number;
      readonly agreedBy: readonly string[];
      /** `protects-members` when a narrowing frame-rule applied at once (ADR 0058 §4). */
      readonly appliedBy?: 'room-agreement' | 'protects-members';
    }
  /** Every eligible human agreed, but the effect could not run yet; the change stays open. */
  | {
      readonly type: 'processBlocked';
      readonly changeId: string;
      readonly reason: RejectionReason;
      readonly detail: string;
      readonly at: number;
    }
  /** A string was proposed for the room (design mode). */
  | { readonly type: 'stringProposed'; readonly proposal: StringProposal }
  /** A human accepted a proposal: its string replaces the room's carried string. */
  | {
      readonly type: 'proposalAccepted';
      readonly proposalId: string;
      readonly string: LsStringPlan;
      /** For a mid-session expansion: the summary prompt recomputed for the new next structure. */
      readonly prompt?: string;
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
  | 'own-card'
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
  | 'run-not-finished'
  | 'no-speakers'
  | 'turn-active'
  | 'no-turn'
  | 'not-your-turn'
  | 'turn-untimed'
  | 'turn-not-silent'
  | 'turn-no-pass'
  | 'removed'
  | 'assembly-excluded-step'
  | 'seat-taken'
  | 'room-rule'
  | 'invite-only'
  | 'group-full'
  | 'agents-not-allowed'
  | 'over-charter'
  | 'key-required';

/** The outcome of asking the engine to apply a command. */
export type CommandResult =
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string };
