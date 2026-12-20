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
  boardSchema,
  cohortEligibilityIssue,
  layoutSchema,
  resolvedHold,
  resolvedReveal,
  tempoSchema,
} from './schema.js';
import type { Board, Layout, Tempo, Zone } from './schema.js';
import { deepFreeze, expandedLsStringSchema, lsStringSchema } from './string.js';
import type { LsString, StringStep } from './string.js';

/** The `format` written at the top of a string file. */
export const STRING_FILE_FORMAT = 'libcon.ls-string';

/** The version of that file format (additive changes bump the minor part). */
export const STRING_FILE_VERSION = '0.1';

/** The recorded surface of a step (Phase 7; layouts ADR 0035 §1). */
export interface StructureSurfaceSummary {
  readonly component: string;
  readonly artifacts?: readonly string[];
  /** The board layout the surface draws; absent when the component needs none. */
  readonly layout?: Layout;
  /** The SVG board this step draws (ADR 0040 §4), by id in the structure's `boards`. */
  readonly board?: string;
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
  /** The client role this step runs (rotate, chosen spotlight, or open seats); absent for none. */
  readonly roles?: {
    readonly round: number;
    readonly pick: 'rotate' | 'chosen' | 'open';
    /** `open`: the number of seats in the circle (ADR 0035 §13). */
    readonly seats?: number;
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
  /**
   * The purpose-built visual surface this step renders (Phase 7). Recorded only when the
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
    /** A choice or placement artifact's notes artifact (ADR 0035 §2, §12). */
    readonly of?: string;
    /** A choice artifact's options (ADR 0035 §12). */
    readonly options?: readonly { readonly id: string; readonly label: string }[];
    /** A consent choice: the options are agree, not-yet and object (ADR 0035 §7). */
    readonly consent?: true;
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
    /** Only the facilitator may write this artifact (Folding Spectrogram statements). */
    readonly writer?: 'facilitator';
    /** Hidden from the step's client, and refused to them as a write (Troika Consulting). */
    readonly hiddenFrom?: 'client';
    /** A position or placement artifact's axes, in declaration order. */
    readonly axes?: readonly string[];
    /** A links artifact: the notes artifact its cards join, and the relations a link may name. */
    readonly between?: string;
    readonly relations?: readonly string[];
    /** A notes artifact's card statuses, and who may mark them (`author` unless `group`). */
    readonly statuses?: readonly string[];
    readonly marker?: 'author' | 'group';
    /** A notes artifact's declared zones (ADR 0040 §6), in declaration order. */
    readonly zones?: readonly Zone[];
    /** Only the cards with one of these statuses carry into the step. */
    readonly carryStatus?: readonly string[];
    /** The cards with one of these statuses do not carry into the step. */
    readonly dropStatus?: readonly string[];
    /** A notes artifact takes many cards per person (`multiple: true`). */
    readonly multiple?: boolean;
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
  readonly invitation: string;
  readonly attribution: { readonly authors: string; readonly url: string };
  /**
   * The screen shown between this structure and the next one (Phase 3). Optional: a structure
   * that declares none gets the engine's own default wording.
   */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  /** The SVG boards the structure's steps draw (ADR 0040 §4), by id. */
  readonly boards?: readonly Board[];
  readonly steps: ReadonlyArray<StructureStepSummary>;
}

/** What a resolver (the library, or a design-mode draft) hands back for an id. */
export interface ResolvableStructure {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly attribution: { readonly authors: string; readonly url: string };
  /** The screen between this structure and the next, when the definition declares one. */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  /** The SVG boards the structure draws (ADR 0040 §4), copied into its plan. */
  readonly boards?: readonly Board[];
  readonly steps: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly prompt: string;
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
    /** The client role this step runs (rotate, chosen spotlight, or open seats). */
    readonly roles?: {
      readonly round: number;
      readonly pick: 'rotate' | 'chosen' | 'open';
      readonly seats?: number;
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
      };
      readonly scope: 'participant' | 'group';
      readonly carry: 'none' | 'own' | 'group';
      readonly carryStatus?: readonly string[];
      readonly dropStatus?: readonly string[];
      /** A notes artifact takes many cards per person (`multiple: true`). */
      readonly multiple?: boolean;
      readonly writer?: 'facilitator';
      /** Hidden from the step's client, and refused to them as a write (Troika Consulting). */
      readonly hiddenFrom?: 'client';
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

/**
 * Stored-data migration (ADR 0035 §1): before layouts, a plan recorded `surface.template` from
 * the hard-coded enum (`ecocycle`, `agreement-certainty`, `scenario-matrix`, `spiral-journal`,
 * `spectrum`, `star`) and, for the scenario matrix, a surface-level `axesFrom`. A stored plan
 * is read once into the equivalent layout; new plans never write `template`.
 */
export function layoutFromStoredTemplate(template: string, axesFrom?: string): Layout | undefined {
  switch (template) {
    case 'ecocycle':
      return {
        kind: 'scene',
        scene: 'ecocycle',
        zones: [
          { id: 'renewal', label: 'Renewal' },
          { id: 'maturity', label: 'Maturity' },
          { id: 'creative-destruction', label: 'Creative destruction' },
          { id: 'birth', label: 'Birth' },
          { id: 'rigidity-trap', label: 'Rigidity\ntrap' },
          { id: 'scarcity-trap', label: 'Scarcity\ntrap' },
        ],
      };
    case 'agreement-certainty':
      return {
        kind: 'scene',
        scene: 'nested-corners',
        zones: [
          { id: 'simple', label: 'Simple' },
          { id: 'complicated', label: 'Complicated' },
          { id: 'complex', label: 'Complex' },
          { id: 'chaotic', label: 'Chaotic' },
        ],
        x: { low: 'Close to certainty', high: 'Far from certainty →' },
        y: { low: 'Close to agreement', high: '↑ Far from agreement' },
      };
    case 'scenario-matrix':
      return {
        kind: 'plane',
        x: { id: 'x', low: 'less', high: 'First axis' },
        y: { id: 'y', low: 'less', high: 'Second axis' },
        quadrants: [
          { id: 'top-left', label: 'A' },
          { id: 'top-right', label: 'B' },
          { id: 'bottom-left', label: 'C' },
          { id: 'bottom-right', label: 'D' },
        ],
        centre: { id: 'robust', label: 'Robust' },
        ...(axesFrom !== undefined ? { axesFrom } : {}),
      };
    case 'spiral-journal':
      return {
        kind: 'scene',
        scene: 'spiral',
        zones: [
          { id: 'top-left', label: 'Protect' },
          { id: 'top-right', label: 'Resist' },
          { id: 'bottom-right', label: 'Invent' },
          { id: 'bottom-left', label: 'Let go' },
        ],
      };
    case 'spectrum':
      return {
        kind: 'spectrum',
        id: 'stance',
        low: 'Strongly disagree',
        high: 'Strongly agree',
      };
    case 'star':
      return {
        kind: 'radial',
        axes: [
          { id: 'separateness', label: 'Separateness' },
          { id: 'tuning', label: 'Tuning' },
          { id: 'action', label: 'Action' },
          { id: 'reason', label: 'Reason to\nwork together' },
        ],
      };
    default:
      return undefined;
  }
}

function stringsOf(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined;
}

/**
 * Normalise a recorded surface, migrating a stored `template` (and its surface-level
 * `axesFrom`) to the equivalent layout once at read time. Used by the string-file reader and
 * the web's saved-session reader so sessions saved before ADR 0035 §1 still render.
 */
export function migrateStoredSurface(raw: unknown): StructureSurfaceSummary | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const component = record['component'];
  if (typeof component !== 'string' || component === '') return undefined;
  let layout: Layout | undefined;
  const storedLayout = record['layout'];
  if (storedLayout !== undefined) {
    const parsed = layoutSchema.safeParse(storedLayout);
    if (parsed.success) layout = parsed.data;
  }
  const template = record['template'];
  if (layout === undefined && typeof template === 'string' && template !== '') {
    layout = layoutFromStoredTemplate(
      template,
      typeof record['axesFrom'] === 'string' ? record['axesFrom'] : undefined,
    );
  }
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
    ...(layout !== undefined ? { layout } : {}),
    ...(typeof record['board'] === 'string' ? { board: record['board'] } : {}),
    ...(direction !== undefined ? { direction } : {}),
    ...(highlight !== undefined ? { highlight } : {}),
    ...(drawingsFrom !== undefined ? { drawingsFrom } : {}),
    ...(typeof record['weaveFrom'] === 'string' ? { weaveFrom: record['weaveFrom'] } : {}),
    ...(typeof record['activeZone'] === 'string' ? { activeZone: record['activeZone'] } : {}),
    ...(record['readOnly'] === true ? { readOnly: true } : {}),
  };
}

/** A deep copy of a layout, so a plan never shares mutable arrays with its definition. */
function copyLayout(layout: Layout): Layout {
  switch (layout.kind) {
    case 'grid':
      return {
        ...layout,
        columns: layout.columns.map((zone) => ({ ...zone })),
        ...(layout.rows ? { rows: layout.rows.map((zone) => ({ ...zone })) } : {}),
      };
    case 'plane':
      return {
        ...layout,
        x: { ...layout.x, ...(layout.x.stops ? { stops: [...layout.x.stops] } : {}) },
        y: { ...layout.y, ...(layout.y.stops ? { stops: [...layout.y.stops] } : {}) },
        ...(layout.quadrants
          ? {
              quadrants: layout.quadrants.map((zone) => ({ ...zone })) as [Zone, Zone, Zone, Zone],
            }
          : {}),
        ...(layout.centre ? { centre: { ...layout.centre } } : {}),
      };
    case 'spectrum':
      return {
        ...layout,
        ...(layout.stops ? { stops: [...layout.stops] } : {}),
      };
    case 'radial':
      return { ...layout, axes: layout.axes.map((axis) => ({ ...axis })) };
    case 'chain':
      return { ...layout };
    case 'scene':
      return {
        ...layout,
        zones: layout.zones.map((zone) => ({ ...zone })),
        ...(layout.x ? { x: { ...layout.x } } : {}),
        ...(layout.y ? { y: { ...layout.y } } : {}),
      };
  }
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
    invitation: structure.invitation,
    attribution: { authors: structure.attribution.authors, url: structure.attribution.url },
    ...(structure.summaryScreen
      ? {
          summaryScreen: {
            title: structure.summaryScreen.title,
            prompt: structure.summaryScreen.prompt,
          },
        }
      : {}),
    ...(structure.boards ? { boards: structure.boards.map((board) => copyBoard(board)) } : {}),
    steps: structure.steps.map((step) => ({
      id: step.id,
      title: step.title,
      prompt: step.prompt,
      grouping: groupingOf(step.grouping),
      durationMs: step.durationMs,
      rounds: step.rounds ?? 1,
      // Written only when declared: a step with no tempo runs sync, as it always has.
      ...(step.tempo !== undefined ? { tempo: copyTempo(step.tempo) } : {}),
      // Written only when declared: the client role a step runs (rotate, chosen or open seats).
      ...(step.roles
        ? {
            roles: {
              round: step.roles.round,
              pick: step.roles.pick,
              ...(step.roles.seats !== undefined ? { seats: step.roles.seats } : {}),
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
              ...(step.surface.layout ? { layout: copyLayout(step.surface.layout) } : {}),
              ...(step.surface.board ? { board: step.surface.board } : {}),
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
        ...(artifact.multiple === true ? { multiple: true } : {}),
        ...(artifact.carryStatus !== undefined ? { carryStatus: [...artifact.carryStatus] } : {}),
        ...(artifact.dropStatus !== undefined ? { dropStatus: [...artifact.dropStatus] } : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.statuses !== undefined
          ? { statuses: [...artifact.kind.statuses] }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.marker !== undefined
          ? { marker: artifact.kind.marker }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.zones !== undefined
          ? {
              zones: artifact.kind.zones.map((zone) => ({
                id: zone.id,
                label: zone.label,
                ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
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
        ...((artifact.kind.kind === 'choice' || artifact.kind.kind === 'placement') &&
        artifact.kind.of !== undefined
          ? { of: artifact.kind.of }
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
      })),
    })),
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
      if (tempo.kind !== 'cohort') continue;
      const issue = cohortEligibilityIssue(step);
      if (issue !== undefined) issues.push({ index, message: `${stepId}: ${issue}` });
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

/** The plans an LS string needs, in first-use order; throws with the id when one is missing. */
export function plansFor(string: LsString, resolve: StructureResolver): StructurePlan[] {
  const seen = new Map<string, StructurePlan>();
  for (const step of string.steps) {
    if (seen.has(step.structureId)) continue;
    const structure = resolve(step.structureId);
    if (!structure) throw new Error(`unknown structure ${step.structureId}`);
    seen.set(step.structureId, summarizeStructure(structure));
  }
  const plans = [...seen.values()];
  const issues = tempoOverrideIssues(string, plans);
  if (issues.length > 0) {
    const first = issues[0] as { readonly index: number; readonly message: string };
    throw new Error(first.message);
  }
  return plans;
}

/** Build the export document for a string. Validates both halves before returning them. */
export function toStringFile(string: LsString, resolve: StructureResolver): StringFile {
  const validated = lsStringSchema.parse(string) as LsString;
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
): { readonly plans: StructurePlan[] } | { readonly error: string } {
  if (!Array.isArray(input)) return { error: 'That string file lists no structures.' };
  const plans: StructurePlan[] = [];
  const ids = new Set<string>();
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
                    : ('rotate' as const);
              const seats =
                typeof record['seats'] === 'number' && Number.isFinite(record['seats'])
                  ? record['seats']
                  : undefined;
              return {
                round: Number(record['round'] ?? 0),
                pick,
                ...(seats !== undefined ? { seats } : {}),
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
      // A stored `template` from before ADR 0035 §1 is migrated to its layout here.
      const surface = migrateStoredSurface(value['surface']);
      const tempo = readTempo(value['tempo']);
      return {
        id: String(value['id'] ?? `${id}-${index}`),
        title: String(value['title'] ?? ''),
        prompt: String(value['prompt'] ?? ''),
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
            ...(item['writer'] === 'facilitator' ? { writer: 'facilitator' as const } : {}),
            ...(Array.isArray(item['axes'])
              ? {
                  axes: (item['axes'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
          };
        }),
      };
    });
    const attribution = (record['attribution'] ?? {}) as Record<string, unknown>;
    const screen = record['summaryScreen'];
    const boards = Array.isArray(record['boards'])
      ? (record['boards'] as unknown[]).flatMap((entry) => {
          const parsed = boardSchema.safeParse(entry);
          return parsed.success ? [parsed.data] : [];
        })
      : [];
    plans.push({
      id,
      title: String(record['title'] ?? id),
      summary: String(record['summary'] ?? ''),
      invitation: String(record['invitation'] ?? ''),
      attribution: {
        authors: String(attribution['authors'] ?? ''),
        url: String(attribution['url'] ?? ''),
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
      ...(boards.length > 0 ? { boards } : {}),
      steps: normalized,
    });
  }
  return { plans };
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
  const string = parsed.data as LsString;
  const read = readPlans(record['structures']);
  if ('error' in read) return { ok: false, error: read.error };
  const ids = new Set(read.plans.map((plan) => plan.id));
  const missing = string.steps.map((step) => step.structureId).find((id) => !ids.has(id));
  if (missing !== undefined)
    return { ok: false, error: `That file is missing the structure ${missing}.` };
  const tempoIssues = tempoOverrideIssues(string, read.plans);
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
      structures: read.plans,
    }),
  };
}

/**
 * The expanded form the Phase 2 spec describes: the string plus definitions inlined. This is
 * what a host runs, and what a third party needs to replay a string without our library.
 */
export function toExpandedString(
  string: LsString,
  resolve: StructureResolver,
): ReturnType<typeof expandedLsStringSchema.parse> {
  return expandedLsStringSchema.parse({
    string,
    structures: string.steps.map((step) => {
      const structure = resolve(step.structureId);
      if (!structure) throw new Error(`unknown structure ${step.structureId}`);
      return structure;
    }),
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
        } else if (target?.writer === 'facilitator') {
          issues.push({
            index,
            message: `${entry.structureId}’s ${carry.toArtifact} is the facilitator’s framing; it cannot receive cards`,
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
