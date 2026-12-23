/**
 * LS strings as files: the JSON a planner exports from the builder and imports back, and
 * the materialised form the engine runs (Phase 3, "save locally as JSON, import and export").
 *
 * Two documents and what they are for:
 *
 * - {@link toStringFile} / {@link readStringFile}: the **builder file**. It carries the
 *   validated string, a summary of every definition it was written against, and nothing
 *   else that has to match — so a file written today reads back to a deeply equal result,
 *   and a file whose structure has changed under it is caught rather than silently
 *   reinterpreted.
 * - {@link toExpandedString}: the **expanded form** from the Phase 2 spec
 *   (`expanded-string.schema.json`), with definitions inlined. A host runs this without
 *   looking anything up.
 *
 * Everything here is pure; the builder UI and the room both call it.
 */
import {
  MAX_STRING_BOARD_BYTES,
  boardSchema,
  boardsBytes,
  cohortEligibilityIssue,
  expansionSchema,
  gridColumnSchema,
  gridRowsSchema,
  gridScaleSchema,
  gridWriteSchema,
  consentTempoIssue,
  isCustomStructureId,
  isScoreScale,
  resolvedHold,
  resolvedReveal,
  TEAM_CONDITIONS,
  tempoSchema,
} from './schema.js';
import type {
  Board,
  GridColumn,
  GridRows,
  GridScale,
  Expansion,
  GridWrite,
  ScoreScale,
  TeamCondition,
  Tempo,
  Zone,
} from './schema.js';
import {
  deepFreeze,
  expandedLsStringSchema,
  lsStringSchema,
  migrateLegacyTempoOverrides,
} from './string.js';
import type { LsString, StringStep } from './string.js';
import { findStructure } from './library.js';
import { structurePlanSchema } from './plan-schema.js';
import { resolveStructure } from './resolve.js';

/** The `format` written at the top of a string file. */
export const STRING_FILE_FORMAT = 'libcon.ls-string';

/** The version of that file format (breaking changes bump the minor part before 1.0). */
export const STRING_FILE_VERSION = '0.2';

/** The recorded surface of a step (Phase 7; ADR 0040 §4–§6). */
export interface StructureSurfaceSummary {
  readonly component: string;
  readonly artifacts?: readonly string[];
  /** The SVG board this step draws (ADR 0040 §4), by id in the structure's `boards`. */
  readonly board?: string;
  /** Template-board pages: one journal page per zone rather than a board people fill. */
  readonly pages?: true;
  /** `chain-ladder`: the direction its chain grows (ADR 0040 §8); absent means down. */
  readonly direction?: 'down' | 'up' | 'left';
  readonly highlight?: readonly string[];
  readonly drawingsFrom?: readonly string[];
  readonly weaveFrom?: string;
  readonly activeZone?: string;
  /** Client-only: draw the surface read-only (a chain's share step). */
  readonly readOnly?: boolean;
}

/** One step of a structure, as a string file records it. */
export interface StructureStepSummary {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  /** Extra guidance for the facilitator; absent when the definition declares none. */
  readonly facilitatorNote?: string;
  /** Words the facilitator reads aloud for the step; absent when the definition declares none. */
  readonly say?: string;
  /** The grouping rule: its kind and the numbers the engine's algorithm reads. */
  readonly grouping: {
    readonly kind: string;
    readonly min?: number;
    readonly max?: number;
    readonly size?: number;
    readonly count?: number;
    /** A fold grouping's source position artifact and the axis it folds on; a stations grouping's notes artifact. */
    readonly from?: string;
    readonly axis?: string;
    /** A stations grouping's round (1-based). */
    readonly round?: number;
    /** `groupsOf` left out of the groups: the round's spotlight (Wise Crowds). */
    readonly without?: 'spotlight';
  };
  /** Length of one round. */
  readonly durationMs: number;
  /** How many rounds the step runs (a rotation of pairs may run three). */
  readonly rounds: number;
  /** Which timer actions the step allows; absent means every action is allowed. */
  readonly timer?: {
    readonly pausable: boolean;
    readonly extendable: boolean;
    readonly skippable: boolean;
  };
  /** How the step runs; absent means sync. Written only when the definition declares one. */
  readonly tempo?: Tempo;
  /** Who may see what this step writes; written explicitly by the summariser. */
  readonly visibility?: 'all' | 'group' | 'agents-excluded';
  /** The client role this step runs (rotate, chosen spotlight, open seats or derived holder); absent for none. */
  readonly roles?: {
    readonly round: number;
    readonly pick: 'rotate' | 'chosen' | 'open' | 'derived';
    /** `open`: the number of seats in the circle (ADR 0035 §13). */
    readonly seats?: number;
    /** `open`: the earlier open-seat step whose closed holders may sit here (ADR 0055). */
    readonly sameAs?: string;
    /** `derived`: the grid artifact and person column tallied (ADR 0050). */
    readonly from?: {
      readonly artifact: string;
      readonly column: string;
      readonly fallback?: { readonly artifact: string; readonly column: string };
    };
  };
  /** The routing this step runs (25/10 rate, or build; ADR 0035 §9); absent for an ordinary step. */
  readonly routing?: {
    readonly of: string;
    readonly round: number;
    readonly action?: 'rate' | 'build';
    readonly deal?: 'rotate' | 'shuffle';
  };
  /** A widening step the engine skips when the room is too small to split (written when true). */
  readonly skipWhenWhole?: true;
  /** A spoken round the step asks for (ADR 0052); written only when declared. */
  readonly speakingOrder?: {
    readonly noPass?: boolean;
    readonly seconds?: number;
  };
  /** The published re-consent loop rule (ADR 0049); written only when declared. */
  readonly loop?: {
    readonly while: 'consent-unresolved';
    readonly proposals: string;
    readonly questions?: string;
    readonly resolve?: string;
    readonly onlyUnresolved?: boolean;
    readonly max?: number;
  };
  /** Record agreed proposals as decisions when this step starts (ADR 0049). */
  readonly recordDecisions?: string;
  /**
   * The purpose-built visual surface this step renders (Phase 27). Recorded only when the
   * definition declares one, so an older plan and a generic step stay byte-identical.
   */
  readonly surface?: StructureSurfaceSummary;
  /** What the step collects: id, kind, who owns a value, and how it carries. */
  readonly artifacts: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly scope: 'participant' | 'group';
    readonly carry: 'none' | 'own' | 'group';
    /** The definition's own label ("My 15%"), so a client need not render the raw id. */
    readonly label?: string;
    /** Held until released; always written resolved by the summariser (ADR 0035 §3). */
    readonly held?: boolean;
    /** When a held artifact's values open; always written resolved by the summariser. */
    readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
    /** A votes artifact's dot allocation in points (the engine's `jar`). */
    readonly jar?: number;
    /** A votes artifact's points per dot (ADR 0035 §12). */
    readonly step?: number;
    /** A votes artifact's points allowed on one entry (ADR 0035 §12). */
    readonly maxPerEntry?: number;
    /** A votes artifact that applies allocation per slot (ADR 0035 §8). */
    readonly perSlot?: boolean;
    /** A choice, placement or score artifact's notes artifact (ADR 0035 §2, §12; ADR 0042). */
    readonly of?: string;
    /** A score artifact's scale (ADR 0042); absent for other kinds. */
    readonly scale?: ScoreScale;
    /** A score artifact's criteria (ADR 0042); absent for other kinds. */
    readonly criteria?: readonly {
      readonly id: string;
      readonly label: string;
      readonly low?: string;
      readonly high?: string;
    }[];
    /** A survey's fixed questions (ADR 0042); absent for other kinds. */
    readonly questions?: readonly { readonly id: string; readonly label: string }[];
    /** A score artifact's derived sort key (ADR 0042). */
    readonly total?: 'sum' | 'difference';
    /** A survey declaring anonymous aggregate-only reveal (ADR 0042). */
    readonly anonymous?: true;
    /** A choice artifact's options (ADR 0035 §12). */
    readonly options?: readonly { readonly id: string; readonly label: string }[];
    /** A consent choice: the options are agree, not-yet and object (ADR 0035 §7). */
    readonly consent?: true;
    /** Topic cards (ADR 0053): authors may set an outcome and a time box on their cards. */
    readonly topic?: true;
    /** A notes artifact's sentence-composer starter (ADR 0035 §8). */
    readonly prefix?: string;
    /** A notes artifact's sentence slots (ADR 0035 §8). */
    readonly slots?: readonly {
      readonly id: string;
      readonly label: string;
      readonly prefix?: string;
    }[];
    /** A notes artifact's assembled sentence template (ADR 0035 §8). */
    readonly sentence?: string;
    /** A notes artifact whose cards each hang on a card of this artifact (Ecocycle first steps). */
    readonly attachTo?: string;
    /** A self-attaching notes artifact's maximum chain depth, root counting as 1 (ADR 0035 §4). */
    readonly depth?: number;
    /** A commitment that asks for a by-when date (ADR 0035 §11). */
    readonly due?: boolean;
    /** A commitment others may join as helpers (ADR 0035 §11). */
    readonly joinable?: boolean;
    /** Who may write this artifact: only the facilitator, or only the step's role holders. */
    readonly writer?: 'facilitator' | 'role';
    /** Hidden from the step's client or role holder, and refused to them as a write. */
    readonly hiddenFrom?: 'client' | 'role';
    /** True: a frozen record read in this step and written by nobody (ADR 0050). */
    readonly readOnly?: boolean;
    /** A position or placement artifact's axes, in declaration order. */
    readonly axes?: readonly string[];
    /** A links artifact: the notes artifact its cards join, and the relations a link may name. */
    readonly between?: string;
    readonly relations?: readonly string[];
    /** A notes artifact's card statuses, and who may mark them (`author` unless `group`). */
    readonly statuses?: readonly string[];
    readonly marker?: 'author' | 'group';
    /** Proposal versioning: an edit that changes the text creates a new version (ADR 0049). */
    readonly versioned?: boolean;
    /** Notes cards may carry a review date (ADR 0049). */
    readonly review?: boolean;
    /** Notes cards may carry a driver line (ADR 0049). */
    readonly driver?: boolean;
    /** Rule tags a card may carry (`lazy-consent`, ADR 0049). */
    readonly rules?: readonly string[];
    /** Proposal cards may declare earlier entries their decision retires (ADR 0049, ADR 0051). */
    readonly retires?: boolean;
    /** A notes artifact's declared zones (ADR 0040 §6), in declaration order. */
    readonly zones?: readonly Zone[];
    /** Only the cards with one of these statuses carry into the step. */
    readonly carryStatus?: readonly string[];
    /** The cards with one of these statuses do not carry into the step. */
    readonly dropStatus?: readonly string[];
    /** A notes artifact takes many cards per person (`multiple: true`). */
    readonly multiple?: boolean;
    /** A grid artifact's rows, columns, scale and write rule (ADR 0043). */
    readonly grid?: GridPlanSummary;
  }>;
}

/**
 * The definition summary a string file records for every structure it uses: what the engine
 * needs, and enough metadata for a reader to know which structure it was.
 */
export interface StructurePlan {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** One sentence on what the structure makes possible; absent on older plans. */
  readonly promise?: string;
  /** Short tips: traps and variations; absent on older plans. */
  readonly tips?: readonly string[];
  /** Team conditions this structure tends (ADR 0045); absent on older plans. */
  readonly tends?: readonly TeamCondition[];
  readonly invitation: string;
  readonly attribution: {
    readonly authors: string;
    readonly url?: string;
    readonly note?: string;
  };
  /**
   * The screen shown between this structure and the next one (Phase 3). Optional: a structure
   * that declares none gets the engine's own default wording.
   */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  /** Agenda expansion (ADR 0053): the published routing from consented topics to items. */
  readonly expands?: Expansion;
  /** The SVG boards the structure's steps draw (ADR 0040 §4), by id. */
  readonly boards?: readonly Board[];
  readonly steps: ReadonlyArray<StructureStepSummary>;
}

/** What a resolver (the library, or a design-mode draft) hands back for an id. */
export interface ResolvableStructure {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly promise?: string;
  readonly tips?: readonly string[];
  readonly tends?: readonly TeamCondition[];
  readonly invitation: string;
  readonly attribution: {
    readonly authors: string;
    readonly url?: string;
    readonly note?: string;
  };
  /** The screen between this structure and the next, when the definition declares one. */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  /** Agenda expansion (ADR 0053), copied into its plan. */
  readonly expands?: Expansion;
  /** The SVG boards the structure draws (ADR 0040 §4), copied into its plan. */
  readonly boards?: readonly Board[];
  readonly steps: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly prompt: string;
    readonly facilitatorNote?: string;
    readonly say?: string;
    readonly grouping: {
      readonly kind: string;
      readonly min?: number;
      readonly max?: number;
      readonly size?: number;
      readonly count?: number;
      readonly from?: string;
      readonly axis?: string;
      /** `groupsOf` left out of the groups: the round's spotlight (Wise Crowds). */
      readonly without?: 'spotlight';
    };
    readonly durationMs: number;
    readonly rounds: number;
    /** How the step runs; absent means sync. */
    readonly tempo?: Tempo;
    /** Which timer actions the step allows; absent means every action is allowed. */
    readonly timer?: {
      readonly pausable: boolean;
      readonly extendable: boolean;
      readonly skippable: boolean;
    };
    /** Who may see what this step writes; absent means `group`. */
    readonly visibility?: 'all' | 'group' | 'agents-excluded';
    /** The client role this step runs (rotate, chosen spotlight, open seats or derived holder). */
    readonly roles?: {
      readonly round: number;
      readonly pick: 'rotate' | 'chosen' | 'open' | 'derived';
      readonly seats?: number;
      readonly sameAs?: string;
      readonly from?: {
        readonly artifact: string;
        readonly column: string;
        readonly fallback?: { readonly artifact: string; readonly column: string };
      };
    };
    /** The routing this step runs (25/10 rate, or build). */
    readonly routing?: {
      readonly of: string;
      readonly round: number;
      readonly action?: 'rate' | 'build';
      readonly deal?: 'rotate' | 'shuffle';
    };
    /** A widening step, skipped when the room is too small to split. */
    readonly skipWhenWhole?: boolean;
    /** A spoken round the step asks for (ADR 0052). */
    readonly speakingOrder?: {
      readonly noPass?: boolean;
      readonly seconds?: number;
    };
    /** The published re-consent loop rule (ADR 0049). */
    readonly loop?: {
      readonly while: 'consent-unresolved';
      readonly proposals: string;
      readonly questions?: string;
      readonly resolve?: string;
      readonly onlyUnresolved?: boolean;
      readonly max?: number;
    };
    /** Record agreed proposals as decisions when this step starts (ADR 0049). */
    readonly recordDecisions?: string;
    /** The purpose-built surface this step renders; absent means generic panels. */
    readonly surface?: StructureSurfaceSummary;
    readonly artifacts: ReadonlyArray<{
      readonly id: string;
      readonly kind: {
        readonly kind: string;
        readonly allocation?: number;
        readonly step?: number;
        readonly maxPerEntry?: number;
        readonly perSlot?: boolean;
        readonly of?: string;
        readonly options?: readonly { readonly id: string; readonly label: string }[];
        readonly consent?: true;
        readonly topic?: true;
        readonly versioned?: boolean;
        readonly review?: boolean;
        readonly driver?: boolean;
        readonly rules?: readonly string[];
        readonly retires?: boolean;
        readonly prefix?: string;
        readonly slots?: readonly {
          readonly id: string;
          readonly label: string;
          readonly prefix?: string;
        }[];
        readonly zones?: readonly Zone[];
        readonly sentence?: string;
        readonly attachTo?: string;
        readonly depth?: number;
        readonly due?: boolean;
        readonly joinable?: boolean;
        readonly axes?: readonly string[];
        readonly between?: string;
        readonly relations?: readonly string[];
        readonly statuses?: readonly string[];
        readonly marker?: 'author' | 'group';
        readonly rows?: GridRows;
        readonly columns?: readonly GridColumn[];
        /** Grid score scale, score scale words, or a rating's literal 5. */
        readonly scale?: GridScale | ScoreScale | 5;
        readonly write?: GridWrite;
        readonly criteria?: readonly {
          readonly id: string;
          readonly label: string;
          readonly low?: string;
          readonly high?: string;
        }[];
        readonly questions?: readonly { readonly id: string; readonly label: string }[];
        readonly total?: 'sum' | 'difference';
        readonly anonymous?: true;
      };
      readonly scope: 'participant' | 'group';
      readonly carry: 'none' | 'own' | 'group';
      readonly carryStatus?: readonly string[];
      readonly dropStatus?: readonly string[];
      /** A notes artifact takes many cards per person (`multiple: true`). */
      readonly multiple?: boolean;
      readonly writer?: 'facilitator' | 'role';
      /** Hidden from the step's client or role holder, and refused to them as a write. */
      readonly hiddenFrom?: 'client' | 'role';
      /** True: a frozen record read in this step and written by nobody (ADR 0050). */
      readonly readOnly?: boolean;
      /** The label a client shows beside the artifact, e.g. "My 15%". */
      readonly label?: string;
      /** Values stay private to their author until a facilitator releases them. */
      readonly held?: boolean;
      /** When a held artifact's values open (ADR 0035 §3). */
      readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
    }>;
  }>;
}

/** Look a definition up by id. */
export type StructureResolver = (id: string) => ResolvableStructure | undefined;

/** A string file as written to disk (and to the browser's local storage). */
export interface StringFile {
  readonly format: typeof STRING_FILE_FORMAT;
  readonly version: string;
  /** The string itself. */
  readonly string: LsString;
  /** One plan per distinct structure the string uses, in first-use order. */
  readonly structures: readonly StructurePlan[];
}

function stringsOf(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined;
}

/** A surface that still carries a removed layout or older template field. */
export function surfaceUsesLayout(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) return false;
  const record = raw as Record<string, unknown>;
  return 'layout' in record || 'template' in record || 'axesFrom' in record;
}

/** Normalise a recorded surface, dropping any removed layout or template fields. */
function readSurface(raw: unknown): StructureSurfaceSummary | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const component = record['component'];
  if (typeof component !== 'string' || component === '') return undefined;
  const artifacts = stringsOf(record['artifacts']);
  const highlight = stringsOf(record['highlight']);
  const drawingsFrom = stringsOf(record['drawingsFrom']);
  const direction =
    record['direction'] === 'down' || record['direction'] === 'up' || record['direction'] === 'left'
      ? record['direction']
      : undefined;
  return {
    component,
    ...(artifacts !== undefined ? { artifacts } : {}),
    ...(typeof record['board'] === 'string' ? { board: record['board'] } : {}),
    ...(record['pages'] === true ? { pages: true as const } : {}),
    ...(direction !== undefined ? { direction } : {}),
    ...(highlight !== undefined ? { highlight } : {}),
    ...(drawingsFrom !== undefined ? { drawingsFrom } : {}),
    ...(typeof record['weaveFrom'] === 'string' ? { weaveFrom: record['weaveFrom'] } : {}),
    ...(typeof record['activeZone'] === 'string' ? { activeZone: record['activeZone'] } : {}),
    ...(record['readOnly'] === true ? { readOnly: true } : {}),
  };
}

/** A board declaration copied so a plan shares nothing mutable with its definition. */
function copyBoard(board: Board): Board {
  return {
    id: board.id,
    title: board.title,
    svg: board.svg,
    ...(board.axes ? { axes: board.axes.map((axis) => ({ ...axis })) } : {}),
    ...(board.slots
      ? {
          slots: board.slots.map((slot) =>
            'text' in slot ? { ...slot } : { id: slot.id, from: { ...slot.from } },
          ),
        }
      : {}),
  };
}

/** Reduce a full definition to the plan a string file records (drops text a plan never needs). */
export function summarizeStructure(structure: ResolvableStructure): StructurePlan {
  return {
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    ...(structure.promise !== undefined ? { promise: structure.promise } : {}),
    ...(structure.tips !== undefined ? { tips: [...structure.tips] } : {}),
    ...(structure.tends !== undefined ? { tends: [...structure.tends] } : {}),
    invitation: structure.invitation,
    attribution: {
      authors: structure.attribution.authors,
      ...(structure.attribution.url !== undefined ? { url: structure.attribution.url } : {}),
      ...(structure.attribution.note !== undefined ? { note: structure.attribution.note } : {}),
    },
    ...(structure.summaryScreen
      ? {
          summaryScreen: {
            title: structure.summaryScreen.title,
            prompt: structure.summaryScreen.prompt,
          },
        }
      : {}),
    ...(structure.expands
      ? {
          expands: {
            topics: structure.expands.topics,
            consent: structure.expands.consent,
            routes: { ...structure.expands.routes },
            ...(structure.expands.defaultOutcome !== undefined
              ? { defaultOutcome: structure.expands.defaultOutcome }
              : {}),
            ...(structure.expands.defaultMinutes !== undefined
              ? { defaultMinutes: structure.expands.defaultMinutes }
              : {}),
            ...(structure.expands.minMinutes !== undefined
              ? { minMinutes: { ...structure.expands.minMinutes } }
              : {}),
          },
        }
      : {}),
    ...(structure.boards ? { boards: structure.boards.map((board) => copyBoard(board)) } : {}),
    steps: structure.steps.map((step) => ({
      id: step.id,
      title: step.title,
      prompt: step.prompt,
      ...(step.facilitatorNote !== undefined ? { facilitatorNote: step.facilitatorNote } : {}),
      ...(step.say !== undefined ? { say: step.say } : {}),
      grouping: groupingOf(step.grouping),
      durationMs: step.durationMs,
      rounds: step.rounds ?? 1,
      // Written only when declared: a step with no tempo runs sync, as it always has.
      ...(step.tempo !== undefined ? { tempo: copyTempo(step.tempo) } : {}),
      // Written only when declared: the client role a step runs (rotate, chosen, open or derived).
      ...(step.roles
        ? {
            roles: {
              round: step.roles.round,
              pick: step.roles.pick,
              ...(step.roles.seats !== undefined ? { seats: step.roles.seats } : {}),
              ...(step.roles.sameAs !== undefined ? { sameAs: step.roles.sameAs } : {}),
              ...(step.roles.from !== undefined
                ? {
                    from: {
                      artifact: step.roles.from.artifact,
                      column: step.roles.from.column,
                      ...(step.roles.from.fallback !== undefined
                        ? {
                            fallback: {
                              artifact: step.roles.from.fallback.artifact,
                              column: step.roles.from.fallback.column,
                            },
                          }
                        : {}),
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(step.routing
        ? {
            routing: {
              of: step.routing.of,
              round: step.routing.round,
              action: step.routing.action ?? 'rate',
              deal: step.routing.deal ?? 'rotate',
            },
          }
        : {}),
      ...(step.skipWhenWhole === true ? { skipWhenWhole: true as const } : {}),
      ...(step.speakingOrder
        ? {
            speakingOrder: {
              ...(step.speakingOrder.noPass !== undefined
                ? { noPass: step.speakingOrder.noPass }
                : {}),
              ...(step.speakingOrder.seconds !== undefined
                ? { seconds: step.speakingOrder.seconds }
                : {}),
            },
          }
        : {}),
      ...(step.loop
        ? {
            loop: {
              while: 'consent-unresolved' as const,
              proposals: step.loop.proposals,
              ...(step.loop.questions !== undefined ? { questions: step.loop.questions } : {}),
              ...(step.loop.resolve !== undefined ? { resolve: step.loop.resolve } : {}),
              ...(step.loop.onlyUnresolved === true ? { onlyUnresolved: true } : {}),
              ...(step.loop.max !== undefined ? { max: step.loop.max } : {}),
            },
          }
        : {}),
      ...(step.recordDecisions !== undefined ? { recordDecisions: step.recordDecisions } : {}),
      timer: {
        pausable: step.timer?.pausable ?? true,
        extendable: step.timer?.extendable ?? true,
        skippable: step.timer?.skippable ?? true,
      },
      // Always written, so a plan is explicit about what its reader may assume: a step that
      // declares nothing is group-scoped, never "whatever the reader defaults to".
      visibility: step.visibility ?? 'group',
      // Written only when declared: a step with no surface renders the generic panels, and a
      // plan that carries no surface stays identical to one written before Phase 7.
      ...(step.surface
        ? {
            surface: {
              component: step.surface.component,
              ...(step.surface.artifacts ? { artifacts: [...step.surface.artifacts] } : {}),
              ...(step.surface.board ? { board: step.surface.board } : {}),
              ...(step.surface.pages === true ? { pages: true as const } : {}),
              ...(step.surface.direction ? { direction: step.surface.direction } : {}),
              ...(step.surface.highlight ? { highlight: [...step.surface.highlight] } : {}),
              ...(step.surface.drawingsFrom
                ? { drawingsFrom: [...step.surface.drawingsFrom] }
                : {}),
              ...(step.surface.weaveFrom ? { weaveFrom: step.surface.weaveFrom } : {}),
              ...(step.surface.activeZone ? { activeZone: step.surface.activeZone } : {}),
              ...(step.surface.readOnly === true ? { readOnly: true } : {}),
            },
          }
        : {}),
      artifacts: step.artifacts.map((artifact) => ({
        id: artifact.id,
        kind: artifact.kind.kind,
        scope: artifact.scope,
        carry: artifact.carry,
        ...(artifact.label !== undefined ? { label: artifact.label } : {}),
        // Held and reveal are resolved here (ADR 0035 §3), so the engine never applies a
        // default of its own: a ballot is held until the step ends, everything else is not.
        // Written only when they hold, so a plan for an unheld artifact stays as it was.
        ...(resolvedHold(artifact) ? { held: true } : {}),
        // A held artifact writes its reveal when declared or when it is not the plain
        // `release` default, so an explicit `release` ballot keeps its timing in the plan.
        ...(resolvedHold(artifact) &&
        (artifact.reveal !== undefined || resolvedReveal(artifact) !== 'release')
          ? { reveal: resolvedReveal(artifact) }
          : {}),
        ...(artifact.writer !== undefined ? { writer: artifact.writer } : {}),
        ...(artifact.hiddenFrom !== undefined ? { hiddenFrom: artifact.hiddenFrom } : {}),
        ...(artifact.readOnly === true ? { readOnly: true } : {}),
        ...(artifact.multiple === true ? { multiple: true } : {}),
        ...(artifact.carryStatus !== undefined ? { carryStatus: [...artifact.carryStatus] } : {}),
        ...(artifact.dropStatus !== undefined ? { dropStatus: [...artifact.dropStatus] } : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.statuses !== undefined
          ? { statuses: [...artifact.kind.statuses] }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.marker !== undefined
          ? { marker: artifact.kind.marker }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.versioned === true
          ? { versioned: true }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.review === true
          ? { review: true }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.driver === true
          ? { driver: true }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.rules !== undefined
          ? { rules: [...artifact.kind.rules] }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.retires === true
          ? { retires: true }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.zones !== undefined
          ? {
              zones: artifact.kind.zones.map((zone) => ({
                id: zone.id,
                label: zone.label,
                ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
                ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
              })),
            }
          : {}),
        ...(artifact.kind.kind === 'votes'
          ? {
              jar: artifact.kind.allocation,
              ...(artifact.kind.step !== undefined && artifact.kind.step !== 1
                ? { step: artifact.kind.step }
                : {}),
              ...(artifact.kind.maxPerEntry !== undefined
                ? { maxPerEntry: artifact.kind.maxPerEntry }
                : {}),
              ...(artifact.kind.perSlot === true ? { perSlot: true } : {}),
            }
          : {}),
        ...((artifact.kind.kind === 'choice' ||
          artifact.kind.kind === 'placement' ||
          artifact.kind.kind === 'score') &&
        artifact.kind.of !== undefined
          ? { of: artifact.kind.of }
          : {}),
        ...(artifact.kind.kind === 'score'
          ? {
              ...(typeof artifact.kind.scale === 'string' ? { scale: artifact.kind.scale } : {}),
              ...(artifact.kind.criteria !== undefined
                ? {
                    criteria: artifact.kind.criteria.map((criterion) => ({
                      id: criterion.id,
                      label: criterion.label,
                      ...(criterion.low !== undefined ? { low: criterion.low } : {}),
                      ...(criterion.high !== undefined ? { high: criterion.high } : {}),
                    })),
                  }
                : {}),
              ...(artifact.kind.questions !== undefined
                ? {
                    questions: artifact.kind.questions.map((question) => ({
                      id: question.id,
                      label: question.label,
                    })),
                  }
                : {}),
              ...(artifact.kind.total !== undefined ? { total: artifact.kind.total } : {}),
              ...(artifact.kind.anonymous === true ? { anonymous: true as const } : {}),
            }
          : {}),
        ...(artifact.kind.kind === 'choice' && artifact.kind.options !== undefined
          ? {
              options: artifact.kind.options.map((option) => ({
                id: option.id,
                label: option.label,
              })),
              ...(artifact.kind.consent === true ? { consent: true as const } : {}),
            }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.topic === true
          ? { topic: true as const }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.prefix !== undefined
          ? { prefix: artifact.kind.prefix }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.slots !== undefined
          ? {
              slots: artifact.kind.slots.map((slot) => ({
                id: slot.id,
                label: slot.label,
                ...(slot.prefix !== undefined ? { prefix: slot.prefix } : {}),
              })),
            }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.sentence !== undefined
          ? { sentence: artifact.kind.sentence }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.attachTo !== undefined
          ? { attachTo: artifact.kind.attachTo }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.depth !== undefined
          ? { depth: artifact.kind.depth }
          : {}),
        ...(artifact.kind.kind === 'commitment' && artifact.kind.due === true ? { due: true } : {}),
        ...(artifact.kind.kind === 'commitment' && artifact.kind.joinable === true
          ? { joinable: true }
          : {}),
        ...(artifact.kind.axes !== undefined ? { axes: [...artifact.kind.axes] } : {}),
        ...(artifact.kind.between !== undefined ? { between: artifact.kind.between } : {}),
        ...(artifact.kind.relations !== undefined
          ? { relations: [...artifact.kind.relations] }
          : {}),
        ...(artifact.kind.kind === 'grid' &&
        artifact.kind.rows !== undefined &&
        artifact.kind.columns !== undefined &&
        artifact.kind.write !== undefined
          ? {
              grid: copyGrid({
                rows: artifact.kind.rows,
                columns: artifact.kind.columns,
                ...(artifact.kind.scale !== undefined ? { scale: artifact.kind.scale } : {}),
                write: artifact.kind.write,
              }),
            }
          : {}),
      })),
    })),
  };
}

/** The grid plan a string file records (ADR 0043): rows, columns, scale and write rule. */
export interface GridPlanSummary {
  readonly rows: GridRows;
  readonly columns: readonly GridColumn[];
  readonly scale?: GridScale;
  readonly write: GridWrite;
}

/** Copy a grid declaration so the plan shares nothing mutable with the definition. */
function copyGrid(kind: {
  readonly rows: GridRows;
  readonly columns: readonly GridColumn[];
  readonly scale?: GridScale | ScoreScale | 5;
  readonly write: GridWrite;
}): GridPlanSummary {
  const rows: GridRows =
    kind.rows.kind === 'labels'
      ? { kind: 'labels', labels: kind.rows.labels.map((label) => ({ ...label })) }
      : kind.rows.kind === 'notes'
        ? { kind: 'notes', of: kind.rows.of }
        : { kind: 'people' };
  return {
    rows,
    columns: kind.columns.map((column) => ({
      id: column.id,
      label: column.label,
      cell: column.cell,
      ...(column.prompt !== undefined ? { prompt: column.prompt } : {}),
    })),
    ...(typeof kind.scale === 'object' && kind.scale !== null ? { scale: { ...kind.scale } } : {}),
    write: kind.write,
  };
}

/** Read a stored grid plan; undefined when malformed (the plan schema rejects the step). */
function readGrid(raw: unknown): GridPlanSummary | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const rows = gridRowsSchema.safeParse(record['rows']);
  const rawColumns = record['columns'];
  if (!rows.success || !Array.isArray(rawColumns) || rawColumns.length === 0) return undefined;
  const columns = rawColumns.flatMap((entry) => {
    const parsed = gridColumnSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  if (columns.length !== rawColumns.length) return undefined;
  let scale: GridScale | undefined;
  if (record['scale'] !== undefined) {
    const parsed = gridScaleSchema.safeParse(record['scale']);
    if (!parsed.success) return undefined;
    scale = parsed.data;
  }
  const write = gridWriteSchema.safeParse(record['write']);
  if (!write.success) return undefined;
  return {
    rows: rows.data,
    columns,
    ...(scale !== undefined ? { scale } : {}),
    write: write.data,
  };
}

/** A tempo with its own gate and quorum objects, normalized for storage. */
function copyTempo(tempo: Tempo): Tempo {
  if (tempo.kind === 'sync') return { kind: 'sync' };
  const { gate } = tempo;
  const copiedGate = {
    ...(gate.deadline !== undefined ? { deadline: gate.deadline } : {}),
    ...(gate.afterMs !== undefined ? { afterMs: gate.afterMs } : {}),
    ...(gate.quorum !== undefined
      ? { quorum: typeof gate.quorum === 'object' ? { allBut: gate.quorum.allBut } : gate.quorum }
      : {}),
    ...(gate.whenAllDone !== undefined ? { whenAllDone: gate.whenAllDone } : {}),
    ...(gate.hand !== undefined ? { hand: gate.hand } : {}),
    silence: gate.silence ?? 'abstain',
  };
  if (tempo.kind === 'cohort') return { kind: 'cohort', gate: copiedGate };
  return {
    kind: 'async',
    gate: copiedGate,
    ...(tempo.personalTimerMs !== undefined ? { personalTimerMs: tempo.personalTimerMs } : {}),
  };
}

/** Read a stored step tempo; absent or unreadable means sync. */
function readTempo(raw: unknown): Tempo | undefined {
  if (raw === undefined) return undefined;
  const parsed = tempoSchema.safeParse(raw);
  return parsed.success ? copyTempo(parsed.data) : undefined;
}

/** The numbers of a grouping rule, without the rule's own descriptive fields. */
function groupingOf(rule: {
  readonly kind: string;
  readonly min?: number;
  readonly max?: number;
  readonly size?: number;
  readonly count?: number;
  readonly from?: string;
  readonly axis?: string;
  readonly round?: number;
  readonly without?: 'spotlight';
}): StructureStepSummary['grouping'] {
  // Only the numbers the rule kind means; `exact` and `merge` use `size`, `groupsOf` `min`/`max`,
  // `fold` its `from` position artifact, the `axis` it folds on and its `size`, and `stations`
  // its `from` notes artifact and `round`.
  return {
    kind: rule.kind,
    ...(rule.min !== undefined ? { min: rule.min } : {}),
    ...(rule.max !== undefined ? { max: rule.max } : {}),
    ...(rule.size !== undefined ? { size: rule.size } : {}),
    ...(rule.count !== undefined ? { count: rule.count } : {}),
    ...(rule.from !== undefined ? { from: rule.from } : {}),
    ...(rule.axis !== undefined ? { axis: rule.axis } : {}),
    ...(rule.round !== undefined ? { round: rule.round } : {}),
    ...(rule.without !== undefined ? { without: rule.without } : {}),
  };
}

/**
 * Check every entry tempo override against the structure it runs: the step must exist and a
 * cohort override must name a step that may run with cohort tempo.
 */
function tempoOverrideIssues(
  string: LsString,
  plans: readonly StructurePlan[],
): Array<{ readonly index: number; readonly message: string }> {
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  const issues: Array<{ readonly index: number; readonly message: string }> = [];
  for (const [index, entry] of string.steps.entries()) {
    if (entry.tempo === undefined) continue;
    const plan = byId.get(entry.structureId);
    if (plan === undefined) continue;
    for (const [stepId, tempo] of Object.entries(entry.tempo)) {
      const step = plan.steps.find((candidate) => candidate.id === stepId);
      if (step === undefined) {
        issues.push({ index, message: `unknown step ${stepId} in ${entry.structureId}` });
        continue;
      }
      if (tempo.kind === 'cohort') {
        const issue = cohortEligibilityIssue(step);
        if (issue !== undefined) issues.push({ index, message: `${stepId}: ${issue}` });
      }
      const resolvedTempo = tempo;
      const consentIssue = consentTempoIssue({
        artifacts: step.artifacts.map((artifact) => ({
          kind: {
            kind: artifact.kind,
            ...(artifact.kind === 'choice' && artifact.consent === true
              ? { consent: true as const }
              : {}),
          },
        })),
        tempo: resolvedTempo,
      });
      if (consentIssue !== undefined) {
        issues.push({ index, message: `${stepId}: ${consentIssue}` });
      }
    }
  }
  return issues;
}

/** Check string tempo overrides against resolved plans; empty when they all fit. */
export function checkTempoOverrides(
  string: LsString,
  plans: readonly StructurePlan[],
): Array<{ readonly index: number; readonly message: string }> {
  return tempoOverrideIssues(string, plans);
}

/** The whole-string board budget (ADR 0040 §8), or undefined when every string fits. */
function boardBudgetIssue(
  plans: readonly { readonly id: string; readonly boards?: readonly Board[] }[],
): string | undefined {
  const total = plans.reduce((sum, plan) => sum + boardsBytes(plan.boards ?? []), 0);
  return total > MAX_STRING_BOARD_BYTES
    ? `the string's boards total ${total} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`
    : undefined;
}

/** Replace a stored library plan with the current library plan (ADR 0040 §10). */
function currentLibraryPlan(plan: StructurePlan): StructurePlan {
  const structure = findStructure(plan.id);
  return structure === undefined ? plan : summarizeStructure(structure);
}

/** The route structure ids an expansion names, in published order. */
function expansionRouteIds(plan: { readonly expands?: Expansion }): string[] {
  if (plan.expands === undefined) return [];
  return [plan.expands.routes.report, plan.expands.routes.explore, plan.expands.routes.decide];
}

/** The plans an LS string needs, in first-use order; throws with the id when one is missing. */
export function plansFor(
  string: LsString,
  resolve: StructureResolver = (id) => resolveStructure(id, string),
): StructurePlan[] {
  const migrated = migrateLegacyTempoOverrides(string);
  const seen = new Map<string, StructurePlan>();
  for (const step of migrated.steps) {
    if (seen.has(step.structureId)) continue;
    const structure = resolve(step.structureId) ?? resolveStructure(step.structureId, migrated);
    if (!structure) throw new Error(`unknown structure ${step.structureId}`);
    seen.set(step.structureId, summarizeStructure(structure));
  }
  for (const plan of [...seen.values()]) {
    if (plan.expands === undefined) continue;
    for (const id of expansionRouteIds(plan)) {
      if (seen.has(id)) continue;
      const structure = resolve(id) ?? resolveStructure(id, migrated);
      if (!structure) throw new Error(`unknown structure ${id}`);
      seen.set(id, summarizeStructure(structure));
    }
  }
  const plans = [...seen.values()];
  const budget = boardBudgetIssue(plans);
  if (budget !== undefined) throw new Error(budget);
  const issues = tempoOverrideIssues(migrated, plans);
  if (issues.length > 0) {
    const first = issues[0] as { readonly index: number; readonly message: string };
    throw new Error(first.message);
  }
  return plans;
}

/** Build the export document for a string. Validates both halves before returning them. */
export function toStringFile(
  string: LsString,
  resolve: StructureResolver = (id) => resolveStructure(id, string),
): StringFile {
  const validated = migrateLegacyTempoOverrides(lsStringSchema.parse(string) as LsString);
  return deepFreeze({
    format: STRING_FILE_FORMAT,
    version: STRING_FILE_VERSION,
    string: validated,
    structures: plansFor(validated, resolve),
  });
}

/** The result of reading a string file: either the string and its plans, or why not. */
export type StringFileResult =
  { readonly ok: true; readonly file: StringFile } | { readonly ok: false; readonly error: string };

/** Read the plan array of a file, rejecting duplicates and missing ids. */
function readPlans(
  input: unknown,
  string?: LsString,
): { readonly plans: StructurePlan[]; readonly usedLayout: boolean } | { readonly error: string } {
  if (!Array.isArray(input)) return { error: 'That string file lists no structures.' };
  const plans: StructurePlan[] = [];
  const ids = new Set<string>();
  let usedLayout = false;
  for (const entry of input) {
    if (typeof entry !== 'object' || entry === null) {
      return { error: 'A structure in that file is not an object.' };
    }
    const record = entry as Record<string, unknown>;
    const id = record['id'];
    if (typeof id !== 'string' || id === '') {
      return { error: 'A structure in that file has no id.' };
    }
    if (ids.has(id)) return { error: `That file lists ${id} twice.` };
    ids.add(id);
    const steps = record['steps'];
    if (!Array.isArray(steps)) return { error: `The structure ${id} has no steps.` };
    let speakingOrderIssue: string | undefined;
    const normalized = steps.map((step, index) => {
      const value = step as Record<string, unknown>;
      const grouping = (value['grouping'] ?? {}) as Record<string, unknown>;
      const artifacts = Array.isArray(value['artifacts']) ? value['artifacts'] : [];
      const number = (key: string): number | undefined => {
        const raw = grouping[key];
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
      };
      const routingRecord = value['routing'];
      const routing =
        typeof routingRecord === 'object' && routingRecord !== null
          ? {
              of: String((routingRecord as Record<string, unknown>)['of'] ?? ''),
              round: Number((routingRecord as Record<string, unknown>)['round'] ?? 1),
              action:
                (routingRecord as Record<string, unknown>)['action'] === 'build'
                  ? ('build' as const)
                  : ('rate' as const),
              deal:
                (routingRecord as Record<string, unknown>)['deal'] === 'shuffle'
                  ? ('shuffle' as const)
                  : ('rotate' as const),
            }
          : undefined;
      const rolesRecord = value['roles'];
      const roles =
        typeof rolesRecord === 'object' && rolesRecord !== null
          ? (() => {
              const record = rolesRecord as Record<string, unknown>;
              const pick =
                record['pick'] === 'chosen'
                  ? ('chosen' as const)
                  : record['pick'] === 'open'
                    ? ('open' as const)
                    : record['pick'] === 'derived'
                      ? ('derived' as const)
                      : ('rotate' as const);
              const seats =
                typeof record['seats'] === 'number' && Number.isFinite(record['seats'])
                  ? record['seats']
                  : undefined;
              const sameAs =
                typeof record['sameAs'] === 'string' && record['sameAs'] !== ''
                  ? record['sameAs']
                  : undefined;
              const rawFrom = record['from'];
              const readFrom = (raw: unknown): { artifact: string; column: string } | undefined => {
                if (typeof raw !== 'object' || raw === null) return undefined;
                const source = raw as Record<string, unknown>;
                return typeof source['artifact'] === 'string' &&
                  typeof source['column'] === 'string'
                  ? { artifact: source['artifact'], column: source['column'] }
                  : undefined;
              };
              const from = readFrom(rawFrom);
              const fallback =
                from !== undefined && typeof rawFrom === 'object' && rawFrom !== null
                  ? readFrom((rawFrom as Record<string, unknown>)['fallback'])
                  : undefined;
              return {
                round: Number(record['round'] ?? 0),
                pick,
                ...(seats !== undefined ? { seats } : {}),
                ...(sameAs !== undefined ? { sameAs } : {}),
                ...(from !== undefined
                  ? { from: { ...from, ...(fallback !== undefined ? { fallback } : {}) } }
                  : {}),
              };
            })()
          : undefined;
      const visibility: 'all' | 'group' | 'agents-excluded' =
        value['visibility'] === 'all'
          ? 'all'
          : value['visibility'] === 'agents-excluded'
            ? 'agents-excluded'
            : 'group';
      // A surface is recorded only when the writer declared one; a missing component means no
      // surface, so the reader falls back to the generic panels rather than drawing a blank.
      const rawSurface = value['surface'];
      if (surfaceUsesLayout(rawSurface)) usedLayout = true;
      const surface = readSurface(rawSurface);
      const tempo = readTempo(value['tempo']);
      const rawSpeakingOrder = value['speakingOrder'];
      const speakingOrder =
        typeof rawSpeakingOrder === 'object' && rawSpeakingOrder !== null
          ? (() => {
              const order = rawSpeakingOrder as Record<string, unknown>;
              const noPass = typeof order['noPass'] === 'boolean' ? order['noPass'] : undefined;
              const rawSeconds = order['seconds'];
              let seconds: number | undefined;
              if (rawSeconds !== undefined) {
                if (
                  typeof rawSeconds === 'number' &&
                  Number.isInteger(rawSeconds) &&
                  rawSeconds >= 5 &&
                  rawSeconds <= 3600
                ) {
                  seconds = rawSeconds;
                } else {
                  speakingOrderIssue ??= `The step ${String(value['id'] ?? index)} of ${id} has an invalid speakingOrder.seconds; it must be a whole number from 5 to 3600.`;
                }
              }
              if (noPass === undefined && seconds === undefined) return {};
              return {
                ...(noPass !== undefined ? { noPass } : {}),
                ...(seconds !== undefined ? { seconds } : {}),
              };
            })()
          : undefined;
      const rawLoop = value['loop'];
      const loop =
        typeof rawLoop === 'object' &&
        rawLoop !== null &&
        (rawLoop as Record<string, unknown>)['while'] === 'consent-unresolved' &&
        typeof (rawLoop as Record<string, unknown>)['proposals'] === 'string'
          ? (() => {
              const record = rawLoop as Record<string, unknown>;
              return {
                while: 'consent-unresolved' as const,
                proposals: record['proposals'] as string,
                ...(typeof record['questions'] === 'string'
                  ? { questions: record['questions'] }
                  : {}),
                ...(typeof record['resolve'] === 'string' ? { resolve: record['resolve'] } : {}),
                ...(record['onlyUnresolved'] === true ? { onlyUnresolved: true } : {}),
                ...(typeof record['max'] === 'number' &&
                Number.isFinite(record['max']) &&
                record['max'] >= 1
                  ? { max: Math.floor(record['max']) }
                  : { max: 3 }),
              };
            })()
          : undefined;
      const recordDecisions =
        typeof value['recordDecisions'] === 'string' && value['recordDecisions'] !== ''
          ? value['recordDecisions']
          : undefined;
      return {
        id: String(value['id'] ?? `${id}-${index}`),
        title: String(value['title'] ?? ''),
        prompt: String(value['prompt'] ?? ''),
        ...(typeof value['facilitatorNote'] === 'string' && value['facilitatorNote'] !== ''
          ? { facilitatorNote: value['facilitatorNote'] }
          : {}),
        ...(typeof value['say'] === 'string' && value['say'] !== '' ? { say: value['say'] } : {}),
        grouping: {
          kind: String(grouping['kind'] ?? ''),
          min: number('min'),
          max: number('max'),
          size: number('size'),
          count: number('count'),
          ...(typeof grouping['from'] === 'string' ? { from: grouping['from'] } : {}),
          ...(typeof grouping['axis'] === 'string' ? { axis: grouping['axis'] } : {}),
          ...(number('round') !== undefined ? { round: number('round') } : {}),
          ...(grouping['without'] === 'spotlight' ? { without: 'spotlight' as const } : {}),
        },
        durationMs: Number(value['durationMs'] ?? 0),
        rounds: Number(value['rounds'] ?? 1),
        ...(tempo !== undefined ? { tempo } : {}),
        // A step that records no timer policy allows every action, which is what the writer
        // means when it omits the field.
        timer: readTimer(value['timer']),
        visibility,
        ...(roles !== undefined ? { roles } : {}),
        ...(routing !== undefined ? { routing } : {}),
        ...(value['skipWhenWhole'] === true ? { skipWhenWhole: true as const } : {}),
        ...(speakingOrder !== undefined ? { speakingOrder } : {}),
        ...(loop !== undefined ? { loop } : {}),
        ...(recordDecisions !== undefined ? { recordDecisions } : {}),
        ...(surface !== undefined ? { surface } : {}),
        artifacts: artifacts.map((artifact) => {
          const item = artifact as Record<string, unknown>;
          const carry: 'none' | 'own' | 'group' =
            item['carry'] === 'none' ? 'none' : item['carry'] === 'group' ? 'group' : 'own';
          const label = item['label'];
          const reveal: 'release' | 'step-end' | 'gate' | 'never' | undefined =
            item['reveal'] === 'release' ||
            item['reveal'] === 'step-end' ||
            item['reveal'] === 'gate' ||
            item['reveal'] === 'never'
              ? (item['reveal'] as 'release' | 'step-end' | 'gate' | 'never')
              : undefined;
          const writer: 'facilitator' | 'role' | undefined =
            item['writer'] === 'facilitator'
              ? 'facilitator'
              : item['writer'] === 'role'
                ? 'role'
                : undefined;
          const hiddenFrom: 'client' | 'role' | undefined =
            item['hiddenFrom'] === 'client'
              ? 'client'
              : item['hiddenFrom'] === 'role'
                ? 'role'
                : undefined;
          return {
            id: String(item['id'] ?? ''),
            kind: String(item['kind'] ?? ''),
            scope: item['scope'] === 'group' ? ('group' as const) : ('participant' as const),
            carry,
            ...(typeof label === 'string' && label !== '' ? { label } : {}),
            ...(typeof item['held'] === 'boolean' ? { held: item['held'] } : {}),
            ...(reveal !== undefined ? { reveal } : {}),
            ...(typeof item['jar'] === 'number' ? { jar: item['jar'] } : {}),
            ...(typeof item['step'] === 'number' && Number.isFinite(item['step'])
              ? { step: item['step'] }
              : {}),
            ...(typeof item['maxPerEntry'] === 'number' && Number.isFinite(item['maxPerEntry'])
              ? { maxPerEntry: item['maxPerEntry'] }
              : {}),
            ...(item['perSlot'] === true ? { perSlot: true as const } : {}),
            ...(typeof item['of'] === 'string' ? { of: item['of'] } : {}),
            ...(isScoreScale(item['scale']) ? { scale: item['scale'] } : {}),
            ...(Array.isArray(item['criteria'])
              ? {
                  criteria: (item['criteria'] as unknown[]).flatMap((entry) => {
                    if (typeof entry !== 'object' || entry === null) return [];
                    const criterion = entry as Record<string, unknown>;
                    return typeof criterion['id'] === 'string' &&
                      typeof criterion['label'] === 'string'
                      ? [
                          {
                            id: criterion['id'],
                            label: criterion['label'],
                            ...(typeof criterion['low'] === 'string'
                              ? { low: criterion['low'] }
                              : {}),
                            ...(typeof criterion['high'] === 'string'
                              ? { high: criterion['high'] }
                              : {}),
                          },
                        ]
                      : [];
                  }),
                }
              : {}),
            ...(Array.isArray(item['questions'])
              ? {
                  questions: (item['questions'] as unknown[]).flatMap((entry) => {
                    if (typeof entry !== 'object' || entry === null) return [];
                    const question = entry as Record<string, unknown>;
                    return typeof question['id'] === 'string' &&
                      typeof question['label'] === 'string'
                      ? [{ id: question['id'], label: question['label'] }]
                      : [];
                  }),
                }
              : {}),
            ...(item['total'] === 'sum' || item['total'] === 'difference'
              ? { total: item['total'] as 'sum' | 'difference' }
              : {}),
            ...(item['anonymous'] === true ? { anonymous: true as const } : {}),
            ...(Array.isArray(item['options'])
              ? {
                  options: (item['options'] as unknown[]).flatMap((entry) => {
                    if (typeof entry !== 'object' || entry === null) return [];
                    const option = entry as Record<string, unknown>;
                    return typeof option['id'] === 'string' && typeof option['label'] === 'string'
                      ? [{ id: option['id'], label: option['label'] }]
                      : [];
                  }),
                }
              : {}),
            ...(item['consent'] === true ? { consent: true as const } : {}),
            ...(item['topic'] === true ? { topic: true as const } : {}),
            ...(item['versioned'] === true ? { versioned: true as const } : {}),
            ...(item['review'] === true ? { review: true as const } : {}),
            ...(item['driver'] === true ? { driver: true as const } : {}),
            ...(Array.isArray(item['rules'])
              ? {
                  rules: (item['rules'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(item['retires'] === true ? { retires: true as const } : {}),
            ...(typeof item['prefix'] === 'string' ? { prefix: item['prefix'] } : {}),
            ...(Array.isArray(item['slots'])
              ? {
                  slots: (item['slots'] as unknown[]).flatMap((entry) => {
                    if (typeof entry !== 'object' || entry === null) return [];
                    const slot = entry as Record<string, unknown>;
                    return typeof slot['id'] === 'string' && typeof slot['label'] === 'string'
                      ? [
                          {
                            id: slot['id'],
                            label: slot['label'],
                            ...(typeof slot['prefix'] === 'string'
                              ? { prefix: slot['prefix'] }
                              : {}),
                          },
                        ]
                      : [];
                  }),
                }
              : {}),
            ...(typeof item['sentence'] === 'string' ? { sentence: item['sentence'] } : {}),
            ...(typeof item['attachTo'] === 'string' && item['attachTo'] !== ''
              ? { attachTo: item['attachTo'] }
              : {}),
            ...(typeof item['depth'] === 'number' && Number.isFinite(item['depth'])
              ? { depth: item['depth'] }
              : {}),
            ...(item['due'] === true ? { due: true as const } : {}),
            ...(item['joinable'] === true ? { joinable: true as const } : {}),
            ...(typeof item['between'] === 'string' ? { between: item['between'] } : {}),
            ...(Array.isArray(item['relations'])
              ? {
                  relations: (item['relations'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(Array.isArray(item['statuses'])
              ? {
                  statuses: (item['statuses'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(item['marker'] === 'author' ? { marker: 'author' as const } : {}),
            ...(item['marker'] === 'group' ? { marker: 'group' as const } : {}),
            ...(Array.isArray(item['zones'])
              ? {
                  zones: (item['zones'] as unknown[]).flatMap((entry) => {
                    if (typeof entry !== 'object' || entry === null) return [];
                    const zone = entry as Record<string, unknown>;
                    return typeof zone['id'] === 'string' && typeof zone['label'] === 'string'
                      ? [
                          {
                            id: zone['id'],
                            label: zone['label'],
                            ...(typeof zone['prompt'] === 'string'
                              ? { prompt: zone['prompt'] }
                              : {}),
                            ...(typeof zone['capacity'] === 'number' &&
                            Number.isInteger(zone['capacity']) &&
                            zone['capacity'] >= 1 &&
                            zone['capacity'] <= 50
                              ? { capacity: zone['capacity'] }
                              : {}),
                          },
                        ]
                      : [];
                  }),
                }
              : {}),
            ...(item['multiple'] === true ? { multiple: true as const } : {}),
            ...(Array.isArray(item['carryStatus'])
              ? {
                  carryStatus: (item['carryStatus'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(Array.isArray(item['dropStatus'])
              ? {
                  dropStatus: (item['dropStatus'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(writer !== undefined ? { writer } : {}),
            ...(hiddenFrom !== undefined ? { hiddenFrom } : {}),
            ...(item['readOnly'] === true ? { readOnly: true as const } : {}),
            ...(Array.isArray(item['axes'])
              ? {
                  axes: (item['axes'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(() => {
              const grid = readGrid(item['grid']);
              return grid === undefined ? {} : { grid };
            })(),
          };
        }),
      };
    });
    if (speakingOrderIssue !== undefined) return { error: speakingOrderIssue };
    const attribution = (record['attribution'] ?? {}) as Record<string, unknown>;
    const screen = record['summaryScreen'];
    const rawExpands = record['expands'];
    const parsedExpands =
      rawExpands === undefined ? undefined : expansionSchema.safeParse(rawExpands);
    if (rawExpands !== undefined && parsedExpands?.success !== true) {
      return { error: `The structure ${id} has an invalid expansion.` };
    }
    const expands = parsedExpands?.success ? parsedExpands.data : undefined;
    const boards = Array.isArray(record['boards'])
      ? (record['boards'] as unknown[]).flatMap((entry) => {
          const parsed = boardSchema.safeParse(entry);
          return parsed.success ? [parsed.data] : [];
        })
      : [];
    if (isCustomStructureId(id)) {
      const definition = resolveStructure(id, string);
      if (definition === undefined) {
        return { error: `That file carries no definition for custom structure ${id}.` };
      }
      const plan = summarizeStructure(definition);
      const checked = structurePlanSchema.safeParse(plan);
      if (!checked.success) {
        return {
          error: `The custom structure ${id} does not plan: ${checked.error.issues[0]?.message ?? 'invalid'}`,
        };
      }
      plans.push(plan);
      continue;
    }
    const plan: StructurePlan = {
      id,
      title: String(record['title'] ?? id),
      summary: String(record['summary'] ?? ''),
      ...(typeof record['promise'] === 'string' && record['promise'] !== ''
        ? { promise: record['promise'] }
        : {}),
      ...(Array.isArray(record['tips'])
        ? {
            tips: (record['tips'] as unknown[]).filter(
              (tip): tip is string => typeof tip === 'string',
            ),
          }
        : {}),
      ...(Array.isArray(record['tends'])
        ? {
            tends: (record['tends'] as unknown[]).filter(
              (condition): condition is TeamCondition =>
                typeof condition === 'string' &&
                (TEAM_CONDITIONS as readonly string[]).includes(condition),
            ),
          }
        : {}),
      invitation: String(record['invitation'] ?? ''),
      attribution: {
        authors: String(attribution['authors'] ?? ''),
        ...(typeof attribution['url'] === 'string' && attribution['url'] !== ''
          ? { url: attribution['url'] }
          : {}),
        ...(typeof attribution['note'] === 'string' && attribution['note'] !== ''
          ? { note: attribution['note'] }
          : {}),
      },
      // A structure file records the screen only when the definition declared one; absent, the
      // engine's own default wording is used.
      ...(typeof screen === 'object' && screen !== null
        ? {
            summaryScreen: {
              title: String((screen as Record<string, unknown>)['title'] ?? ''),
              prompt: String((screen as Record<string, unknown>)['prompt'] ?? ''),
            },
          }
        : {}),
      ...(expands !== undefined ? { expands } : {}),
      ...(boards.length > 0 ? { boards } : {}),
      steps: normalized,
    };
    const checked = structurePlanSchema.safeParse(plan);
    if (!checked.success) {
      return {
        error: `The plan for ${id} does not validate: ${checked.error.issues[0]?.message ?? 'invalid'}`,
      };
    }
    plans.push(plan);
  }
  return { plans, usedLayout };
}

/**
 * The timer policy a step file records. A missing policy means every action is allowed — which
 * is what the writer means when it omits the field — and an explicitly `false` flag is kept.
 */
function readTimer(raw: unknown): NonNullable<StructureStepSummary['timer']> {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    pausable: value['pausable'] !== false,
    extendable: value['extendable'] !== false,
    skippable: value['skippable'] !== false,
  };
}

/**
 * Read a string file from text (a file the planner picked, or a clipboard paste).
 *
 * The check is structural first and then semantic: the document must be a string file of
 * this format, the string must match the string schema, and every structure the string names
 * must have exactly one plan in the file. Unknown extra keys are ignored, so a newer minor
 * version of the file still imports.
 */
export function readStringFile(text: string): StringFileResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not JSON.' };
  }
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'That file is empty.' };
  const record = raw as Record<string, unknown>;
  if (record['format'] !== STRING_FILE_FORMAT) {
    return { ok: false, error: 'That file is not an LS string.' };
  }
  const version = record['version'];
  if (typeof version !== 'string' || !/^0\.\d+$/.test(version)) {
    return { ok: false, error: `Unsupported string file version ${String(version)}.` };
  }
  const parsed = lsStringSchema.safeParse(record['string']);
  if (!parsed.success) {
    return {
      ok: false,
      error: `That string does not validate: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    };
  }
  const rawString = parsed.data as LsString;
  const string = migrateLegacyTempoOverrides(rawString);
  const migratedIds = new Set(
    string.steps
      .filter((step, index) => step.tempo !== rawString.steps[index]?.tempo)
      .map((step) => step.structureId),
  );
  const read = readPlans(record['structures'], string);
  if ('error' in read) return { ok: false, error: read.error };
  const ids = new Set(read.plans.map((plan) => plan.id));
  const missing = string.steps.map((step) => step.structureId).find((id) => !ids.has(id));
  if (missing !== undefined)
    return { ok: false, error: `That file is missing the structure ${missing}.` };
  const plans =
    version === '0.1' || read.usedLayout
      ? read.plans.map(currentLibraryPlan)
      : read.plans.map((plan) => (migratedIds.has(plan.id) ? currentLibraryPlan(plan) : plan));
  const budget = boardBudgetIssue(plans);
  if (budget !== undefined) return { ok: false, error: budget };
  const tempoIssues = tempoOverrideIssues(string, plans);
  if (tempoIssues.length > 0) {
    return {
      ok: false,
      error: `That string has an invalid tempo override: ${tempoIssues[0]?.message ?? ''}`,
    };
  }
  return {
    ok: true,
    file: deepFreeze({
      format: STRING_FILE_FORMAT,
      version,
      string,
      structures: plans,
    }),
  };
}

/**
 * The expanded form the Phase 2 spec describes: the string plus definitions inlined. This is
 * what a host runs, and what a third party needs to replay a string without our library.
 */
export function toExpandedString(
  string: LsString,
  resolve: StructureResolver = (id) => resolveStructure(id, string),
): ReturnType<typeof expandedLsStringSchema.parse> {
  const migrated = migrateLegacyTempoOverrides(string);
  const distinct = new Map<string, ResolvableStructure>();
  for (const step of migrated.steps) {
    if (distinct.has(step.structureId)) continue;
    const structure = resolve(step.structureId) ?? resolveStructure(step.structureId, migrated);
    if (!structure) throw new Error(`unknown structure ${step.structureId}`);
    distinct.set(step.structureId, structure);
  }
  for (const structure of [...distinct.values()]) {
    if (structure.expands === undefined) continue;
    for (const id of expansionRouteIds(structure)) {
      if (distinct.has(id)) continue;
      const route = resolve(id) ?? resolveStructure(id, migrated);
      if (!route) throw new Error(`unknown structure ${id}`);
      distinct.set(id, route);
    }
  }
  const budget = boardBudgetIssue([...distinct.values()]);
  if (budget !== undefined) throw new Error(budget);
  const used = new Set(migrated.steps.map((step) => step.structureId));
  return expandedLsStringSchema.parse({
    string: migrated,
    structures: [
      ...migrated.steps.map((step) => {
        const structure = distinct.get(step.structureId);
        if (!structure) throw new Error(`unknown structure ${step.structureId}`);
        return structure;
      }),
      ...[...distinct.entries()].filter(([id]) => !used.has(id)).map(([, structure]) => structure),
    ],
  });
}

/** One entry of an instantiated string: the string entry and the plan it runs. */
export interface InstantiatedEntry {
  readonly index: number;
  readonly step: StringStep;
  readonly plan: StructurePlan;
}

/**
 * Pair every entry of a string with its plan. Returns the entries in order; throws when a
 * plan is missing, which cannot happen for a string read by {@link readStringFile}.
 */
export function instantiateString(
  string: LsString,
  plans: readonly StructurePlan[],
): InstantiatedEntry[] {
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  return string.steps.map((step, index) => {
    const plan = byId.get(step.structureId);
    if (!plan) throw new Error(`no plan for ${step.structureId}`);
    return { index, step, plan };
  });
}

/** A problem with one carry-over mapping. */
export interface CarryOverIssue {
  /** The entry the mapping sits on (the receiving structure). */
  readonly index: number;
  readonly message: string;
}

/**
 * Check every carry-over mapping of a string against its plans: the earlier structure must
 * collect the artifact, the later one must collect it too and must accept cards there (never
 * a facilitator's framing), and a commitment can only travel as a person's own (not as a
 * group's). This is what the builder shows beside the mapping controls.
 */
export function checkCarryOvers(
  string: LsString,
  plans: readonly StructurePlan[],
): CarryOverIssue[] {
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  const artifactsById = new Map<
    string,
    Map<string, StructurePlan['steps'][number]['artifacts'][number]>
  >();
  for (const [id, plan] of byId) {
    const artifacts = new Map<string, StructurePlan['steps'][number]['artifacts'][number]>();
    for (const step of plan.steps) {
      for (const artifact of step.artifacts) artifacts.set(artifact.id, artifact);
    }
    artifactsById.set(id, artifacts);
  }
  const issues: CarryOverIssue[] = [];
  for (const [index, entry] of string.steps.entries()) {
    const previous = index > 0 ? string.steps[index - 1] : undefined;
    for (const carry of entry.carryOver) {
      const before = previous ? artifactsById.get(previous.structureId) : undefined;
      const after = artifactsById.get(entry.structureId);
      if (previous && !before?.has(carry.fromArtifact)) {
        issues.push({
          index,
          message: `${previous.structureId} collects no ${carry.fromArtifact}`,
        });
      } else if (
        previous &&
        carry.scope === 'own' &&
        before?.get(carry.fromArtifact)?.scope === 'group'
      ) {
        // The engine carries `own` only from participant-scoped values (carry.ts), so this
        // carry-over would move nothing.
        issues.push({
          index,
          message: `${previous.structureId}’s ${carry.fromArtifact} belongs to groups; carry it with scope group`,
        });
      }
      if (!after?.has(carry.toArtifact)) {
        issues.push({ index, message: `${entry.structureId} collects no ${carry.toArtifact}` });
      } else {
        const afterPlan = byId.get(entry.structureId);
        const landing = entry.run === 'next-step' ? afterPlan?.steps.at(-1) : afterPlan?.steps[0];
        const target = landing?.artifacts.find((artifact) => artifact.id === carry.toArtifact);
        if (landing && !target) {
          issues.push({
            index,
            message: `${entry.structureId} does not collect ${carry.toArtifact} in its opening step`,
          });
        } else if (target?.writer !== undefined) {
          issues.push({
            index,
            message:
              target.writer === 'role'
                ? `${entry.structureId}’s ${carry.toArtifact} is written by the role holder; it cannot receive cards`
                : `${entry.structureId}’s ${carry.toArtifact} is the facilitator’s framing; it cannot receive cards`,
          });
        }
      }
      if (carry.scope === 'group' && after?.get(carry.toArtifact)?.kind === 'commitment') {
        issues.push({ index, message: 'a commitment belongs to a person, not to a group' });
      }
    }
  }
  return issues;
}
