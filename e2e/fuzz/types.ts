import type { BrowserContext, Page } from '@playwright/test';

import type { StructureExample } from '../../packages/examples/src/types.js';
import type { IssueRect, VisualCheck } from './probes/types';

// --- The case file -------------------------------------------------------------------------

export type DeviceName = 'desktop' | 'laptop' | 'tablet' | 'phone';

/** One person in the room. Persona 0 is the facilitator who builds the string and hosts. */
export interface Persona {
  readonly name: string;
  readonly device: DeviceName;
  readonly colorScheme: 'light' | 'dark';
  /** Knocks after the session has started (a `join` action says when). */
  readonly late: boolean;
}

/**
 * Where a gesture lands: the `nth` match of `selector` inside one region of the room (the
 * board, or the composer docked under it). The selector is the element's test id when it has
 * one, its tag otherwise, so a replay finds the same element on the same board.
 */
export interface Target {
  readonly root: 'board' | 'composer';
  readonly selector: string;
  readonly nth: number;
  /** What a person would call it: the test id, the accessible label or the visible text. */
  readonly label: string;
}

/**
 * The console's Start, or a button of the timer popover by test id (`pause-timer`,
 * `extend-timer`, `set-time`, `end-timer`, …): whichever the popover offered at the time.
 */
export type TimerControl = string;

export type AdvanceVia = 'next' | 'finish' | 'end-structure' | 'next-structure';

/** One thing somebody did, at the state `at` (`structure.step.round`, or `structure.summary`). */
export type Action = {
  readonly at: string;
  /** Index into the case's personas; 0 is the facilitator. */
  readonly who: number;
  /** Why a random gesture did not land (it is not a failure: the board may have moved on). */
  outcome?: string;
} & (
  | {
      readonly kind: 'fill';
      readonly target: Target;
      readonly text: string;
      readonly commit: 'enter' | 'none' | Target;
    }
  | { readonly kind: 'click'; readonly target: Target }
  | { readonly kind: 'set'; readonly target: Target; readonly value: string }
  | { readonly kind: 'select'; readonly target: Target; readonly index: number }
  /** Press on the target and let go at a point of the board, as fractions of its box. */
  | { readonly kind: 'drag'; readonly target: Target; readonly to: readonly [number, number] }
  /** One pointer stroke through points of the target, as fractions of its box. */
  | {
      readonly kind: 'draw';
      readonly target: Target;
      readonly points: readonly (readonly [number, number])[];
    }
  | { readonly kind: 'key'; readonly key: string }
  /** `value` is what `set-time` typed into the time field first. */
  | { readonly kind: 'timer'; readonly control: TimerControl; readonly value?: string }
  | { readonly kind: 'release'; readonly nth: number }
  | { readonly kind: 'reload' }
  | { readonly kind: 'join' }
  | { readonly kind: 'advance'; readonly via: AdvanceVia }
  | { readonly kind: 'change-next'; readonly structureId: string }
  /** A protected marker note, posted by its owner on a participant-scoped notes artifact. */
  | { readonly kind: 'mark'; readonly text: string }
);

/** Everything a run decided: enough to replay it. */
export interface FuzzCase {
  readonly version: 1;
  readonly seed: number;
  /** Why the case is kept (fill this in when pinning a case under `e2e/fuzz/cases/`). */
  readonly note?: string;
  readonly personas: readonly Persona[];
  /** The builder gestures that made the string, for reading; a replay imports `stringFile`. */
  readonly builder: readonly string[];
  /** The string as the builder exported it. */
  readonly stringFile: string;
  readonly actions: readonly Action[];
}

// --- Settings ------------------------------------------------------------------------------

export interface FuzzSettings {
  /** Structures in a random string: 1 to this many. */
  readonly maxStructures: number;
  /** Guests besides the facilitator: 0 to this many. */
  readonly maxGuests: number;
  /** Random gestures per person per state: 0 to this many. */
  readonly maxGestures: number;
  /** Screenshot every page at every state (failures are always captured). */
  readonly shots: boolean;
  /** Where cases, reports and screenshots go. */
  readonly out: string;
  readonly reloadChance: number;
  readonly joinChance: number;
  readonly changeNextChance: number;
}

// --- The string the room runs --------------------------------------------------------------

export interface PlanArtifact {
  readonly id: string;
  readonly kind: string;
  readonly scope: string;
  readonly carry?: string;
  readonly writer?: 'facilitator' | 'role';
  readonly readOnly?: boolean;
}

export interface PlanStep {
  readonly id: string;
  readonly title: string;
  readonly rounds: number;
  readonly grouping: { readonly kind: string };
  readonly roles?: {
    readonly round?: number;
    readonly pick: string;
    readonly seats?: number;
    readonly sameAs?: string;
  };
  readonly skipWhenWhole?: boolean;
  readonly loop?: {
    readonly while: 'consent-unresolved';
    readonly proposals: string;
    readonly questions?: string;
    readonly resolve?: string;
    readonly onlyUnresolved?: boolean;
    readonly max?: number;
  };
  readonly artifacts?: readonly PlanArtifact[];
}

export interface Plan {
  readonly id: string;
  readonly title: string;
  readonly steps: readonly PlanStep[];
}

export interface Entry {
  readonly structureId: string;
  readonly run?: string;
}

export interface StringFileShape {
  readonly string: { readonly title: string; readonly steps: readonly Entry[] };
  readonly structures: readonly Plan[];
}

export interface Seat {
  readonly persona: Persona;
  page?: Page;
  context?: BrowserContext;
  logs: string[];
  /** Log lines already checked for uncaught errors. */
  checked: number;
}

/** One protected note a person posted, with the structure it must persist through. */
export interface Marker {
  readonly text: string;
  /** 1-based position of the structure in the string, as the room shows it. */
  readonly structureIndex: number;
  readonly structureId: string;
  readonly structureTitle: string;
  readonly who: number;
  /** A facilitator framing card (purpose, worst result, statement), not a participant post-it. */
  readonly framing?: boolean;
  /** A note the surface renders as text/chips rather than a card face (network map). */
  readonly loose?: boolean;
}

/**
 * Where a card sits: placed on a diagram, in the column view, under another card in a reply
 * stack (`.note-stack`, indented by design: The Reply Rule), or in an ordinary flow.
 */
export type CardContext = 'placed' | 'column' | 'stacked' | 'flow';

export type NoteCheck =
  'persistence' | 'size-own' | 'size-others' | 'content' | 'card-contract' | 'coverage';

export type FailureCheck = NoteCheck | VisualCheck | 'navigation/other';

export interface StepVisit {
  readonly sx: number;
  readonly title: string;
  readonly participantNotes: boolean;
}

export interface StructureCoverage {
  markersPosted: number;
  readonly markerSteps: string[];
  readonly reached: Map<number, StepVisit>;
  statesObserved: number;
}

/** One collected invariant failure of a structure sweep, as written to sweep/<id>.json. */
export interface SweepFailure {
  readonly at: string;
  readonly check: FailureCheck;
  readonly who: number | null;
  readonly message: string;
  readonly fromSurface: string | null;
  readonly toSurface: string | null;
  readonly fromContext: CardContext | null;
  readonly toContext: CardContext | null;
  readonly dw: number | null;
  readonly dh: number | null;
  /** Which persona/page saw it, as a human label (e.g. "Ada (phone, dark)"). */
  readonly page?: string | null;
  /** The element a visual check pointed at, and the visible text it carried. */
  readonly selector?: string | null;
  readonly text?: string | null;
  /** The element's client rects (and any relevant second rect) at the failure. */
  readonly rects?: readonly IssueRect[] | null;
  /** Repeated sightings of the same distinct visual issue in a sweep. */
  readonly count?: number;
}

/** One measured card, and the conditions under which it may be compared to the next. */
export interface MarkerObservation {
  readonly page: Page;
  readonly load: number;
  readonly structureIndex: number;
  readonly surface: string;
  readonly width: number;
  readonly height: number;
  readonly context: CardContext;
}

/** What one card showed for the "one card, one note" contract. */
export interface CardContract {
  readonly nestedCard: boolean;
  readonly otherMarkers: readonly string[];
}

/** What one page showed for a marker card at one observation. */
export interface CardInfo {
  readonly surface: string;
  readonly width: number;
  readonly height: number;
  readonly context: CardContext;
  readonly ink: string;
  /** A card scored blind is neutral paper until revealed; its ink is not the author's. */
  readonly blind: boolean;
  readonly text: string;
  readonly author: string | null;
}

export interface CardInspection {
  readonly info: CardInfo;
  readonly contract: CardContract;
  readonly image?: Buffer;
}

export interface TimelineEntry extends CardInfo {
  readonly at: string;
  readonly step: string | null;
  readonly round: number | null;
  readonly viewer: string;
  readonly viewerWho: number;
  readonly image: string;
}

export interface MarkerTimeline {
  readonly marker: Marker;
  readonly slug: string;
  readonly entries: TimelineEntry[];
  readonly images: Map<string, Buffer>;
}

export interface ShotRow {
  readonly seq: number;
  readonly at: string;
  readonly caption: string;
  readonly files: { readonly who: number; readonly file: string }[];
}

export type FuzzMode =
  | { readonly kind: 'random'; readonly seed: number }
  | { readonly kind: 'replay'; readonly label: string; readonly fuzzCase: FuzzCase }
  /** One shipped structure, deterministic, no random gestures: the note-persistence sweep. */
  | {
      readonly kind: 'structure';
      readonly structureId: string;
      /** The structure's shipped example; its note text bodies the sweep's markers. */
      readonly example?: StructureExample;
    };
