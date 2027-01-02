/**
 * The plain-object views the room page renders: `FlowView` and the pieces it is built from.
 * They are pure data, derived from a `SessionState` by `projectView`.
 */
import type { EarlierVote } from './earlier-votes.js';
import type {
  ActiveCharterField,
  ActiveRoomRule,
  CadenceStatus,
  CardSource,
  Charter,
  CharterValues,
  DerivationMethod,
  FlagNeed,
  FrameOption,
  GateCloseReason,
  HeatOf,
  LsStringPlan,
  RoomRule,
  ProcessChangeKind,
  ProcessChangeOption,
  PromptAnswer,
  ProposalConsentStatus,
  RemovalRepair,
  SequencedEvent,
  StepRole,
  SvgBoardPlan,
  DecisionPresence,
  DecisionRaised,
} from '@libcon/engine';

import type { ActivityEntry } from '../activity.js';
import type { RatingView } from '../ratings.js';
import type { StatementChange } from '../statement.js';
import type {
  BoardView,
  ChoiceView,
  DueReviewView,
  FoldedCardView,
  GridView,
  OpenCommitmentView,
  OpenSeatsView,
  PlacementView,
  ScoreView,
  SealedView,
  SlotTally,
  WithheldView,
} from '../flow-primitives.js';

/** One person shown in the session. */
export interface RosterView {
  readonly peer: string;
  readonly name: string;
  readonly roles: readonly string[];
  /** True for an agent peer (the badge, and the exclusion rules that follow it). */
  readonly agent: boolean;
  /** The scopes this member holds, as the roster control lists them. */
  readonly capabilities: readonly string[];
  /** The member's per-group key (did:key, ADR 0069); never shown or sent to an agent. */
  readonly key?: string;
  /**
   * The stable seat hash the room keeps across a rejoin (the proof a returning browser claims);
   * absent for a member admitted without a seat.
   */
  readonly seat?: string;
  /** Admission order, kept across a rejoin: the first six people take the first six inks. */
  readonly joinedAt?: number;
  /** True while a personally invited member has not opened their link yet. */
  readonly invited?: boolean;
  /** True for a guest respondent (ADR 0047): outside the room, never counted as a member. */
  readonly guest?: true;
  /** True for a watcher in an agent assembly (ADR 0073 §3): a person who watches and never counts. */
  readonly watcher?: true;
  /** An assembly member's declared model id (ADR 0073 §4). */
  readonly model?: string;
  /** An assembly member's declared operator (ADR 0073 §4). */
  readonly operator?: string;
}

/** One group of the current step, by name. */
export interface GroupView {
  readonly id: string;
  readonly names: readonly string[];
  /** The peer ids behind those names, so a surface can say "I am with this person". */
  readonly members: readonly string[];
  /** The group's client this step (a roles step): the peer whose turn it is, if any. */
  readonly client?: string | undefined;
}

/** A round's spotlight (`roles.pick: 'chosen'`): client and consultants by peer id (names: roster). */
export interface SpotlightView {
  readonly round: number;
  /** Absent until the facilitator (or the round's client) names one. */
  readonly client?: string | undefined;
  readonly consultants: readonly string[];
}

/** The active speaking-order round, as the room shows it (ADR 0052). */
export interface TurnView {
  readonly id: number;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepId: string;
  /** Human members in speaking order (direction applied), by peer id. */
  readonly order: readonly string[];
  readonly index: number;
  readonly direction: 1 | -1;
  readonly starter: string;
  /** Per-speaker seconds, when this round is timed. */
  readonly seconds?: number;
  /** Client-local milliseconds left on the current speaker's timer, or null without one. */
  readonly remainingMs: number | null;
  readonly noPass: boolean;
  readonly passes: readonly string[];
  readonly startedAt: number;
}

/** A step's declared speaking-round hint (ADR 0052). */
export interface StepSpeakingOrderView {
  readonly noPass?: boolean;
  readonly seconds?: number;
}

/** A widening step the structure went past, as the room sees it. */
export interface SkippedStepView {
  readonly stepId: string;
  readonly title: string;
  /** How many people the step would have seated together (who make the whole room). */
  readonly people: number;
  /** The step the room landed on instead. */
  readonly landedOn: string;
  /** Set when the step was a rotating round no group had a client for: the round's number. */
  readonly round?: number;
  /** Set when the step was a stations round past the stations the walk seats: how many it seats. */
  readonly stations?: number;
  /** Set when the step only has work while something is unsettled, and nothing was. */
  readonly settled?: true;
  /**
   * Set when a later step asks whether this one is needed (`reworkLoop`): the room has not been
   * asked yet, so going past it is the plan, not something skipped.
   */
  readonly onRequest?: true;
}

/** A note in the shared harvest. */
export interface HarvestEntry {
  readonly name: string;
  readonly text: string;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
}

/** One note card as a board renders it: identity, author, place and provenance. */
export interface NoteCardView {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  /** The step this copy sits in (the current rung for a carried card). */
  readonly stepId: string;
  /** The step the card was born in; the provenance mark reads it. */
  readonly bornStepId: string;
  /** The structure the card was born in when a carry brought it from an earlier entry. */
  readonly bornStructure?: string;
  readonly pos?: { readonly x: number; readonly y: number };
  /** The zone the card sits in (ADR 0040 §7), an id its notes artifact declares. */
  readonly zone?: string;
  readonly held: boolean;
  /** The card (noteId) of the step's `attachTo` artifact this note hangs on; absent otherwise. */
  readonly attachedTo?: string;
  /** The slot (id) a slotted card fills (ADR 0035 §8); absent on other cards. */
  readonly slot?: string;
  /** The status the card carries (`markNote`); absent when unmarked. */
  readonly status?: string;
  /** The peer who set the status. */
  readonly statusBy?: string;
  /** The reason given with the status, 1 to 140 characters. */
  readonly reason?: string;
  /** The ink the author chose for this card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  /** The card (noteId) this card answers on the same notes artifact; absent on a root. */
  readonly replyTo?: string;
  /** The reply this card answers, and its author, when it answers a reply in the stack. */
  readonly answers?: { readonly noteId: string; readonly ownerName: string };
  /** A proposal card's review date (`YYYY-MM-DD`, ADR 0049). */
  readonly review?: string;
  /** The peer who set `review` (ADR 0051). */
  readonly reviewBy?: string;
  /** A proposal card's driver line (ADR 0049). */
  readonly driver?: string;
  /** Who follows a proposal or decision up, or `none yet` (ADR 0079). */
  readonly followUp?: string;
  /** Cards their authors folded into this one, with each author's words (ADR 0080). */
  readonly folded?: readonly FoldedCardView[];
  /** On a decision card: who was there when it was recorded (ADR 0081). */
  readonly presence?: DecisionPresence;
  /** What was raised against it before it was agreed (ADR 0081 §4). */
  readonly raised?: DecisionRaised;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  /** A group-consented rule this card states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A consented room rule this proposal or decision card carries (ADR 0063 §2). */
  readonly roomRule?: RoomRule;
  /** A consented charter field this proposal or decision card carries (ADR 0071 §1). */
  readonly charter?: Charter;
  /** Set while the card is withheld from the group (ADR 0064 §1). */
  readonly withheld?: WithheldView;
  /** This viewer's own need flag on the card, if they raised one (ADR 0064 §2). */
  readonly myFlag?: FlagNeed;
  /** True for a recorded decision or carried rule/charter card, which cannot be flagged. */
  readonly canFlag?: false;
  /** True on a reply written under a `replies: 'reflect'` room rule (ADR 0063 §1). */
  readonly reflection?: true;
  /** A proposal card's version (ADR 0049). */
  readonly version?: number;
  /** The version the proposer confirmed (ADR 0049). */
  readonly confirmedVersion?: number;
  /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
  readonly outcome?: 'report' | 'explore' | 'decide';
  /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
  readonly timeBoxMinutes?: number;
  /**
   * The relayer's display name when this value was written on its author's behalf
   * (`relayFor`); absent when its owner wrote it. The owner stays the author.
   */
  readonly relayedBy?: string;
}

/**
 * Why a proposal the decide step did not record stayed open. Counts only, never
 * names, so it is safe for every viewer; `reason` is the wording the verdict board shows.
 */
export interface OpenBecauseView {
  /** The consent status that kept the proposal from being recorded. */
  readonly status: Exclude<ProposalConsentStatus, 'agreed'>;
  readonly agree: number;
  readonly notYet: number;
  readonly objects: number;
  readonly noAnswer: number;
  /** One line saying why, built from the status and counts. */
  readonly reason: string;
}

/** One value a step collects, as the view shows it. */
export interface ArtifactView {
  /** The declaration in the current step: `notes`, `list`, `votes`, `commitment`. */
  readonly artifactId: string;
  readonly kind: string;
  readonly scope: 'participant' | 'group';
  /** The label the structure gives it ("My 15%", "What we saw"), or the id when it has none. */
  readonly label: string;
  /** The declaration's own label, before the first-person/third-person adjustment. */
  readonly declarationLabel: string;
  /** True while this value is held: written by its author, not yet released to the room. */
  readonly held: boolean;
  /** The id to send back with `postNote`/`vote`: the same declaration id. */
  readonly owner: string;
  /** A person's or group's value: text for a note, entries for a list, dots for votes. */
  readonly text: string;
  readonly entries: readonly string[];
  /** The writer's display name (a person, or "Group g1-1"). */
  readonly ownerName: string;
  /** The step this value sits in (the current rung for a carried card). */
  readonly stepId: string;
  /** The card's stable identity (`notes` values); the board animates and edits by it. */
  readonly noteId?: string;
  /** The step the card was born in (provenance); absent means born where it sits. */
  readonly bornStepId?: string;
  /** The structure the card was born in when a carry brought it from an earlier entry. */
  readonly bornStructure?: string;
  /** Where the card sits on its board, fractions 0–1; absent means flow order. */
  readonly pos?: { readonly x: number; readonly y: number };
  /** The zone the card sits in (ADR 0040 §7), an id its notes artifact declares. */
  readonly zone?: string;
  /** The zones the notes artifact declares (ADR 0040 §6): id, label, prompt and optional capacity. */
  readonly zones?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prompt?: string;
    readonly capacity?: number;
  }[];
  /** A votes declaration's dot allocation (the plan's jar); absent for other kinds. */
  readonly jar?: number;
  /** The artifact this notes artifact's cards hang on (the declaration's `attachTo`). */
  readonly attachTo?: string;
  /** The card (noteId) of `attachTo` this value hangs on; absent when it hangs on nothing. */
  readonly attachedTo?: string;
  /** The status the card carries (`markNote`); absent when unmarked. */
  readonly status?: string;
  /** The peer who set the status. */
  readonly statusBy?: string;
  /** The reason given with the status, 1 to 140 characters. */
  readonly reason?: string;
  /** The ink the author chose for this card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  /** The card (noteId) this card answers on the same notes artifact; absent on a root. */
  readonly replyTo?: string;
  /** The reply this card answers, and its author, when it answers a reply in the stack. */
  readonly answers?: { readonly noteId: string; readonly ownerName: string };
  /** A proposal card's review date (`YYYY-MM-DD`, ADR 0049). */
  readonly review?: string;
  /** The peer who set `review` (ADR 0051). */
  readonly reviewBy?: string;
  /** A proposal card's driver line (ADR 0049). */
  readonly driver?: string;
  /** Who follows a proposal or decision up, or `none yet` (ADR 0079). */
  readonly followUp?: string;
  /** Cards their authors folded into this one, with each author's words (ADR 0080). */
  readonly folded?: readonly FoldedCardView[];
  /** On a decision card: who was there when it was recorded (ADR 0081). */
  readonly presence?: DecisionPresence;
  /** What was raised against it before it was agreed (ADR 0081 §4). */
  readonly raised?: DecisionRaised;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  /** A group-consented rule this card states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A consented room rule this proposal or decision card carries (ADR 0063 §2). */
  readonly roomRule?: RoomRule;
  /** A consented charter field this proposal or decision card carries (ADR 0071 §1). */
  readonly charter?: Charter;
  /** Set while the card is withheld from the group (ADR 0064 §1). */
  readonly withheld?: WithheldView;
  /** This viewer's own need flag on the card, if they raised one (ADR 0064 §2). */
  readonly myFlag?: FlagNeed;
  /** True for a recorded decision or carried rule/charter card, which cannot be flagged. */
  readonly canFlag?: false;
  /** True on a reply written under a `replies: 'reflect'` room rule (ADR 0063 §1). */
  readonly reflection?: true;
  /** A proposal card's version (ADR 0049). */
  readonly version?: number;
  /** The version the proposer confirmed (ADR 0049). */
  readonly confirmedVersion?: number;
  /** The members whose agreement recorded a decision (ADR 0073 §6). */
  readonly agreedBy?: readonly string[];
  /**
   * On a proposal card of the decide step (`recordDecisions`) that was not recorded: why it stayed
   * open. Absent on recorded cards.
   */
  readonly openBecause?: OpenBecauseView;
  /** Declaration flags for proposal cards (ADR 0049). */
  readonly versioned?: boolean;
  readonly reviewable?: boolean;
  readonly driverLine?: boolean;
  /** A notes artifact whose cards take, or require, who follows them up (ADR 0079). */
  readonly followUpLine?: 'optional' | 'required';
  /** A notes artifact that takes, or requires, a source on each card (ADR 0074 §1). */
  readonly sources?: 'optional' | 'required';
  readonly rules?: readonly string[];
  /** True when proposal cards of this artifact may carry a consented room rule (ADR 0063). */
  readonly roomRules?: boolean;
  /** True when proposal cards of this artifact may carry a consented charter field (ADR 0071). */
  readonly charterProposals?: boolean;
  /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
  readonly outcome?: 'report' | 'explore' | 'decide';
  /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
  readonly timeBoxMinutes?: number;
  /** Topic cards (ADR 0053): authors may set an outcome and a time box on their cards. */
  readonly topic?: true;
  /**
   * The relayer's display name when this value was written on its author's behalf
   * (`relayFor`); absent when its owner wrote it. The owner stays the author.
   */
  readonly relayedBy?: string;
  /** Who may write this artifact: only the facilitator, or only the step's role holders. */
  readonly writer?: 'facilitator' | 'role';
  /** True when the artifact is settled and read-only for everyone (a voted statement, §8). */
  readonly readOnly?: boolean;
  /** The statuses a card of this artifact may carry (the declaration's `statuses`). */
  readonly statuses?: readonly string[];
  /** The statuses a card must carry to travel into this step (the declaration's `carryStatus`). */
  readonly carryStatus?: readonly string[];
  /** Who may mark a card: its author, or its group (the declaration's `marker`). */
  readonly marker?: 'author' | 'group';
  /** A position artifact's axes, in declaration order. */
  readonly axes?: readonly string[];
  /** This person's place on each axis, 0–1; absent until they have placed themself. */
  readonly position?: Readonly<Record<string, number>>;
  /** A links artifact's notes artifact (the declaration's `between`). */
  readonly between?: string;
  /** A links artifact's relations, in declaration order. */
  readonly relations?: readonly string[];
  /** A links artifact's zone of wholes (`part-of` links, ADR 0074 §2). */
  readonly wholes?: string;
  /** A link card's two ends (noteIds of `between`); absent on other kinds. */
  readonly ends?: readonly [string, string];
  /** A link card's relation; absent on other kinds. */
  readonly relation?: string;
  /** `choice` / `placement`: the target notes artifact of this step (ADR 0035 §2, §12). */
  readonly of?: string;
  /** `choice`: the options a card may take, in declaration order. */
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  /** `choice`: the options are the fixed per-card consent set (ADR 0035 §7). */
  readonly consent?: true;
  /** `notes`: the sentence-composer starter shown before the cursor (ADR 0035 §8). */
  readonly prefix?: string;
  /** `notes`: the columns a slotted card fills (ADR 0035 §8). */
  readonly slots?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prefix?: string;
  }[];
  /** `notes`: the assembled sentence template with `{slotId}` placeholders. */
  readonly sentence?: string;
  /** A self-attaching chain's maximum length, the root counting as 1 (ADR 0035 §4). */
  readonly depth?: number;
  /** `votes`: the points one dot is worth (ADR 0035 §12); absent means 1. */
  readonly step?: number;
  /** `votes`: the points allowed on one entry (ADR 0035 §12). */
  readonly maxPerEntry?: number;
  /** `votes`: the allocation applies to each slot separately (ADR 0035 §8). */
  readonly perSlot?: boolean;
  /** `votes`: dots go only to other people’s cards (no own or own-group cards). */
  readonly othersOnly?: true;
  /** `votes`: dots go only to cards of `of` in this zone. */
  readonly ofZone?: string;
  /** When a held artifact's values open (ADR 0035 §3), resolved for the declaration. */
  readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
  /** A commitment that asks for a by-when date (ADR 0035 §11). */
  readonly due?: boolean;
  /** A commitment others may join as helpers (ADR 0035 §11). */
  readonly joinable?: boolean;
  /** A card's own slot on a slotted notes artifact (ADR 0035 §8). */
  readonly slot?: string;
  /** A notes artifact takes many cards per person (`multiple: true`); absent: one answer. */
  readonly multiple?: boolean;
  /** A commitment's by-when date, when the writer gave one (ADR 0035 §11). */
  readonly dueDate?: string;
  /** A commitment's helpers, by peer id (ADR 0035 §11). */
  readonly helpers?: readonly string[];
  /** True when this person is one of the commitment's helpers. */
  readonly joined?: boolean;
  /** The part each helper said they will carry, by helper peer id. */
  readonly helperParts?: Readonly<Record<string, string>>;
  /**
   * On a card a step carries in to read: what the newest earlier vote gave it, once that vote is
   * open. Absent while the running step votes itself, so old dots never stand beside new ones.
   */
  readonly earlierVote?: EarlierVote;
  /**
   * On a proposal put to consent: what earlier steps of the round hung on it, oldest first, an
   * answer after what it answers. Reactions open when their step ends, so this is where they
   * are read before anyone consents, and where a second pass finds the questions of the first.
   */
  readonly heard?: readonly {
    readonly noteId: string;
    /** What it is, in the structure's words: "Reaction", "Clarifying question"; "Answer" for a reply. */
    readonly label: string;
    readonly ownerName: string;
    readonly text: string;
    /** True for an answer to the entry it follows. */
    readonly reply?: true;
  }[];
  /**
   * A proposal card's open not yet and object reasons at its current version, once the consent
   * ballot is open (never while the running step holds it), by name.
   */
  readonly consentReasons?: readonly {
    readonly name: string;
    readonly option: 'not-yet' | 'object';
    readonly reason: string;
  }[];
}

/** A dot count on one entry in a voting step; `forNote` names one card of a notes target. */
export interface DotCount {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
  readonly dots: number;
  /** What those dots are worth at the artifact's `step` (dots × step, ADR 0035 §12). */
  readonly points: number;
  /** Who placed the dots (each voter once, in the order they first voted): a claim's names. */
  readonly voters: readonly string[];
}

/** A timer button the step allows (the structure's own policy, enforced by the engine). */
export interface TimerPolicyView {
  readonly pausable: boolean;
  readonly extendable: boolean;
  readonly skippable: boolean;
}

/** One node of a cohort span, as the view lists it (counts only, never content). */
export interface CohortNodeView {
  readonly id: string;
  readonly stepId: string;
  readonly stepTitle: string;
  /** Display names of the node's members. */
  readonly members: readonly string[];
  readonly state: 'waiting' | 'open' | 'closed';
  /** How many members have contributed a live value in this node's step. */
  readonly contributed: number;
  /** How many members have marked themself done with the node's gate. */
  readonly done: number;
}

/** The cohort span as one viewer sees it: their node, what they wait for, every node. */
export interface CohortView {
  readonly myNode: string | null;
  /** Names of people in my next node's other, not-yet-closed inputs (empty unless waiting). */
  readonly waitingFor: readonly string[];
  readonly nodes: readonly CohortNodeView[];
}

/** The current async step's gate, as the view shows it (ADR 0036). */
export interface GateView {
  readonly open: boolean;
  readonly closedReason: GateCloseReason | null;
  /** The deadline on the host clock; clients convert it with the host offset like timers. */
  readonly deadlineAt: number | null;
  readonly remainingMs: number | null;
  readonly quorum: { readonly needed: number; readonly have: number } | null;
  readonly done: { readonly count: number; readonly total: number; readonly mine: boolean };
  readonly whenAllDone: boolean;
  readonly hand: boolean;
  readonly silence: 'abstain' | 'not-yet';
  /** Display names of members who wrote nothing when the gate closed with `abstain`. */
  readonly abstained: readonly string[];
}

/** One card of the summary screen: a structure output and its lines in plain words. */
export interface SummaryArtifactView {
  readonly label: string;
  readonly ownerName: string;
  readonly items: readonly string[];
  /**
   * What the card says beside its own words, each under its name: why, who follows it up, when it
   * comes back, what was raised before it was agreed, and the words of cards folded into it.
   */
  readonly details?: readonly SummaryDetailView[];
  /** The card's author (peer id); absent for a group- or room-owned card. */
  readonly owner?: string;
  /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
  readonly source?: CardSource;
  /** The ink the author chose for the card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  /** The note card's identity, when this summary card is a note card (or a card-based vote). */
  readonly noteId?: string;
  /** The noteId of the summary card this one stacks under; absent on a root. */
  readonly replyTo?: string;
  /** A short meta line (e.g. "4 dots", "Agreed"); absent when the item line carries it. */
  readonly badge?: string;
  /** True for what the structure set out to make: shown whole and first, never cut. */
  readonly headline?: true;
  /** True for the viewer's own unshared cards: shown to them, marked "Only you see this". */
  readonly onlyYou?: boolean;
}

/** One named fact on a summary card ("Why", "Also written by Bo"), and what it says. */
export interface SummaryDetailView {
  readonly label: string;
  readonly text: string;
  /** Another author's words folded into the card: much the same again, so a screen may close them. */
  readonly folded?: true;
}

/** The summary screen between two structures. */
export interface SummaryView {
  readonly title: string;
  readonly prompt: string;
  /** The structure that just finished, by id and title. */
  readonly structureId: string;
  readonly structureTitle: string;
  readonly last: boolean;
  /** The structure the summary leads into, which a facilitator may still change; null when last. */
  readonly next: { readonly structureId: string; readonly title: string } | null;
  /** Why the summary's Next is blocked (an open agenda expansion), when it is. */
  readonly nextBlocked?: string;
  /** On the closing screen: what this session decided, whichever structure decided it. */
  readonly decided?: readonly SummaryArtifactView[];
  /**
   * The structure's curated harvest outputs, named for the screen, in plain words: its result
   * first, then what was counted or agreed (strongest first), then the rest. One card per note.
   */
  readonly artifacts: readonly SummaryArtifactView[];
  /**
   * The raw personal notes behind those outputs, when the structure has any. The screen keeps
   * them behind a disclosure; when there is no curated output, they are promoted into
   * `artifacts` so a structure that only wrote notes never reads "nothing was written down".
   */
  readonly notes: readonly SummaryArtifactView[];
  /** True when anyone in the room wrote something in this structure, even if this viewer sees none. */
  readonly roomHasItems: boolean;
}

/** One person's count in a derived role's tally. */
export interface SelectionEntryView {
  readonly peer: string;
  readonly name: string;
  readonly count: number;
  readonly selfNominee: boolean;
}

/** A derived role's published rule, tally, tie handling and holder (`roles.pick: 'derived'`). */
export interface SelectionView {
  readonly artifact: string;
  readonly column: string;
  readonly fallback?: { readonly artifact: string; readonly column: string };
  /** The published rule, in one sentence. */
  readonly rule: string;
  readonly counts: readonly SelectionEntryView[];
  readonly tied: readonly string[];
  readonly holder: string | null;
  readonly holderName: string | null;
  readonly method: DerivationMethod;
  readonly lot?: { readonly candidates: readonly string[]; readonly index: number };
}

/** One open process change as the room sees it (ADR 0054). */
export interface ProcessChangeView {
  readonly id: string;
  readonly kind: ProcessChangeKind;
  readonly by: string;
  readonly byName: string;
  readonly agent: boolean;
  readonly label: string;
  readonly cost: string;
  readonly text?: string;
  readonly minutes?: number;
  /** Removal kinds (ADR 0065): the member concerned, repair account, review and response. */
  readonly member?: string;
  readonly memberName?: string;
  readonly repair?: RemovalRepair;
  readonly review?: string;
  /** `rebind-seat` (ADR 0069 §4): the member's new group key (did:key). */
  readonly key?: string;
  readonly response?: { readonly text: string; readonly at: number };
  readonly hearingEndsAt?: number;
  /** Set while every eligible human has agreed but the person has not been heard yet. */
  readonly waitingForHearing?: { readonly name: string; readonly until: number };
  /** True for the person concerned on an open removal change with a hearing. */
  readonly canRespond?: boolean;
  /** Why the room's agreement could not apply yet; the change stays open. */
  readonly blockedReason?: string;
  readonly status: 'open';
  /** `return-note`: the withheld card the room is asked to return (ADR 0064 §1). */
  readonly noteId?: string;
  /** Recorded answers so far, by option, as names (no hidden ballots). */
  readonly answers: {
    readonly agree: readonly string[];
    readonly notYet: readonly string[];
    readonly objects: readonly string[];
    readonly noAnswer: readonly string[];
  };
  readonly tally: {
    readonly eligible: number;
    readonly agree: number;
    readonly notYet: number;
    readonly objects: number;
    readonly noAnswer: number;
  };
  readonly mine: ProcessChangeOption | null;
  readonly canAnswer: boolean;
  readonly canWithdraw: boolean;
}

/** The session frame step (ADR 0058), as the room sees it. */
export interface FrameView {
  readonly status: 'open' | 'agreed';
  readonly version: number;
  readonly tempo: 'sync' | 'async';
  readonly decisionRule: 'each-eligible-human';
  /** The clause this frame proposes to include, if any. */
  readonly lazyConsent: { readonly text: string; readonly scope?: string } | null;
  /** A rule a decision or ledger brought from an earlier run: shown as an offer, not active. */
  readonly offer: { readonly text: string; readonly by?: string } | null;
  /** The viewer's own answer, or null. */
  readonly mine: FrameOption | null;
  readonly canAnswer: boolean;
  /** Answers so far by option, as names (never hidden ballots). */
  readonly answers: {
    readonly agree: readonly string[];
    readonly notYet: readonly string[];
    readonly objects: readonly string[];
    readonly noAnswer: readonly string[];
  };
  readonly tally: {
    readonly eligible: number;
    readonly agree: number;
    readonly notYet: number;
    readonly objects: number;
    readonly noAnswer: number;
  };
  /** The previous run's agreed frame on a cadence run, for the diff. */
  readonly previous: {
    readonly string: LsStringPlan;
    readonly lazyConsent: { readonly text: string; readonly scope?: string } | null;
  } | null;
  /** True when nothing differs from the previous run's frame ("Same as last time"). */
  readonly sameAsLastTime: boolean;
  readonly agreedBy: readonly string[];
  /** The charter fields in force when the frame opens (ADR 0071 §2). */
  readonly charter: readonly ActiveCharterField[];
  /** The charter adopted at agreement, or empty while the frame is open (ADR 0071 §2). */
  readonly adoptedCharter: readonly ActiveCharterField[];
  /**
   * Each roster member's last activity in an assembly (ADR 0073 §5): the time of their last
   * command, never content; null before any. Watchers are listed apart.
   */
  readonly members: readonly {
    readonly peer: string;
    readonly name: string;
    readonly agent: boolean;
    readonly watcher: boolean;
    readonly lastActiveAt: number | null;
  }[];
}

/** What the page binds to. */
export interface FlowView {
  /** True once the state host has started the structure. */
  readonly started: boolean;
  /** The room's current knock-only link epoch (ADR 0070); rotates retire `#n=` links. */
  readonly knockEpoch: number;
  /** The room kind fixed at creation (ADR 0073 §1): `'agents'` for an agent assembly, else null. */
  readonly assembly: 'agents' | null;
  /** True once the whole string is over (the closing summary is up). */
  readonly stopped: boolean;
  /**
   * The resolved LS string the session runs: its entries, structures, step plans and
   * facilitator notes. Every peer already holds the plan; the view exposes it so a screen can
   * render the run sheet, step pictograms and facilitator guidance from the view alone.
   */
  readonly stringPlan: LsStringPlan;
  /** The current run of the string, 1-based (ADR 0048). */
  readonly run: number;
  /** The string's cadence and current run status, or null when the string has no cadence. */
  readonly cadence: CadenceStatus | null;
  /** The current step's declared speaking round, shown pre-armed; null when none (ADR 0052). */
  readonly speakingOrder: StepSpeakingOrderView | null;
  /** The active speaking-order round, or null when none runs (ADR 0052). */
  readonly turn: TurnView | null;
  /** The current step's published consent loop bound and which pass this is (ADR 0049). */
  readonly consentLoop?: { readonly max: number; readonly passes: number };
  readonly stepId: string;
  readonly stepTitle: string;
  /**
   * The invitation framing this structure use: the entry's invitation, else the string's
   * invitation, else the structure's own. Shown as the headline on the step.
   */
  readonly question: string;
  /** The step's own how-to prompt (its `assemblyPrompt` in an agent assembly, when it has one). */
  readonly prompt: string;
  /**
   * The string entry's per-use note for the facilitator (`StringStep.prompt`), beside the
   * structure on every step of that entry. Never shown as a step's participant prompt: one
   * note cannot be the ask of every step.
   */
  readonly entryPrompt?: string;
  readonly stepIndex: number;
  readonly stepCount: number;
  /** Which visit this is, from the second on: a loop brought the room back to this step. */
  readonly revisit?: number;
  /** The structure running, and its place in the string. */
  readonly structureId: string;
  readonly structureTitle: string;
  readonly structureIndex: number;
  readonly structureCount: number;
  /** The round of the step (1-based) and how many the step runs. */
  readonly round: number;
  readonly rounds: number;
  /** Widening steps the running structure has skipped so far (so far in this structure). */
  readonly skippedSteps: readonly SkippedStepView[];
  /** Widening steps the next advance would skip: the facilitator is told before it happens. */
  readonly nextSkips: readonly SkippedStepView[];
  /**
   * The step an advance reaches by going past one with nothing left to settle; absent while the
   * running step still collects the answers that decide it, so it never hints at a sealed one.
   */
  readonly nextDetour?: string;
  /**
   * The earlier step the next advance returns to under the step's rework rule (a red or amber
   * answer on its survey); absent when the advance goes forward or, on the last step, finishes.
   */
  readonly nextLoop?: { readonly stepId: string; readonly title: string };
  /** Why the next advance must wait (a stations step with nobody to seat); absent when it may go. */
  readonly nextHold?: string;
  /**
   * Why the next advance is worth a confirm (missing setup: a chosen client, a facilitator card,
   * a complete statement); absent when everything the step needs is ready. Never refuses.
   */
  readonly nextWarning?: string;
  /**
   * How the running step groups people (`pairs`, `fold`, `all`, …), as declared: a surface
   * reads it instead of guessing from group sizes (a fold step joins the people who faced).
   */
  readonly groupingKind?: string;
  readonly roster: readonly RosterView[];
  /** The room's host (the person the room belongs to), by peer id: names are in the roster. */
  readonly roomHost: string;
  /** The acting host standing in while the room host is away (ADR 0033), or null. */
  readonly acting: string | null;
  readonly groups: readonly GroupView[];
  readonly myGroup: GroupView | null;
  /** My part in the running step when it declares `roles`: client, consultant or waiting. */
  readonly role?: StepRole | undefined;
  /** The peer id of my group's client this step, when the step declares `roles`. */
  readonly clientOf?: string | undefined;
  /** The spotlights chosen so far in this structure run, one per round (`roles.pick: 'chosen'`). */
  readonly spotlights: readonly SpotlightView[];
  /** The step's role holders by peer id (rotate clients, chosen client, seated people, derived holder). */
  readonly roleHolders: readonly string[];
  /** A derived role's rule, tally and holder (`roles.pick: 'derived'`, ADR 0050). */
  readonly selection?: SelectionView;
  readonly myNotes: string;
  /**
   * Every note card this person wrote in the running structure, across all its steps, in the
   * order they were written — the board that follows them (catalog §2.2). A card appears once,
   * at its newest copy, so an edit in a later rung does not duplicate it. Visibility-filtered
   * like the harvest: a held card stays its author's until the release.
   */
  readonly myNotesBoard: readonly NoteCardView[];
  /** The running structure's steps, in order: surfaces name rungs without a library. */
  readonly structureSteps: readonly {
    readonly id: string;
    readonly title: string;
    /** Set on a step that only runs when a later one asks for it (`reworkLoop.back`). */
    readonly onRequest?: true;
    /** The template zone this step's new cards land in (`template-board` with an active zone). */
    readonly activeZone?: string;
    /** The rating artifacts this step declares (25/10 Crowdsourcing): a facilitator releases them. */
    readonly rated?: readonly string[];
  }[];
  readonly harvest: readonly HarvestEntry[];
  /** What the current step collects, as this person sees it. */
  readonly artifacts: readonly ArtifactView[];
  /** Signs of escalation in the running step, as counts with no names (ADR 0064 §3). */
  readonly heat: HeatOf;
  /** Dot counts for a `votes` artifact of this step. */
  readonly dots: readonly DotCount[];
  /**
   * One-tap answers (ADR 0056): the current step instance's prompt card (`step`) and every board
   * card answered so far (`note:<id>`; these follow the card across steps and into the
   * summary). Counts per answer and the viewer's own answer, never who gave which. Empty when
   * none.
   */
  readonly promptAnswers: readonly {
    readonly target: string;
    readonly counts: Readonly<Record<PromptAnswer, number>>;
    /** Assembly watchers' advisory counts (ADR 0073 §3); absent otherwise. */
    readonly watcherCounts?: Readonly<Record<PromptAnswer, number>>;
    readonly mine: PromptAnswer | null;
  }[];
  /** The dots this person has cast in the running step, as (target owner, artifact, card). */
  readonly myDots: readonly {
    readonly forOwner: string;
    readonly forId: string;
    readonly forNote?: string;
    /** What this dot is worth at the votes artifact's `step`. */
    readonly points: number;
  }[];
  /** Visible card placements of the current step's `placement` artifacts (ADR 0035 §2). */
  readonly placements: readonly PlacementView[];
  /** Visible card tallies of the current step's `choice` artifacts (ADR 0035 §7, §12). */
  readonly choices: readonly ChoiceView[];
  /** Visible grids of the current step's `grid` artifacts (ADR 0043). */
  readonly grids: readonly GridView[];
  /** Score and survey artifacts of the current step, with aggregate spreads (ADR 0042). */
  readonly scores: readonly ScoreView[];
  /** Held ballots of the current step, with cast counts only (ADR 0035 §3). */
  readonly sealed: readonly SealedView[];
  /**
   * On a second reading of an assembled statement, the slots a rework changed and what each said
   * before (empty when it changed none). Absent on a first reading and in every other step.
   */
  readonly statementChanges?: readonly StatementChange[];
  /**
   * Given to a watcher of an agent assembly while each agent writes alone: how many have written,
   * never what. The cards open to the watcher when a later step shares them (ADR 0073 §3).
   */
  readonly writingAlone?: { readonly written: number; readonly of: number };
  /** Per-slot dot and point tallies for per-slot votes (ADR 0035 §8). */
  readonly slotTallies: readonly SlotTally[];
  /** The string's side boards and their live notes, visible to everyone (ADR 0035 §5). */
  readonly boards: readonly BoardView[];
  /** Kept entries whose review date has come, as the host last surfaced (ADR 0051). */
  readonly dueForReview: readonly DueReviewView[];
  /** Open commitments carried in from a ledger (ADR 0046), read-only until marked. */
  readonly openCommitments: readonly OpenCommitmentView[];
  /**
   * On the step that records decisions: how many this round recorded, and the ones whose
   * follow-up is blank or `none yet` (ADR 0079). Absent when somebody follows up each of them.
   */
  readonly openFollowUps?: {
    readonly decisions: number;
    readonly open: readonly {
      readonly noteId: string;
      /** The proposal card it was recorded from. */
      readonly proposal: string;
      /** The board its entry is on, where `setBoardFollowUp` takes it on. */
      readonly boardId?: string;
    }[];
  };
  /** The open-seat circle of the current step, when it declares `roles.pick: 'open'`. */
  readonly openSeats?: OpenSeatsView;
  /**
   * 25/10 Crowdsourcing. The card the routing hands me this round (never one I wrote), and the
   * score I gave it; `routing` names the round and how many rating rounds the structure runs.
   */
  readonly myCard?: {
    readonly noteId: string;
    readonly text: string;
    /** The card's source as stored (ADR 0074 §1). */
    readonly source?: CardSource;
  } | null;
  readonly myScore?: number | null;
  readonly routing?: {
    readonly round: number;
    readonly rounds: number;
    /** The artifact whose cards are routed (the step's `routing.of`). */
    readonly of: string;
    /** Whether routed cards are scored or built on (ADR 0035 §9). */
    readonly action: 'rate' | 'build';
    readonly deal: 'rotate' | 'shuffle';
  } | null;
  /** The cards with released scores, ranked: totals, counts and ties (the countdown). */
  readonly ratings?: readonly RatingView[];
  /** The current step is the countdown: a routing-free step that follows a rated step. */
  readonly countdown?: boolean;
  /** Held rating artifacts of earlier steps, which the countdown releases (facilitator only). */
  readonly releasable?: readonly { readonly stepId: string; readonly artifactId: string }[];
  /** Timer actions the current step allows. */
  readonly timerPolicy: TimerPolicyView;
  /** The running entry's time box, when the entry carries one (ADR 0053); null otherwise. */
  readonly timeBox: {
    readonly minutes: number;
    /** Milliseconds left when this view was built; the page subtracts local elapsed time. */
    readonly remainingMs: number;
    /** True once the entry time box has run out; the room is offered a choice, never forced on. */
    readonly overrun: boolean;
  } | null;
  /** Defaults an untagged topic card takes from the running agenda (ADR 0053), or null. */
  readonly topicDefaults: {
    readonly defaultOutcome: 'report' | 'explore' | 'decide';
    readonly defaultMinutes: number;
    readonly minMinutes?: Readonly<Partial<Record<'report' | 'explore' | 'decide', number>>>;
  } | null;
  /**
   * The current step's tempo: `async` runs a gate instead of the step timer. A cohort span
   * reports `async` too (its gate is the viewer's node gate; the span is in `cohort`).
   */
  readonly tempo: 'sync' | 'async';
  /** The current async step's gate (a cohort node's gate inside a span), or null. */
  readonly gate: GateView | null;
  /** The cohort span around this viewer, or null outside one. */
  readonly cohort: CohortView | null;
  /** A personal timebox the step suggests (ms), or null; no engine state, per person. */
  readonly personalTimerMs: number | null;
  /** The summary screen, when one is showing. */
  readonly summary: SummaryView | null;
  readonly timeLeft: string;
  readonly remainingMs: number;
  readonly timerRunning: boolean;
  readonly timerPaused: boolean;
  readonly canFacilitate: boolean;
  readonly canHost: boolean;
  /** True when the host asked everyone not to keep a local copy of this session. */
  readonly localSavingDisabled: boolean;
  readonly refusal: string;
  /** The engine's sentence for the latest refusal (what was wrong), or an empty string. */
  readonly refusalDetail: string;
  /** Moves on with every refusal that arrives, so a page can tell a new refusal from the last. */
  readonly refusalId: number;
  /** The command the latest refusal answered (paired with `refusalId`), with the card it named. */
  readonly refusedCommand: RefusedCommand | null;
  /** True when this peer is an agent. */
  readonly agent: boolean;
  /** This peer's own scopes (empty before admission). */
  readonly capabilities: readonly string[];
  /** Who may see what the current step writes (`group` when no step runs). */
  readonly visibility: 'all' | 'group' | 'agents-excluded';
  /** Strings proposed for this room, waiting for a human's decision. */
  readonly proposals: readonly {
    readonly id: string;
    readonly by: string;
    readonly byName: string;
    readonly title: string;
    /** True when the proposer is an agent (the panel badges it). */
    readonly agent: boolean;
    /** The plan itself, for the diff against the room's current draft. */
    readonly string: LsStringPlan;
    /** `agenda-expansion` proposals are derived mid-session from a consented agenda (ADR 0053). */
    readonly kind?: 'string' | 'agenda-expansion';
    /** The string before an expansion, for the diff. */
    readonly base?: LsStringPlan;
    /** The one-line explanation of what the expansion includes and leaves out. */
    readonly detail?: string;
    /** The agenda entry an expansion follows (its index in the string). */
    readonly entryIndex?: number;
    /** The room's consent to an expansion's order and timing (ADR 0053). */
    readonly consent?: {
      readonly status:
        'agreed' | 'objected' | 'clarify' | 'awaiting' | 'deferred' | 'waiting' | 'unanswered';
      readonly eligible: number;
      readonly agree: number;
      readonly notYet: number;
      readonly objects: number;
      readonly noAnswer: number;
      readonly mine: 'agree' | 'not-yet' | 'object' | null;
    };
  }[];
  /** Open process changes for the running step or summary, newest first (ADR 0054). */
  readonly processChanges: readonly ProcessChangeView[];
  /** The session frame step (ADR 0058), or null before the session starts. */
  readonly frame: FrameView | null;
  /** The room rules in force (ADR 0063), strictest per kind, with who agreed and when to review. */
  readonly roomRules: readonly ActiveRoomRule[];
  /** The active value of each charter field, or null when the room has no charter (ADR 0071). */
  readonly charter: CharterValues | null;
  /** The charter fields in force, with who agreed each and its review date (ADR 0071). */
  readonly charterFields: readonly ActiveCharterField[];
  /** The active replies rule's mode (ADR 0063), absent when no replies rule is in force. */
  readonly replyMode?: 'on' | 'reflect' | 'off';
  /** The current step's clusters, with member values resolved for display. */
  readonly clusters: readonly {
    readonly artifactId: string;
    readonly clusters: readonly {
      readonly label: string;
      readonly members: readonly {
        readonly ownerName: string;
        readonly text: string;
        /** The card's source as stored (ADR 0074 §1). */
        readonly source?: CardSource;
      }[];
    }[];
  }[];
  /** The current step's tags, with owner names. */
  readonly tags: readonly {
    readonly artifactId: string;
    readonly owner: string;
    readonly ownerName: string;
    readonly tags: readonly string[];
  }[];
  /**
   * The purpose-built surface the current step declares (Phase 7). Absent means the step has
   * none: the page draws its generic panels. The component name is data — the page maps it.
   */
  readonly surface?: {
    readonly component: string;
    readonly artifacts?: readonly string[];
    /** The SVG board the step draws, resolved from the structure's `boards` (ADR 0040 §4). */
    readonly board?: SvgBoardPlan;
    /** `template-board`: one journal page per zone rather than a board people fill. */
    readonly pages?: true;
    /** `chain-ladder`: the direction its chain grows (ADR 0040 §8); absent means down. */
    readonly direction?: 'down' | 'up' | 'left';
    /** The board's zone ids to light for this step (e.g. the trap zones). */
    readonly highlight?: readonly string[];
    /** The earlier drawing artifacts a drawing board shows, by id. */
    readonly drawingsFrom?: readonly string[];
    /** The step ids whose drawings this step weaves together (`drawing-board` only). */
    readonly weaveFrom?: string;
    /** The zone new cards of this step land in (`template-board` only). */
    readonly activeZone?: string;
    /** Client-only: draw the surface read-only (a chain's share step). */
    readonly readOnly?: boolean;
  };
  /**
   * The current step's artifacts whose values wait for a facilitator's release (Phase 7), by
   * id. Declaration data, not state: every peer holds the plan, so a facilitator can offer the
   * release before anybody has written — and without learning who has. Author-only artifacts
   * (`reveal: 'never'`), ballots that open at step end (`reveal: 'step-end'`) and gate artifacts
   * (`reveal: 'gate'`) are left out: none is the facilitator's to release by hand.
   */
  readonly heldArtifacts: readonly string[];
  /**
   * Content-free held counts of the current step's held artifacts, by artifact id: how many
   * live held values wait for a release, never who wrote them or what they say. Zero-count
   * artifacts are present so the console can say "No ideas held yet".
   */
  readonly heldCounts: Readonly<Record<string, number>>;
  /** The partners this person has already met in a rotating step, oldest first. */
  readonly trail: readonly {
    readonly partner: string;
    readonly partnerName: string;
  }[];
  /**
   * Earlier steps of this structure, oldest first, as a ladder reads them: what the room has
   * already written there. Visibility-filtered like the harvest, so a held value stays its
   * author's and an agent sees only what it may read.
   */
  readonly priorRungs: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly label: string;
    readonly entries: readonly {
      readonly owner: string;
      readonly ownerName: string;
      readonly text: string;
      /** The note's identity when the rung was a notes board, so a card keeps it on the ladder. */
      readonly noteId?: string;
      /** The dots the rung's own step put on this card, when that step voted (absent: none). */
      readonly dots?: number;
      /** The card's status as of the rung (circled, shared), when it carries one. */
      readonly status?: string;
      /** The card's source as stored (ADR 0074 §1); never fetched, only linked. */
      readonly source?: CardSource;
      /** The zone the card sat in as of the rung (ADR 0040 §7), when it carries one. */
      readonly zone?: string;
      /** The ink the author chose for the card (0–5); absent means their own roster ink. */
      readonly ink?: number;
      /** The card (noteId) this card answers on the same notes artifact; absent on a root. */
      readonly replyTo?: string;
      /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
      readonly outcome?: 'report' | 'explore' | 'decide';
      /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
      readonly timeBoxMinutes?: number;
      /** Where the card was brought up from, when a person copied it up a rung. */
      readonly broughtFrom?: {
        /** The author's display name on the card it was copied from. */
        readonly ownerName: string;
        /** The rung the original card sat on, and the artifact it sat in. */
        readonly stepId: string;
        readonly artifactId: string;
      };
    }[];
  }[];
  /**
   * Flags authors put on their own list entries ("control", "share"). Every entry point of
   * the current *structure*, not only of the current step: the 15% surface reads the flags a
   * person set alone, in the step where the room shares what they committed to.
   */
  readonly entryTags: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly owner: string;
    readonly ownerName: string;
    readonly entry: string;
    readonly tags: readonly string[];
  }[];
  /** The room's decisions, newest first (admissions, grants, proposals, step moves). */
  readonly activity: readonly ActivityEntry[];
}

/** One command a host refused, with the card ids it named (for a surface's rollback). */
export interface RefusedCommand {
  readonly type: string;
  readonly artifactId?: string;
  readonly noteId?: string;
}

/** A refusal as the session holds it; the projection only reads it. */
export interface ViewRefusal {
  readonly reason: string;
  /** The engine's sentence saying what was wrong, when it gave one. */
  readonly detail?: string;
  /** Counts refusals as they arrive; the view's `refusalId` tells a new refusal from an old one. */
  readonly id: number;
  /** The command the latest refusal answered, kept with `id` for surfaces to match. */
  readonly command: RefusedCommand | null;
}

/** Everything `projectView` reads besides the session state. */
export interface ViewInput {
  readonly peer: string;
  /** This browser's clock (read once, at projection time). */
  readonly now: number;
  /** This browser's estimate of (host clock − my clock). */
  readonly hostOffset: number;
  readonly refusal?: ViewRefusal;
  /** The sequenced events behind the activity view. */
  readonly log: readonly SequencedEvent[];
}
