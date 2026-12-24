/**
 * The LS-string fuzzer's driver: build a random string in the real builder (or import a saved
 * one), seat a random room, and walk the string to its closing summary while every person in it
 * does random things to the board between steps.
 *
 * Everything a run decides is recorded as an {@link Action} in a {@link FuzzCase}, written to
 * `<out>/<seed>/case.json` whether the run passes or fails. A case replays exactly: the string
 * comes in through the builder's import, the room is seated with the same people on the same
 * devices, and the recorded gestures run in order, so a failure found at random becomes a test
 * by copying its `case.json` into `e2e/fuzz/cases/`.
 *
 * What every string must do, whatever is in it, is asserted at every state the room reaches
 * (see `checkTransition` and `settle`):
 *
 * - the builder's gestures produce a string that is ready to run;
 * - the facilitator can always move on: Next, Finish or "Go on to the next structure" moves the
 *   room, and when Next is held the console says why and "Finish this structure" still works;
 * - the room walks the string in order: structures one after another, each step of a structure
 *   in order with only the steps the engine may skip left out, every round of a step, and the
 *   structure's summary after its last step, the last summary closing the session;
 * - what the room shows matches the string: structure titles, step titles, step and round counts;
 * - on a summary screen the facilitator can pick a different next structure from every shipped
 *   structure; the summary prompt then names the new structure on every page and the room runs
 *   it next;
 * - everybody sees the same place in the string as the facilitator, a guest who reloads comes
 *   back to it, and a guest admitted mid-session lands on it;
 * - a post-it a person posted stays visible on their page on every later step and round of the
 *   structure and appears in its summary; every viewer who sees it keeps the same shape, size,
 *   ink and author, and its summary card names its author (marker notes, timeline cards); a
 *   facilitator's framing card and a note a surface renders as text/chips rather than a card
 *   face are checked at post time and count for coverage, but are not size-tracked;
 * - a marker note is posted through a `data-note-composer="<artifactId>"` field on the board or
 *   composer (Enter, else its commit button); a slot or seat a composer needs first is picked
 *   and recorded as a select or click, while `data-note-edit` fields edit one existing card and
 *   are never markers;
 * - a structure sweep counts a step as needing a marker only when a present person could write
 *   a participant-scoped notes artifact there (a `writer: 'facilitator'` artifact is the
 *   facilitator's, a `writer: 'role'` artifact needs the role holder or a taken seat); an
 *   artifact the person can write with no composer is a coverage failure;
 * - a structure sweep collects those note failures and walks on to the summary, throwing them
 *   together at the end and writing sweep/<structureId>.json for the sweep report;
 * - every settled state's pages pass the visual invariants in `probes.ts` (occluded text,
 *   clipped or overflowing notes and containers, low contrast and placeholders, undersized or
 *   boundary-less targets, step widgets inside a note face, raw/placeholder content, repeated
 *   note ids, empty boards, stale composer drafts, contradictory privacy cues, and board
 *   iframes without Archivo); a sweep collects them beside the note failures and a random run
 *   throws the first one;
 * - no page throws an uncaught error, and no page shows the room's error, removal or
 *   degraded-host panels.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  devices,
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { closeSheet, consoleClick, finishStructure, openHostRoom, openSheet } from '../helpers';
import {
  findStructure,
  STRUCTURES,
  summarizeStructure,
} from '../../packages/structures/src/index.js';
import { visualProbe, type IssueRect, type VisualCheck, type VisualIssue } from './probes';
import { Rng, randomName, randomText } from './random';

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

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const number = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got ${raw}`);
  return value;
};

export function settingsFromEnv(): FuzzSettings {
  return {
    maxStructures: Math.max(1, Math.min(12, number('FUZZ_MAX_STRUCTURES', 3))),
    maxGuests: Math.max(0, number('FUZZ_MAX_GUESTS', 3)),
    maxGestures: Math.max(0, number('FUZZ_GESTURES', 3)),
    shots: ['1', 'true', 'yes', 'all'].includes((process.env['FUZZ_SHOTS'] ?? '').toLowerCase()),
    out: path.resolve(ROOT, process.env['FUZZ_OUT'] ?? '.cache/fuzz'),
    reloadChance: number('FUZZ_RELOAD_CHANCE', 0.05),
    joinChance: number('FUZZ_JOIN_CHANCE', 0.3),
    changeNextChance: number('FUZZ_CHANGE_NEXT_CHANCE', 0.25),
  };
}

// --- The room as the pages show it ---------------------------------------------------------

const DEVICES: Record<DeviceName, BrowserContextOptions> = {
  desktop: { viewport: { width: 1280, height: 800 } },
  laptop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  phone: {
    viewport: devices['Pixel 7'].viewport,
    deviceScaleFactor: devices['Pixel 7'].deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  },
};

const ROOTS: Record<Target['root'], string> = {
  board: 'main.stage-board',
  composer: 'section.stage-composer',
};

/** Panels that must never appear while the host is alive and nobody was removed. */
const ALARMS = [
  'room-error',
  'removed-panel',
  'displaced-panel',
  'denied',
  'error-status',
  'degraded-banner',
] as const;

/** Where one page is in the string. */
type View =
  | {
      readonly kind: 'step';
      /** 1-based, as shown. */
      readonly si: number;
      readonly structureCount: number;
      /** 0-based. */
      readonly sx: number;
      readonly stepCount: number;
      readonly structure: string;
      readonly title: string;
      readonly round: number;
      readonly rounds: number;
      readonly hold?: string;
      readonly refusal?: string;
      readonly alarms: readonly string[];
    }
  | {
      readonly kind: 'summary';
      readonly title: string;
      readonly last: boolean;
      readonly alarms: readonly string[];
    }
  | { readonly kind: 'over' | 'waiting'; readonly alarms: readonly string[] };

async function readView(page: Page): Promise<View> {
  return page.evaluate((alarmIds) => {
    const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const text = (id: string) => find(id)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const shown = (id: string) => find(id)?.checkVisibility() ?? false;
    const alarms = alarmIds.filter(shown).map((id) => `${id}: ${text(id).slice(0, 200)}`);
    if (shown('summary-screen')) {
      return {
        kind: 'summary' as const,
        title: text('summary-structure'),
        last: shown('summary-last'),
        alarms,
      };
    }
    if (shown('string-over')) return { kind: 'over' as const, alarms };
    // The position line is screen-reader text: present, never "visible". A folded prompt
    // hides the visible round label, so fall back to the position line's round spans.
    if (find('flow') && find('flow-step') && find('step-title')) {
      const round = /(\d+)\D+(\d+)/.exec(shown('round') ? text('round') : '');
      const roundIndex = round ? Number(round[1]) : Number(text('round-index')) || 1;
      const roundCount = round ? Number(round[2]) : Number(text('round-count')) || 1;
      return {
        kind: 'step' as const,
        si: Number(text('structure-index')),
        structureCount: Number(text('structure-count')),
        sx: Number(text('step-index')) - 1,
        stepCount: Number(text('step-count')),
        structure: text('flow-structure'),
        title: text('step-title'),
        round: roundIndex,
        rounds: roundCount,
        ...(shown('next-hold') ? { hold: text('next-hold') } : {}),
        ...(shown('flow-refusal') ? { refusal: text('flow-refusal') } : {}),
        alarms,
      };
    }
    return { kind: 'waiting' as const, alarms };
  }, ALARMS);
}

/** What two pages must agree on: the same place in the string. */
function signature(view: View): string {
  switch (view.kind) {
    case 'step':
      return `${view.structure} · step ${view.sx + 1}/${view.stepCount} “${view.title}” · round ${view.round}/${view.rounds}`;
    case 'summary':
      return `summary of ${view.title}${view.last ? ' (last)' : ''}`;
    default:
      return view.kind;
  }
}

type Kind = 'fill' | 'number' | 'range' | 'date' | 'click' | 'select' | 'drag' | 'draw';

/** One element a person could do something to, as `enumerate` finds it. */
interface Candidate {
  readonly kind: Kind;
  readonly target: Target;
  readonly inputType?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: number;
  /** The button that commits a text field (its form's submit, or a nearby save / add). */
  readonly commit?: Target;
  /** The notes artifact a composer field posts to (`data-note-composer`). */
  readonly composer?: string;
  /** An empty required choice beside a composer, with the first real option to pick. */
  readonly choice?: { readonly target: Target; readonly index: number };
}

/**
 * Every visible, enabled thing on the board and in the composer a person could press, type
 * into, drag or draw on. The facilitator's console, the rail and the sheets are out of reach:
 * moving the room on is the driver's job, not a random gesture's.
 */
async function enumerate(page: Page, markers: readonly string[] = []): Promise<Candidate[]> {
  return page.evaluate(
    ({ roots, markers }) => {
      const DENY =
        /^(next-structure|advance-step|finish-|end-structure|start-session|export-|copy-|session-export|history-|save-history|console-toggle|time-left|rail-|builder-|change-next|start-next-run)/;
      const INTERACTIVE = [
        'button',
        'input',
        'textarea',
        'select',
        '[contenteditable="true"]',
        '[role="button"]',
        'canvas',
        '[data-testid="drawing-page"]',
        '[data-testid$="-card"]',
        '[data-testid$="-node"]',
        '[data-testid$="-dot"]',
        '[data-testid$="-dot-mine"]',
      ].join(',');
      const DRAGGABLE = /(-card|-node|-dot|-dot-mine)$/;
      const visible = (element: Element): boolean => {
        const box = element.getBoundingClientRect();
        return (
          box.width >= 2 &&
          box.height >= 2 &&
          element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        );
      };
      const enabled = (element: Element): boolean =>
        !(element as HTMLButtonElement).disabled &&
        element.getAttribute('aria-disabled') !== 'true' &&
        element.closest('[inert], fieldset:disabled') === null;
      const selectorOf = (element: Element): string => {
        const testid = element.getAttribute('data-testid');
        if (testid) return `[data-testid="${CSS.escape(testid)}"]`;
        const tag = element.tagName.toLowerCase();
        if (tag === 'input') {
          const type = element.getAttribute('type');
          return type ? `input[type="${CSS.escape(type)}"]` : 'input:not([type])';
        }
        if ((element as HTMLElement).isContentEditable) return '[contenteditable="true"]';
        if (tag !== 'button' && element.getAttribute('role') === 'button') return '[role="button"]';
        return tag;
      };
      const targetOf = (rootName: string, root: Element, element: Element) => {
        const selector = selectorOf(element);
        const label =
          element.getAttribute('data-testid') ??
          element.getAttribute('aria-label') ??
          (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
        return {
          root: rootName as 'board' | 'composer',
          selector,
          nth: [...root.querySelectorAll(selector)].indexOf(element),
          label: label || selector,
        };
      };
      const commitOf = (rootName: string, root: Element, field: Element) => {
        const form = field.closest('form');
        let button: Element | null =
          form?.querySelector('button[type="submit"], button:not([type])') ?? null;
        for (let scope = field.parentElement, up = 0; !button && scope && up < 3; up += 1) {
          button = scope.querySelector(
            'button[data-testid$="-save"], button[data-testid$="-add"], button[data-testid$="send-button"]',
          );
          scope = scope.parentElement;
        }
        if (!button || !root.contains(button) || !visible(button)) return;
        return targetOf(rootName, root, button);
      };
      const choiceOf = (rootName: string, root: Element, field: Element) => {
        let scope: Element | null = field.closest('form') ?? field.parentElement;
        let select: HTMLSelectElement | null = null;
        for (let up = 0; scope && up < 4 && select === null; up += 1) {
          for (const candidate of scope.querySelectorAll('select')) {
            const element = candidate as HTMLSelectElement;
            if (
              visible(element) &&
              enabled(element) &&
              element.value === '' &&
              element.options.length > 1
            ) {
              select = element;
              break;
            }
          }
          scope = scope.parentElement;
        }
        if (!select) return;
        const index = [...select.options].findIndex(
          (option) => option.value !== '' && !option.disabled,
        );
        if (index < 0) return;
        return { target: targetOf(rootName, root, select), index };
      };
      const out: Candidate[] = [];
      for (const [rootName, selector] of Object.entries(roots)) {
        const root = document.querySelector(selector);
        if (!root) continue;
        for (const element of root.querySelectorAll(INTERACTIVE)) {
          if (!visible(element) || element.closest('a')) continue;
          const testid = element.getAttribute('data-testid') ?? '';
          if (DENY.test(testid)) continue;
          const tag = element.tagName.toLowerCase();
          const type = (element.getAttribute('type') ?? '').toLowerCase();
          // A marker card is the harness's protected note: its face and the strip under it
          // (its own edit/tear controls moved there by the Face Rule) are never a random
          // gesture's target, so the owner cannot tear down the note the run is tracking.
          const face = ((): Element | null => {
            const own = element.closest('.sticky-note, .note-face');
            if (own !== null) return own;
            const strip = element.closest('.note-strip');
            if (strip === null) return null;
            let scope = strip.parentElement;
            for (let up = 0; scope !== null && up < 2; up += 1, scope = scope.parentElement) {
              const found = scope.querySelector('.sticky-note, .note-face');
              if (found !== null) return found;
            }
            return null;
          })();
          if (
            face !== null &&
            markers.some((marker) => (face.textContent ?? '').includes(marker))
          ) {
            continue;
          }
          const fieldValue =
            element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
              ? element.value
              : (element as HTMLElement).isContentEditable
                ? (element.textContent ?? '')
                : '';
          if (fieldValue.includes('KEEP ')) continue;
          const target = targetOf(rootName, root, element);
          if (testid === 'drawing-page' || tag === 'canvas') {
            out.push({ kind: 'draw', target });
            continue;
          }
          const pressable = tag === 'button' || element.getAttribute('role') === 'button';
          if (DRAGGABLE.test(testid)) out.push({ kind: 'drag', target });
          if (!enabled(element)) continue;
          if (
            tag === 'textarea' ||
            (element as HTMLElement).isContentEditable ||
            (tag === 'input' && ['', 'text', 'search', 'email', 'url', 'tel'].includes(type))
          ) {
            const commit = commitOf(rootName, root, element);
            const composer = element.getAttribute('data-note-composer');
            const choice = choiceOf(rootName, root, element);
            out.push({
              kind: 'fill',
              target,
              ...(commit ? { commit } : {}),
              ...(composer !== null && composer !== '' ? { composer } : {}),
              ...(choice ? { choice } : {}),
            });
          } else if (tag === 'input' && type === 'number') {
            out.push({ kind: 'number', target });
          } else if (tag === 'input' && type === 'range') {
            const input = element as HTMLInputElement;
            out.push({
              kind: 'range',
              target,
              min: Number(input.min || 0),
              max: Number(input.max || 100),
              step: Number(input.step || 1) || 1,
            });
          } else if (tag === 'input' && ['date', 'time', 'datetime-local'].includes(type)) {
            out.push({ kind: 'date', target, inputType: type });
          } else if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
            out.push({ kind: 'click', target });
          } else if (tag === 'select') {
            out.push({
              kind: 'select',
              target,
              options: (element as HTMLSelectElement).options.length,
            });
          } else if (pressable) {
            out.push({ kind: 'click', target });
          }
        }
      }
      return out;
    },
    { roots: ROOTS, markers },
  );
}

/** How long a builder interaction may wait before the harness calls it a failure. */
const BUILDER_MS = 10_000;

const WEIGHTS: Record<Kind, number> = {
  fill: 5,
  number: 1,
  range: 1,
  date: 1,
  click: 4,
  select: 1,
  drag: 1,
  draw: 2,
};

/** How long a random gesture may wait for its element before it is given up. */
const GESTURE_MS = 2_000;
/** How long the room may take to show a move, a sync or a rejoin. */
const ROOM_MS = 20_000;

/** An invariant the string broke: what a regression test for this case would assert. */
export class InvariantError extends Error {
  override name = 'InvariantError';
}

// --- The string the room runs --------------------------------------------------------------

interface PlanArtifact {
  readonly id: string;
  readonly kind: string;
  readonly scope: string;
  readonly carry?: string;
  readonly writer?: 'facilitator' | 'role';
  readonly readOnly?: boolean;
}

interface PlanStep {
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

interface Plan {
  readonly id: string;
  readonly title: string;
  readonly steps: readonly PlanStep[];
}

interface Entry {
  readonly structureId: string;
  readonly run?: string;
}

interface StringFileShape {
  readonly string: { readonly title: string; readonly steps: readonly Entry[] };
  readonly structures: readonly Plan[];
}

/** The steps the engine may pass over for a roster: widening, unclaimed rotation, extra station. */
function skippable(step: PlanStep): boolean {
  return (
    step.skipWhenWhole === true ||
    step.roles?.pick === 'rotate' ||
    step.grouping.kind === 'stations'
  );
}

/** The plan the shipped library has for a structure, in the shape the walker compares against. */
function libraryPlan(structureId: string): Plan | undefined {
  const structure = findStructure(structureId);
  if (!structure) return undefined;
  return summarizeStructure(structure);
}

/** The join name field and the wire schema cap a display name at 64 characters. */
const DISPLAY_NAME_MAX = 64;

/** The display name the room actually holds: trimmed and capped as the join form caps it. */
function displayNameOf(name: string): string {
  return name.trim().slice(0, DISPLAY_NAME_MAX);
}

// --- One run -------------------------------------------------------------------------------

interface Seat {
  readonly persona: Persona;
  page?: Page;
  context?: BrowserContext;
  logs: string[];
  /** Log lines already checked for uncaught errors. */
  checked: number;
}

/** One protected note a person posted, with the structure it must persist through. */
interface Marker {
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

type CardContext = 'placed' | 'column' | 'flow';

type NoteCheck =
  'persistence' | 'size-own' | 'size-others' | 'content' | 'card-contract' | 'coverage';

type FailureCheck = NoteCheck | VisualCheck | 'navigation/other';

interface StepVisit {
  readonly sx: number;
  readonly title: string;
  readonly participantNotes: boolean;
}

interface StructureCoverage {
  markersPosted: number;
  readonly markerSteps: string[];
  readonly reached: Map<number, StepVisit>;
  statesObserved: number;
}

/** One collected invariant failure of a structure sweep, as written to sweep/<id>.json. */
interface SweepFailure {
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
interface MarkerObservation {
  readonly page: Page;
  readonly load: number;
  readonly structureIndex: number;
  readonly surface: string;
  readonly width: number;
  readonly height: number;
  readonly context: CardContext;
}

/** What one card showed for the "one card, one note" contract. */
interface CardContract {
  readonly nestedCard: boolean;
  readonly otherMarkers: readonly string[];
}

/** What one page showed for a marker card at one observation. */
interface CardInfo {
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

interface CardInspection {
  readonly info: CardInfo;
  readonly contract: CardContract;
  readonly image?: Buffer;
}

interface TimelineEntry extends CardInfo {
  readonly at: string;
  readonly step: string | null;
  readonly round: number | null;
  readonly viewer: string;
  readonly viewerWho: number;
  readonly image: string;
}

interface MarkerTimeline {
  readonly marker: Marker;
  readonly slug: string;
  readonly entries: TimelineEntry[];
  readonly images: Map<string, Buffer>;
}

/** A surface root's data-testid inside the board; generic when none matches. */
const SURFACE_SELECTOR =
  ':is(.surface, .template-surface, .drawing-surface, .placement-surface, .spec-sieve, .mill, .value-chain-map, .score-board, .side-boards-surface, .grid-board, .chain-ladder, .spot, .troika, .topic-queue)';

function slugOf(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'marker'
  );
}

/** The one error a sweep throws after collecting every note failure it saw. */
class CollectedInvariantError extends InvariantError {
  override name = 'InvariantError';
}

/** A deterministic seed from a structure id, so a sweep's text is stable across runs. */
function seedOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

interface ShotRow {
  readonly seq: number;
  readonly at: string;
  readonly caption: string;
  readonly files: { readonly who: number; readonly file: string }[];
}

export type FuzzMode =
  | { readonly kind: 'random'; readonly seed: number }
  | { readonly kind: 'replay'; readonly label: string; readonly fuzzCase: FuzzCase }
  /** One shipped structure, deterministic, no random gestures: the note-persistence sweep. */
  | { readonly kind: 'structure'; readonly structureId: string };

export async function runFuzz(
  browser: Browser,
  testInfo: TestInfo,
  mode: FuzzMode,
  settings: FuzzSettings = settingsFromEnv(),
): Promise<void> {
  // The per-structure sweep walks without random gestures, reloads, joins or change-next.
  const effective =
    mode.kind === 'structure'
      ? { ...settings, maxGestures: 0, reloadChance: 0, joinChance: 0, changeNextChance: 0 }
      : settings;
  const run = new Run(browser, testInfo, mode, effective);
  try {
    await run.play();
  } catch (error) {
    await run.fail(error);
    throw error;
  } finally {
    await run.close();
  }
}

class Run {
  readonly #browser: Browser;
  readonly #testInfo: TestInfo;
  readonly #settings: FuzzSettings;
  readonly #rng: Rng;
  readonly #seed: number;
  readonly #replay: readonly Action[] | undefined;
  #cursor = 0;
  readonly #out: string;
  readonly #seats: Seat[];
  readonly #actions: Action[] = [];
  #builder: string[] = [];
  #stringFile = '';
  #entries: readonly Entry[] = [];
  #plans = new Map<string, Plan>();
  #invite = '';
  /** The host's last settled view, and the structure it was in (summaries do not say). */
  #previous: View | undefined;
  #structure = 0;
  #endedEarly = false;
  #shotSeq = 0;
  readonly #shots: ShotRow[] = [];
  readonly #shot = new Set<string>();
  readonly #notes: string[] = [];
  #gestures = 0;
  #missed = 0;
  #states = 0;
  /** Each present person's current socket id, so a rejoin's new id is still the same person. */
  readonly #peerToWho = new Map<string, number>();
  /** Each person's roster ink, from their name chip, by persona index (stable across reloads). */
  readonly #inks = new Map<number, string>();
  /**
   * Each note card's ink, by note id, with the card's author. A card carries its author's
   * roster ink unless a chosen ink was put on it (InkMenu); that ink belongs to the card and
   * must stay with it, so the walker re-baselines it when its own palette gesture picks one.
   */
  readonly #noteInks = new Map<string, { readonly who: number; readonly color: string }>();
  /** Fuzzer-authored strings (builder title/invitation), stripped before content-sanity scans. */
  readonly #authored: string[] = [];
  /** Visual issues already recorded in this sweep run, keyed for repetition counts. */
  readonly #visualSeen = new Map<string, number>();
  /** Contrast checks skipped because the text sits over a gradient/image. */
  #contrastSkipped = 0;
  /** Failure screenshots already taken in a sweep run, once per check per persona. */
  readonly #failureShots = new Set<string>();
  /** True when the current state's gestures/markers changed the DOM since the last check. */
  #visualDirty = false;
  /** The structure a deterministic sweep builds, when the run is one. */
  readonly #structureId: string | undefined;
  /** Marker notes posted in the running structure, and their last measured card size. */
  readonly #markers: Marker[] = [];
  readonly #observations = new Map<string, MarkerObservation>();
  /** Each persona's page load count: a reload exempts the next size comparison. */
  readonly #loads = new Map<number, number>();
  /** A sweep's collected note failures, and the marker timelines for its card evidence. */
  readonly #failures: SweepFailure[] = [];
  readonly #timelines = new Map<string, MarkerTimeline>();
  readonly #lastInk = new Map<string, string>();
  readonly #timelineFailMarkers = new Set<string>();
  #currentAt = 'start';
  #timelinesPersisted = false;
  /** Sweep coverage: markers posted and the states/steps each structure reached. */
  readonly #coverage = new Map<number, StructureCoverage>();
  /** Which persona took a seat, keyed by `structureIndex:seatKey` (roles and their sameAs steps). */
  readonly #seatTakers = new Map<string, number>();
  /** Consent loop returns taken per `structureIndex:leavingStepId`, bounded by the step's max. */
  readonly #loopPasses = new Map<string, number>();

  constructor(browser: Browser, testInfo: TestInfo, mode: FuzzMode, settings: FuzzSettings) {
    this.#browser = browser;
    this.#testInfo = testInfo;
    this.#settings = settings;
    this.#structureId = mode.kind === 'structure' ? mode.structureId : undefined;
    if (mode.kind === 'random') {
      this.#seed = mode.seed;
      this.#rng = new Rng(mode.seed);
      this.#out = path.join(settings.out, String(mode.seed));
      this.#seats = this.#randomRoom().map((persona) => ({ persona, logs: [], checked: 0 }));
    } else if (mode.kind === 'replay') {
      if (mode.fuzzCase.version !== 1) throw new Error(`unknown case version in ${mode.label}`);
      this.#seed = mode.fuzzCase.seed;
      this.#rng = new Rng(mode.fuzzCase.seed);
      this.#out = path.join(settings.out, `replay-${mode.label}`);
      this.#seats = mode.fuzzCase.personas.map((persona) => ({ persona, logs: [], checked: 0 }));
      this.#replay = mode.fuzzCase.actions;
      this.#builder = [...mode.fuzzCase.builder];
      // The builder log names the strings the fuzzer authored (title, entry invitations): the
      // content-sanity probe must ignore them in a replay just as the live run did.
      for (const line of mode.fuzzCase.builder) {
        const match = /^(?:title|invitation \d+) (".*")$/.exec(line);
        if (match?.[1] === undefined) continue;
        try {
          const text: unknown = JSON.parse(match[1]);
          if (typeof text === 'string') this.#authored.push(text);
        } catch {
          // A log line that is not a JSON string is not a fuzzer-authored string.
        }
      }
      this.#stringFile = mode.fuzzCase.stringFile;
    } else {
      this.#seed = seedOf(mode.structureId);
      this.#rng = new Rng(this.#seed);
      this.#out = path.join(settings.out, `structure-${mode.structureId}`);
      this.#seats = [
        {
          persona: { name: 'Hosty', device: 'desktop', colorScheme: 'light', late: false },
          logs: [],
          checked: 0,
        },
        {
          persona: { name: 'Ada', device: 'phone', colorScheme: 'dark', late: false },
          logs: [],
          checked: 0,
        },
        {
          persona: { name: 'Ben', device: 'tablet', colorScheme: 'light', late: false },
          logs: [],
          checked: 0,
        },
      ];
    }
    mkdirSync(this.#out, { recursive: true });
  }

  #randomRoom(): Persona[] {
    const rng = this.#rng;
    const device = (host: boolean): DeviceName =>
      rng.weighted<DeviceName>([
        ['desktop', 4],
        ['laptop', 2],
        ['tablet', 2],
        ['phone', host ? 1 : 4],
      ]);
    const scheme = (): 'light' | 'dark' => (rng.chance(0.5) ? 'light' : 'dark');
    const host: Persona = {
      name: 'Hosty',
      device: device(true),
      colorScheme: scheme(),
      late: false,
    };
    const guests = Array.from({ length: rng.int(0, this.#settings.maxGuests) }, () => ({
      name: randomName(rng),
      device: device(false),
      colorScheme: scheme(),
      late: rng.chance(0.25),
    }));
    return [host, ...guests];
  }

  get #host(): Page {
    const page = this.#seats[0]?.page;
    if (!page) throw new Error('the host page is not open');
    return page;
  }

  /** The seats whose people are in the room now. */
  get #present(): { seat: Seat; who: number; page: Page }[] {
    return this.#seats.flatMap((seat, who) => (seat.page ? [{ seat, who, page: seat.page }] : []));
  }

  // --- The session ---------------------------------------------------------------------------

  async play(): Promise<void> {
    const host = this.#seats[0] as Seat;
    host.context = await this.#browser.newContext(this.#contextOptions(host.persona));
    host.page = await host.context.newPage();
    this.#listen(host.page, host.logs);
    await openHostRoom(host.page);

    if (this.#replay) await this.#importString();
    else await this.#buildString();
    this.#readString();

    this.#invite = (await host.page.getByTestId('invite-url').textContent()) ?? '';
    const early = this.#seats.flatMap((seat, who) => (who > 0 && !seat.persona.late ? [who] : []));
    for (const who of early) await this.#knock(who);
    for (const _ of early) {
      await host.page.getByTestId('admit').first().click({ timeout: ROOM_MS });
    }
    for (const who of early) {
      await expect(this.#page(who).getByTestId('own-name')).not.toBeEmpty({ timeout: ROOM_MS });
    }
    await expect(host.page.getByTestId('flow-not-started')).toBeVisible({ timeout: ROOM_MS });
    await host.page.getByTestId('start-session').click({ timeout: ROOM_MS });

    let view = await this.#settle(await this.#awaitStart());
    for (let guard = 0; guard < 400; guard += 1) {
      await this.#playState(view);
      if (view.kind === 'summary' && view.last) break;
      view = await this.#settle(await this.#awaitMove(this.#key(view)));
    }
    if (view.kind !== 'summary' || !view.last) {
      throw new InvariantError(
        `the string never reached its closing summary (at ${signature(view)})`,
      );
    }
    // Everybody ends on the closing summary.
    for (const { who, page } of this.#present) {
      await expect(page.getByTestId('summary-last'), `${this.#name(who)} sees the end`).toBeVisible(
        {
          timeout: ROOM_MS,
        },
      );
    }
    if (this.#replay && this.#cursor < this.#replay.length) {
      throw new InvariantError(
        `replay ended with ${this.#replay.length - this.#cursor} recorded actions left (next at ${this.#replay[this.#cursor]?.at})`,
      );
    }
    if (this.#structureId !== undefined) this.#checkCoverage();
    if (this.#structureId !== undefined && this.#failures.length > 0) {
      throw new CollectedInvariantError(
        [
          `structure sweep ${this.#structureId}: ${this.#failures.length} invariant failure(s)`,
          ...this.#failures.map(
            (failure) =>
              `  [${failure.check}] at ${failure.at}: ${failure.message}${failure.count !== undefined && failure.count > 1 ? ` (×${failure.count})` : ''}`,
          ),
        ].join('\n'),
      );
    }
    if (this.#structureId !== undefined) this.#writeSweep('passed', []);
    if (this.#structureId !== undefined || this.#settings.shots) this.#persistTimelines();
    this.#report('passed');
  }

  /** The room after Start: the first step of the first structure. */
  async #awaitStart(): Promise<View> {
    let view: View = { kind: 'waiting', alarms: [] };
    await expect
      .poll(async () => (view = await readView(this.#host)).kind, {
        message: 'the session starts on a step',
        timeout: ROOM_MS,
      })
      .toBe('step');
    return view;
  }

  /** The state key every action at this state is recorded under. */
  #key(view: View): string {
    if (view.kind === 'step') return `${view.si}.${view.sx + 1}.${view.round}`;
    if (view.kind === 'summary') return `${this.#structure}.summary`;
    return view.kind;
  }

  // --- One state -----------------------------------------------------------------------------

  async #playState(view: View): Promise<void> {
    const at = this.#key(view);
    this.#currentAt = at;
    this.#states += 1;
    if (this.#replay) {
      for (;;) {
        const action = this.#replay[this.#cursor];
        if (!action || action.at !== at) break;
        this.#cursor += 1;
        if (action.kind === 'advance') {
          await this.#checkVisualIfDirty(view);
          await this.#shoot(at);
          await this.#do({ ...action });
          // A held Next is followed by the gestures that cleared it, under the same state.
          return;
        }
        await this.#do({ ...action });
      }
      if (view.kind === 'summary' && view.last) {
        await this.#checkVisualIfDirty(view);
        await this.#shoot(at);
        return;
      }
      throw new InvariantError(
        `replay diverged: the room is at ${at} (${signature(view)}) but the next recorded action is at ${this.#replay[this.#cursor]?.at ?? '(none)'}`,
      );
    }

    const rng = this.#rng;
    const closing = view.kind === 'summary' && view.last;
    if (!closing) {
      for (const [who, seat] of this.#seats.entries()) {
        if (seat.persona.late && !seat.page && rng.chance(this.#settings.joinChance)) {
          await this.#do({ at, who, kind: 'join' });
        }
      }
      for (const { who } of this.#present) {
        if (who > 0 && rng.chance(this.#settings.reloadChance)) {
          await this.#do({ at, who, kind: 'reload' });
        }
      }
      if (view.kind === 'step' && this.#structureId === undefined) await this.#facilitate(at);
    }

    if (view.kind === 'step') await this.#postMarkers(view, at);

    const turns = rng.shuffle(
      this.#present.flatMap(({ who }) =>
        Array.from({ length: rng.int(0, this.#settings.maxGestures) }, () => who),
      ),
    );
    for (const who of turns) {
      const gesture = await this.#randomGesture(at, who);
      if (gesture) await this.#do(gesture);
    }
    if (closing) {
      await this.#checkVisualIfDirty(view);
      await this.#shoot(at);
      return;
    }
    if (view.kind === 'summary') {
      if (this.#settings.changeNextChance > 0 && rng.chance(this.#settings.changeNextChance)) {
        const replaced = this.#entries[this.#structure]?.structureId;
        const choices = STRUCTURES.map((structure) => structure.id).filter((id) => id !== replaced);
        const structureId = rng.pick(choices);
        await this.#do({ at, who: 0, kind: 'change-next', structureId });
      }
      await this.#checkVisualIfDirty(view);
      await this.#shoot(at);
      await this.#do({ at, who: 0, kind: 'advance', via: 'next-structure' });
      return;
    }
    await this.#checkVisualIfDirty(view);
    await this.#shoot(at);
    await this.#advanceStep(at);
  }

  /** The facilitator's own gestures: the timer, and releasing what a step holds. */
  async #facilitate(at: string): Promise<void> {
    const rng = this.#rng;
    const page = this.#host;
    if (rng.chance(0.3)) {
      if (await page.getByTestId('start-timer').isVisible()) {
        await this.#do({ at, who: 0, kind: 'timer', control: 'start-timer' });
      } else if (await page.getByTestId('time-left').isVisible()) {
        // Open the popover to see what it offers this step (pause or resume, adjust, end).
        await page.getByTestId('time-left').click({ timeout: ROOM_MS });
        const offered = await page
          .locator('#timer-popover button[data-testid]:enabled')
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute('data-testid') ?? ''),
          );
        if (offered.length === 0) await page.keyboard.press('Escape');
        else {
          const control = rng.pick(offered);
          const value =
            control === 'set-time'
              ? rng.pick(['0:30', '1:00', '10:00', '0:00', '99:99', '5', '-1:00', 'abc', ''])
              : undefined;
          await this.#do({
            at,
            who: 0,
            kind: 'timer',
            control,
            ...(value === undefined ? {} : { value }),
          });
        }
      }
    }
    const releases = await page.locator('[data-testid^="release-wall-"]:enabled').count();
    if (releases > 0 && rng.chance(0.6)) {
      await this.#do({ at, who: 0, kind: 'release', nth: rng.int(0, releases - 1) });
    }
  }

  // --- Marker notes -------------------------------------------------------------------------

  /** The plan step the current view is on. */
  #stepPlan(view: Extract<View, { kind: 'step' }>): PlanStep | undefined {
    const plan = this.#plans.get(this.#entries[view.si - 1]?.structureId ?? '');
    return plan?.steps[view.sx];
  }

  /** The participant-scoped notes artifacts the current step declares and can take words. */
  #noteArtifacts(view: Extract<View, { kind: 'step' }>): readonly PlanArtifact[] {
    return (this.#stepPlan(view)?.artifacts ?? []).filter(
      (artifact) =>
        artifact.kind === 'notes' && artifact.scope === 'participant' && artifact.readOnly !== true,
    );
  }

  /** The key a seat keeps across steps (`sameAs` names the earlier step it shares). */
  #seatKey(view: Extract<View, { kind: 'step' }>): string {
    const step = this.#stepPlan(view);
    return `${view.si}:${step?.roles?.sameAs ?? step?.id ?? view.title}`;
  }

  /** True when this persona took the current step's seat (or its `sameAs` seat). */
  #holdsSeat(view: Extract<View, { kind: 'step' }>, who: number): boolean {
    return this.#seatTakers.get(this.#seatKey(view)) === who;
  }

  /**
   * Whether `who` could write `artifact` here. A facilitator-only card is the facilitator's
   * (persona 0 is the host); a role-only card needs the role holder or seat, and an enabled
   * composer or an open seat is checked when posting.
   */
  #artifactWritableFor(
    artifact: PlanArtifact,
    who: number,
    view: Extract<View, { kind: 'step' }>,
  ): boolean {
    if (artifact.readOnly === true) return false;
    if (artifact.writer === 'facilitator') return who === 0;
    if (artifact.writer === 'role') {
      return this.#holdsSeat(view, who) || this.#stepPlan(view)?.roles !== undefined;
    }
    return true;
  }

  /** Whether this persona can write at least one of the step's participant notes. */
  #personaCanWriteNote(view: Extract<View, { kind: 'step' }>, who: number): boolean {
    return this.#noteArtifacts(view).some((artifact) =>
      this.#artifactWritableFor(artifact, who, view),
    );
  }

  /** Whether any present person can write a participant note in this step. */
  #stepWritableBySomeone(view: Extract<View, { kind: 'step' }>): boolean {
    const notes = this.#noteArtifacts(view);
    if (notes.length === 0 || this.#present.length === 0) return false;
    return notes.some((artifact) =>
      this.#present.some(({ who }) => this.#artifactWritableFor(artifact, who, view)),
    );
  }

  /**
   * A framing card the facilitator writes (purpose, worst result, challenge, statement) is
   * not a participant post-it and is not in the summary. When a later step collects an ordinary
   * participant note, post the marker there instead of on the framing card.
   */
  #deferFacilitatorMarker(view: Extract<View, { kind: 'step' }>): boolean {
    const notes = this.#noteArtifacts(view);
    if (notes.length === 0 || notes.some((artifact) => artifact.writer !== 'facilitator')) {
      return false;
    }
    const plan = this.#plans.get(this.#entries[view.si - 1]?.structureId ?? '');
    return (plan?.steps ?? [])
      .slice(view.sx + 1)
      .some((step) =>
        (step.artifacts ?? []).some(
          (artifact) =>
            artifact.kind === 'notes' &&
            artifact.scope === 'participant' &&
            artifact.readOnly !== true &&
            artifact.writer !== 'facilitator',
        ),
      );
  }

  /**
   * A visible, enabled composer (`data-note-composer`) this person sees for the step's
   * participant-scoped notes artifact. An ordinary participant composer is preferred over a
   * facilitator's framing card.
   */
  async #noteComposer(
    page: Page,
    view: Extract<View, { kind: 'step' }>,
    who: number,
  ): Promise<{ readonly input: Locator; readonly candidate: Candidate } | undefined> {
    const notes = this.#noteArtifacts(view).filter((artifact) =>
      this.#artifactWritableFor(artifact, who, view),
    );
    if (notes.length === 0) return undefined;
    const ids = new Set(notes.map((artifact) => artifact.id));
    const ordinary = new Set(
      notes.filter((artifact) => artifact.writer !== 'facilitator').map((artifact) => artifact.id),
    );
    const candidates = await enumerate(page, this.#liveMarkers()).catch(() => []);
    const composers = candidates.filter(
      (candidate) =>
        candidate.kind === 'fill' &&
        candidate.composer !== undefined &&
        ids.has(candidate.composer),
    );
    const chosen =
      composers.find((candidate) => ordinary.has(candidate.composer ?? '')) ?? composers[0];
    if (!chosen) return undefined;
    const input = this.#locate(page, chosen.target);
    if (
      !(await input.isVisible().catch(() => false)) ||
      !(await input.isEnabled().catch(() => false))
    ) {
      return undefined;
    }
    return { input, candidate: chosen };
  }

  /** The marker texts live in the running structure (expired markers do not protect cards). */
  #liveMarkers(): string[] {
    return this.#markers
      .filter((marker) => marker.structureIndex === this.#structure)
      .map((marker) => marker.text);
  }

  #coverageFor(structureIndex: number): StructureCoverage {
    let coverage = this.#coverage.get(structureIndex);
    if (!coverage) {
      coverage = { markersPosted: 0, markerSteps: [], reached: new Map(), statesObserved: 0 };
      this.#coverage.set(structureIndex, coverage);
    }
    return coverage;
  }

  #checkCoverage(): void {
    if (this.#structureId === undefined) return;
    for (const [, coverage] of this.#coverage) {
      if (coverage.markersPosted > 0) continue;
      const steps = [...coverage.reached.values()]
        .filter((step) => step.participantNotes)
        .sort((left, right) => left.sx - right.sx)
        .map((step) => `${step.sx + 1} “${step.title}”`);
      if (steps.length === 0) continue;
      this.#noteFailure(
        'coverage',
        this.#currentAt,
        null,
        `no note was posted in ${this.#structureId}; composer never available at steps ${steps.join(', ')}`,
      );
    }
  }

  /** Post one marker note for every present person who lacks one in this structure. */
  async #postMarkers(view: Extract<View, { kind: 'step' }>, at: string): Promise<void> {
    if (this.#deferFacilitatorMarker(view)) return;
    for (const { who, page } of this.#present) {
      if (this.#markers.some((marker) => marker.structureIndex === view.si && marker.who === who)) {
        continue;
      }
      if (!this.#personaCanWriteNote(view, who)) continue;
      let composer = await this.#noteComposer(page, view, who);
      if (!composer) {
        const seat = await this.#takeSeatTarget(page);
        if (seat) {
          await this.#do({ at, who, kind: 'click', target: seat });
          this.#seatTakers.set(this.#seatKey(view), who);
          composer = await this.#waitForNoteComposer(page, view, who);
        }
      }
      if (!composer) {
        const reveal = await this.#revealComposerTarget(page);
        if (reveal) {
          await this.#do({ at, who, kind: 'click', target: reveal });
          composer = await this.#waitForNoteComposer(page, view, who);
        }
      }
      if (!composer) continue;
      if (composer.candidate.choice) {
        const { target, index } = composer.candidate.choice;
        await this.#do({ at, who, kind: 'select', target, index });
        composer = await this.#noteComposer(page, view, who);
        if (!composer) continue;
      }
      const letters = Array.from({ length: 4 }, () =>
        String.fromCharCode(65 + this.#rng.int(0, 25)),
      ).join('');
      const text = `KEEP ${view.si}-${who} ${letters}`;
      await this.#do({ at, who, kind: 'mark', text });
    }
  }

  async #takeSeatTarget(page: Page): Promise<Target | undefined> {
    const candidates = await enumerate(page, this.#liveMarkers()).catch(() => []);
    return candidates.find(
      (candidate) =>
        candidate.kind === 'click' && candidate.target.selector === '[data-testid="take-seat"]',
    )?.target;
  }

  /** A button that opens a composer (an attach/add composer under a card). */
  async #revealComposerTarget(page: Page): Promise<Target | undefined> {
    const reveals = new Set([
      '[data-testid="first-step-add"]',
      '[data-testid="feedback-add"]',
      '[data-testid="commit-open"]',
      '[data-testid="chain-why"]',
    ]);
    const candidates = await enumerate(page, this.#liveMarkers()).catch(() => []);
    return candidates.find(
      (candidate) => candidate.kind === 'click' && reveals.has(candidate.target.selector),
    )?.target;
  }

  async #waitForNoteComposer(
    page: Page,
    view: Extract<View, { kind: 'step' }>,
    who: number,
  ): Promise<{ readonly input: Locator; readonly candidate: Candidate } | undefined> {
    const deadline = Date.now() + ROOM_MS;
    for (;;) {
      const composer = await this.#noteComposer(page, view, who);
      if (composer) return composer;
      if (Date.now() > deadline) return undefined;
      await page.waitForTimeout(150);
    }
  }

  /** Record a note-invariant failure (or throw outside a collecting structure sweep). */
  #noteFailure(
    check: NoteCheck,
    at: string,
    who: number | null,
    message: string,
    markerText?: string,
    context?: { readonly from?: MarkerObservation | null; readonly to?: CardInfo | null },
  ): void {
    const from = context?.from ?? null;
    const to = context?.to ?? null;
    this.#failures.push({
      at,
      check,
      who,
      message,
      fromSurface: from?.surface ?? null,
      toSurface: to?.surface ?? null,
      fromContext: from?.context ?? null,
      toContext: to?.context ?? null,
      dw: from !== null && to !== null ? to.width - from.width : null,
      dh: from !== null && to !== null ? to.height - from.height : null,
      page: this.#personaLabel(who),
    });
    if (this.#structureId !== undefined) {
      if (
        markerText !== undefined &&
        (check === 'size-own' ||
          check === 'size-others' ||
          check === 'content' ||
          check === 'card-contract')
      ) {
        this.#timelineFailMarkers.add(markerText);
      }
      return;
    }
    throw new InvariantError(message);
  }

  /** A page/persona label for failure evidence. */
  #personaLabel(who: number | null): string | null {
    if (who === null) return null;
    const persona = this.#seats[who]?.persona;
    if (!persona) return null;
    return who === 0
      ? `${persona.name} (facilitator, ${persona.device}, ${persona.colorScheme})`
      : `${persona.name} (${persona.device}, ${persona.colorScheme})`;
  }

  /** Record one visual-check failure: collect in a sweep (deduplicating repeats) or throw. */
  #recordVisualFailure(check: VisualCheck, at: string, who: number, issue: VisualIssue): boolean {
    const page = this.#personaLabel(who);
    const message = `${page ?? this.#name(who)}: ${issue.detail}${issue.selector ? ` [${issue.selector}${issue.text ? ` “${issue.text}”` : ''}]` : ''}`;
    if (this.#structureId !== undefined) {
      const key = `${check}\u0000${who}\u0000${issue.selector}\u0000${issue.text}\u0000${issue.detail}`;
      const seen = this.#visualSeen.get(key);
      if (seen !== undefined) {
        const existing = this.#failures[seen];
        if (existing) {
          this.#failures[seen] = { ...existing, count: (existing.count ?? 1) + 1 };
        }
        return false;
      }
      this.#visualSeen.set(key, this.#failures.length);
      this.#failures.push({
        at,
        check,
        who,
        message,
        fromSurface: null,
        toSurface: null,
        fromContext: null,
        toContext: null,
        dw: null,
        dh: null,
        page,
        selector: issue.selector,
        text: issue.text,
        rects: issue.rects,
        count: 1,
      });
      return true;
    }
    this.#failures.push({
      at,
      check,
      who,
      message,
      fromSurface: null,
      toSurface: null,
      fromContext: null,
      toContext: null,
      dw: null,
      dh: null,
      page,
      selector: issue.selector,
      text: issue.text,
      rects: issue.rects,
      count: 1,
    });
    throw new InvariantError(message);
  }

  /** Fuzzer-authored strings, so hostile test text is not mistaken for an app bug. */
  #ignoreText(): string[] {
    const texts = new Set<string>();
    for (const marker of this.#markers) texts.add(marker.text);
    for (const authored of this.#authored) texts.add(authored);
    for (const seat of this.#seats) {
      texts.add(seat.persona.name);
      texts.add(displayNameOf(seat.persona.name));
    }
    for (const action of this.#actions) {
      if (action.kind === 'fill' || action.kind === 'mark') texts.add(action.text);
    }
    return [...texts].filter((text) => text.length >= 3);
  }

  /**
   * Every visual invariant this state must pass, on every present page: one in-page probe for
   * the DOM families, then the sandboxed board frames' Archivo measurement.
   */
  async #checkVisual(view: View, afterAdvance: boolean): Promise<void> {
    const at = this.#key(view);
    for (const { who, page } of this.#present) {
      const persona = this.#seats[who]?.persona;
      let result;
      try {
        result = await page.evaluate(visualProbe, {
          phone: persona?.device === 'phone',
          step: view.kind === 'step',
          staleDrafts: afterAdvance,
          ignoreText: this.#ignoreText(),
        });
      } catch (error) {
        throw new InvariantError(
          `visual probe failed on ${this.#name(who)} at ${at}: ${firstLine(error)}`,
        );
      }
      this.#contrastSkipped += result.contrastSkipped;
      const fresh: VisualCheck[] = [];
      for (const issue of result.issues) {
        if (this.#recordVisualFailure(issue.check, at, who, issue)) fresh.push(issue.check);
      }
      if (result.iframeBoards > 0) {
        for (const issue of await this.#checkBoardFonts(page)) {
          if (this.#recordVisualFailure(issue.check, at, who, issue)) fresh.push(issue.check);
        }
      }
      if (this.#structureId !== undefined && fresh.length > 0) {
        for (const check of new Set(fresh)) {
          const key = `${check}\u0000${who}`;
          if (this.#failureShots.has(key)) continue;
          this.#failureShots.add(key);
          try {
            await page.screenshot({
              path: path.join(this.#out, `failure-${check}-p${who}.png`),
              animations: 'disabled',
            });
          } catch {
            // The page went away; the run's final failure screenshot still exists.
          }
        }
      }
    }
  }

  /** Every board iframe must render Archivo, not a fallback sans. */
  async #checkBoardFonts(page: Page): Promise<VisualIssue[]> {
    const out: VisualIssue[] = [];
    const frames = page.frames().filter((frame) => frame !== page.mainFrame());
    if (frames.length === 0) return out;
    const reference = 'Archivo board label 0123456789';
    const parent = await page.evaluate(async (text) => {
      await document.fonts.ready;
      const faces = [...document.fonts].filter(
        (face) => face.family.replace(/['"]/g, '') === 'Archivo',
      );
      const loaded =
        faces.length === 0
          ? document.fonts.check('16px Archivo')
          : faces.some((face) => face.status === 'loaded');
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      let archivo: number | null = null;
      if (context) {
        context.font = '16px sans-serif';
        context.font = '16px Archivo';
        archivo = context.measureText(text).width;
      }
      return { loaded, archivo };
    }, reference);
    if (!parent.loaded || parent.archivo === null) return out;
    for (const frame of frames) {
      let info: { family: string; width: number | null; text: string } | null;
      try {
        info = await frame.evaluate(async (text) => {
          // The frame's @font-face loads when its text first uses it; measure after it settles.
          await document.fonts.ready;
          const svg = document.querySelector('svg');
          const label = svg?.querySelector('text') ?? null;
          if (!label) return null;
          const family = getComputedStyle(label).fontFamily;
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          let width: number | null = null;
          if (context) {
            context.font = '16px sans-serif';
            context.font = `16px ${family}`;
            width = context.measureText(text).width;
          }
          return {
            family,
            width,
            text: (label.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
          };
        }, reference);
      } catch {
        continue;
      }
      if (!info || info.width === null) continue;
      const asks = /archivo/i.test(info.family);
      const matches = Math.abs(info.width - parent.archivo) <= 0.5;
      if (asks && matches) continue;
      let rects: IssueRect[] = [];
      try {
        const box = await (
          await frame.frameElement()
        ).evaluate((element) => {
          const rect = (element as Element).getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });
        if (box.width > 0 && box.height > 0) rects = [box];
      } catch {
        // A detached frame has no box; the message still names the board.
      }
      out.push({
        check: 'content-sanity',
        selector: 'iframe[data-testid="svg-board-frame"]',
        text: info.text,
        rects,
        detail: `board iframe does not render Archivo: measured ${info.width.toFixed(1)}px for “${reference}” in ${info.family} vs ${parent.archivo.toFixed(1)}px in Archivo on the page`,
      });
    }
    return out;
  }

  async #postMarker(action: Extract<Action, { kind: 'mark' }>): Promise<void> {
    const view = this.#previous;
    if (!view || view.kind !== 'step') {
      throw new InvariantError(`a marker note was posted outside a step at ${action.at}`);
    }
    const page = this.#page(action.who);
    const composer = await this.#noteComposer(page, view, action.who);
    if (!composer) {
      this.#noteFailure(
        'persistence',
        action.at,
        action.who,
        `a posted note never showed: ${this.#name(action.who)} had no note composer at ${action.at}`,
        action.text,
      );
      return;
    }
    const framing =
      this.#noteArtifacts(view).find((artifact) => artifact.id === composer.candidate.composer)
        ?.writer === 'facilitator';
    const { input } = composer;
    let presence: 'card' | 'text' | null;
    try {
      await input.fill(action.text, { timeout: ROOM_MS });
      await input.press('Enter', { timeout: ROOM_MS });
      presence = await this.#waitForPresence(page, action.text, 800);
      if (presence === null) {
        const remaining = await input.inputValue().catch(() => '');
        if (remaining.includes(action.text) && composer.candidate.commit) {
          const button = this.#locate(page, composer.candidate.commit);
          if (
            (await button.isVisible().catch(() => false)) &&
            (await button.isEnabled().catch(() => false))
          ) {
            await button.click({ timeout: ROOM_MS });
          }
        }
      }
    } catch (error) {
      this.#noteFailure(
        'persistence',
        action.at,
        action.who,
        `a posted note never showed: “${action.text}” on ${this.#name(action.who)} at ${action.at} (${firstLine(error)})`,
        action.text,
      );
      return;
    }
    if (presence === null) presence = await this.#waitForPresence(page, action.text, ROOM_MS);
    if (presence === null) {
      this.#noteFailure(
        'persistence',
        action.at,
        action.who,
        `a posted note never showed: “${action.text}” on ${this.#name(action.who)} at ${action.at}`,
        action.text,
      );
      return;
    }
    const entry = this.#entries[view.si - 1];
    this.#markers.push({
      text: action.text,
      structureIndex: view.si,
      structureId: entry?.structureId ?? view.structure,
      structureTitle: view.structure,
      who: action.who,
      ...(framing ? { framing: true } : {}),
      ...(presence === 'text' && !framing ? { loose: true } : {}),
    });
    if (this.#structureId !== undefined) {
      const coverage = this.#coverageFor(view.si);
      coverage.markersPosted += 1;
      coverage.markerSteps.push(`${action.at} ${view.title}`);
    }
    await this.#checkMarkers(view);
  }

  async #waitForPresence(
    page: Page,
    text: string,
    timeout = ROOM_MS,
  ): Promise<'card' | 'text' | null> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const presence = await page.evaluate((marker) => {
        const cardText = (card: HTMLElement): string => {
          const parts: string[] = [];
          const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (!parent || parent.closest('select, option, textarea, input, script, style')) {
              continue;
            }
            parts.push(node.textContent ?? '');
          }
          return parts.join(' ').replace(/\s+/g, ' ').trim();
        };
        if (
          [...document.querySelectorAll<HTMLElement>('.sticky-note, .note-face')].some(
            (card) => cardText(card).includes(marker) && card.checkVisibility(),
          )
        ) {
          return 'card' as const;
        }
        const board = document.querySelector<HTMLElement>('main.stage-board');
        if (board === null || !board.checkVisibility()) return null;
        const leaf = [...board.querySelectorAll<HTMLElement>('*')].some(
          (element) =>
            element.children.length === 0 &&
            (element.textContent ?? '').replace(/\s+/g, ' ').includes(marker) &&
            element.checkVisibility(),
        );
        return leaf ? ('text' as const) : null;
      }, text);
      if (presence !== null) return presence;
      if (Date.now() > deadline) return null;
      await page.waitForTimeout(150);
    }
  }

  /** Where a marker was expected, in words that name the structure, step, round and person. */
  #markerWhere(marker: Marker, view: View): string {
    if (view.kind === 'step') {
      return `structure “${view.structure}” (${marker.structureId}), step ${view.sx + 1} “${view.title}”, round ${view.round}/${view.rounds}`;
    }
    if (view.kind === 'summary') {
      return `structure “${view.title}” (${marker.structureId}), summary`;
    }
    return `structure “${marker.structureTitle}” (${marker.structureId})`;
  }

  /** The author labels a card may show on a viewer's page. */
  #authorLabels(marker: Marker, viewerWho: number): Set<string> {
    const name = displayNameOf(this.#seats[marker.who]?.persona.name ?? '');
    const labels = new Set<string>();
    if (name !== '') {
      labels.add(name);
      labels.add(`${name} (guest)`);
    }
    if (viewerWho === marker.who) labels.add('You');
    return labels;
  }

  /** Read the visible card for a marker on a step, with a screenshot of its box. */
  async #inspectStepCard(
    page: Page,
    text: string,
    markers: readonly string[],
  ): Promise<CardInspection | undefined> {
    const handle = await page.evaluateHandle(
      ({ marker, markers, surfaceSelector }) => {
        const cardText = (card: HTMLElement): string => {
          const parts: string[] = [];
          const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (!parent || parent.closest('select, option, textarea, input, script, style')) {
              continue;
            }
            parts.push(node.textContent ?? '');
          }
          return parts.join(' ').replace(/\s+/g, ' ').trim();
        };
        const all = [...document.querySelectorAll<HTMLElement>('.sticky-note, .note-face')];
        const matching = all
          .filter((element) => cardText(element).includes(marker))
          .filter((element) => !all.some((other) => other !== element && element.contains(other)));
        const card = matching.find((element) => element.checkVisibility());
        if (!card) return null;
        const authorEl = card.querySelector<HTMLElement>('.note-author');
        const placed = card.classList.contains('placed') || card.closest('.placed') !== null;
        const column = card.closest('[data-column]') !== null;
        const board = document.querySelector<HTMLElement>('main.stage-board');
        const surfaceEl = board?.querySelector<HTMLElement>(surfaceSelector) ?? null;
        const textValue = cardText(card);
        const contract = (() => {
          let nestedCard = false;
          const otherMarkers = new Set<string>();
          for (const element of all) {
            const value = cardText(element);
            if (!value.includes(marker)) continue;
            if (element.querySelector('.sticky-note, .note-face') !== null) nestedCard = true;
            for (const other of markers) {
              if (other !== marker && value.includes(other)) otherMarkers.add(other);
            }
          }
          return { nestedCard, otherMarkers: [...otherMarkers] };
        })();
        return {
          element: card,
          surface: surfaceEl?.getAttribute('data-testid') ?? 'generic',
          width: card.offsetWidth,
          height: card.offsetHeight,
          context: placed ? ('placed' as const) : column ? ('column' as const) : ('flow' as const),
          ink: getComputedStyle(card).backgroundColor,
          blind: card.matches('[data-blind]') || card.closest('[data-blind]') !== null,
          text: textValue,
          author: authorEl ? (authorEl.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
          nestedCard: contract.nestedCard,
          otherMarkers: contract.otherMarkers,
        };
      },
      { marker: text, markers, surfaceSelector: SURFACE_SELECTOR },
    );
    if (await handle.evaluate((value) => value === null)) {
      await handle.dispose();
      return undefined;
    }
    const inspection = await handle.evaluate((value) =>
      value === null
        ? null
        : {
            info: {
              surface: value.surface,
              width: value.width,
              height: value.height,
              context: value.context,
              ink: value.ink,
              blind: value.blind,
              text: value.text,
              author: value.author,
            },
            contract: {
              nestedCard: value.nestedCard,
              otherMarkers: value.otherMarkers,
            },
          },
    );
    const cardHandle = await handle.evaluateHandle((value) =>
      value === null ? null : value.element,
    );
    const element = cardHandle.asElement();
    let image: Buffer | undefined;
    if (element) {
      try {
        image = await element.screenshot({ type: 'png', timeout: GESTURE_MS });
      } catch {
        // A card that detached or hid between measure and shot has no image.
      }
    }
    await cardHandle.dispose();
    await handle.dispose();
    if (!inspection) return undefined;
    return image ? { ...inspection, image } : inspection;
  }

  /** Read the summary card containing a marker, and the rendered one for measurement. */
  async #inspectSummaryCard(
    page: Page,
    text: string,
    markers: readonly string[],
  ): Promise<{
    textFound: boolean;
    any: CardInspection | null;
    rendered?: CardInspection;
  }> {
    const handle = await page.evaluateHandle(
      ({ marker, markers }) => {
        const summary = document.querySelector<HTMLElement>('[data-testid="summary-screen"]');
        if (!summary) return { textFound: false, any: null, rendered: null };
        const textFound = (summary.textContent ?? '').includes(marker);
        if (!textFound) return { textFound: false, any: null, rendered: null };
        const cardText = (card: HTMLElement): string => {
          const parts: string[] = [];
          const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            if (!parent || parent.closest('select, option, textarea, input, script, style')) {
              continue;
            }
            parts.push(node.textContent ?? '');
          }
          return parts.join(' ').replace(/\s+/g, ' ').trim();
        };
        const all = [...summary.querySelectorAll<HTMLElement>('.sticky-note, .note-face')];
        const matching = all
          .filter((element) => cardText(element).includes(marker))
          .filter((element) => !all.some((other) => other !== element && element.contains(other)));
        const inspect = (card: HTMLElement) => {
          const authorEl = card.querySelector<HTMLElement>('.note-author');
          const placed = card.classList.contains('placed') || card.closest('.placed') !== null;
          const column = card.closest('[data-column]') !== null;
          const textValue = cardText(card);
          const contract = (() => {
            let nestedCard = false;
            const otherMarkers = new Set<string>();
            for (const element of all) {
              const value = cardText(element);
              if (!value.includes(marker)) continue;
              if (element.querySelector('.sticky-note, .note-face') !== null) nestedCard = true;
              for (const other of markers) {
                if (other !== marker && value.includes(other)) otherMarkers.add(other);
              }
            }
            return { nestedCard, otherMarkers: [...otherMarkers] };
          })();
          return {
            element: card,
            width: card.offsetWidth,
            height: card.offsetHeight,
            context: placed
              ? ('placed' as const)
              : column
                ? ('column' as const)
                : ('flow' as const),
            ink: getComputedStyle(card).backgroundColor,
            blind: card.matches('[data-blind]') || card.closest('[data-blind]') !== null,
            text: textValue,
            author: authorEl ? (authorEl.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
            nestedCard: contract.nestedCard,
            otherMarkers: contract.otherMarkers,
          };
        };
        // A derived card (a composed sentence, a tally) can quote a note's text without being
        // that note's card; the note's own card carries its author line.
        const withAuthor = matching.filter((card) => {
          const authorEl = card.querySelector<HTMLElement>('.note-author');
          return authorEl !== null && (authorEl.textContent ?? '').trim() !== '';
        });
        const anyCard = withAuthor[0] ?? matching[0];
        // A card folded in a closed <details> keeps a layout box in Chromium but is not shown.
        const renderedCard =
          withAuthor.find((card) => card.offsetWidth > 0 && card.checkVisibility()) ??
          (withAuthor.length === 0
            ? matching.find((card) => card.offsetWidth > 0 && card.checkVisibility())
            : undefined);
        return {
          textFound: true,
          any: anyCard ? inspect(anyCard) : null,
          rendered: renderedCard ? inspect(renderedCard) : null,
        };
      },
      { marker: text, markers },
    );
    const data = await handle.evaluate((value) => {
      const strip = (
        card: {
          width: number;
          height: number;
          context: CardContext;
          ink: string;
          blind: boolean;
          text: string;
          author: string | null;
          nestedCard: boolean;
          otherMarkers: readonly string[];
        } | null,
      ): { info: CardInfo; contract: CardContract } | null =>
        card === null
          ? null
          : {
              info: {
                surface: 'summary',
                width: card.width,
                height: card.height,
                context: card.context,
                ink: card.ink,
                blind: card.blind,
                text: card.text,
                author: card.author,
              },
              contract: { nestedCard: card.nestedCard, otherMarkers: card.otherMarkers },
            };
      return {
        textFound: value.textFound,
        any: strip(value.any),
        rendered: strip(value.rendered),
      };
    });
    let rendered: CardInspection | undefined;
    if (data.rendered) {
      const cardHandle = await handle.evaluateHandle((value) =>
        value.rendered ? value.rendered.element : null,
      );
      const element = cardHandle.asElement();
      let image: Buffer | undefined;
      if (element) {
        try {
          image = await element.screenshot({ type: 'png', timeout: GESTURE_MS });
        } catch {
          // A card that detached between measure and shot has no image.
        }
      }
      await cardHandle.dispose();
      rendered = image ? { ...data.rendered, image } : data.rendered;
    }
    await handle.dispose();
    return rendered
      ? { textFound: data.textFound, any: data.any, rendered }
      : { textFound: data.textFound, any: data.any };
  }

  #previousObservation(marker: Marker, viewerWho: number): MarkerObservation | null {
    return (
      this.#observations.get(`${marker.structureIndex}\u0000${marker.text}\u0000${viewerWho}`) ??
      null
    );
  }

  /** Text, ink and author-name content checks for one observed card. */
  #checkCardContent(
    marker: Marker,
    view: View,
    viewerWho: number,
    info: CardInfo,
    at: string,
    summary: boolean,
  ): void {
    const where = this.#markerWhere(marker, view);
    const viewer = this.#name(viewerWho);
    const owner = this.#name(marker.who);
    const previousObservation = this.#previousObservation(marker, viewerWho);
    const context = { from: previousObservation, to: info };
    if (!info.text.includes(marker.text)) {
      this.#noteFailure(
        'content',
        at,
        viewerWho,
        `${where}: ${viewer}'s card text no longer contains ${owner}'s marker “${marker.text}” (saw “${info.text.slice(0, 120)}”)`,
        marker.text,
        context,
      );
    }
    // A blind card (a card being scored) is neutral paper by design, not the author's ink: skip
    // the ink comparison and record nothing, so the summary compares with the last real ink.
    if (!info.blind) {
      const inkKey = `${marker.structureIndex}\u0000${marker.text}\u0000${viewerWho}`;
      const previousInk = this.#lastInk.get(inkKey);
      if (previousInk !== undefined && previousInk !== info.ink) {
        this.#noteFailure(
          'content',
          at,
          viewerWho,
          `${where}: ${owner}'s note “${marker.text}” on ${viewer}'s page changed ink from ${previousInk} to ${info.ink}`,
          marker.text,
          context,
        );
      }
      this.#lastInk.set(inkKey, info.ink);
    }
    const allowed = this.#authorLabels(marker, viewerWho);
    if (info.author !== null) {
      if (!allowed.has(info.author)) {
        this.#noteFailure(
          'content',
          at,
          viewerWho,
          `${where}: ${owner}'s note “${marker.text}” on ${viewer}'s page shows author “${info.author}”, expected ${[...allowed].map((label) => `“${label}”`).join(' or ')}`,
          marker.text,
          context,
        );
      }
    } else if (summary) {
      this.#noteFailure(
        'content',
        at,
        viewerWho,
        `${where}: ${owner}'s summary card for “${marker.text}” shows no author name`,
        marker.text,
        context,
      );
    }
  }

  /** The "one card, one note" contract: one marker per card, no card inside a card. */
  #checkCardContract(
    marker: Marker,
    view: View,
    viewerWho: number,
    info: CardInfo,
    contract: CardContract,
    at: string,
  ): void {
    const where = this.#markerWhere(marker, view);
    const viewer = this.#name(viewerWho);
    const owner = this.#name(marker.who);
    const context = { from: this.#previousObservation(marker, viewerWho), to: info };
    if (contract.nestedCard) {
      this.#noteFailure(
        'card-contract',
        at,
        viewerWho,
        `${where}: ${owner}'s marker “${marker.text}” card on ${viewer}'s page contains another .sticky-note/.note-face`,
        marker.text,
        context,
      );
    }
    if (contract.otherMarkers.length > 0) {
      this.#noteFailure(
        'card-contract',
        at,
        viewerWho,
        `${where}: ${owner}'s marker “${marker.text}” card on ${viewer}'s page also contains ${contract.otherMarkers.map((other) => `“${other}”`).join(', ')}`,
        marker.text,
        context,
      );
    }
  }

  #observeSize(
    marker: Marker,
    view: View,
    viewerWho: number,
    page: Page,
    size: CardInfo,
    at: string,
  ): void {
    const key = `${marker.structureIndex}\u0000${marker.text}\u0000${viewerWho}`;
    const load = this.#loads.get(viewerWho) ?? 0;
    const current: MarkerObservation = {
      page,
      load,
      structureIndex: marker.structureIndex,
      surface: size.surface,
      width: size.width,
      height: size.height,
      context: size.context,
    };
    const previous = this.#observations.get(key);
    if (previous) {
      const exempt =
        previous.structureIndex !== current.structureIndex ||
        previous.page !== page ||
        previous.load !== load ||
        previous.context === 'placed' ||
        current.context === 'placed' ||
        (previous.context === 'column' && current.context === 'flow') ||
        (previous.context === 'flow' && current.context === 'column');
      if (
        !exempt &&
        (Math.abs(previous.width - current.width) > 2 ||
          Math.abs(previous.height - current.height) > 2)
      ) {
        const check: NoteCheck = viewerWho === marker.who ? 'size-own' : 'size-others';
        const subject =
          viewerWho === marker.who
            ? `${this.#name(marker.who)}'s`
            : `${this.#name(viewerWho)} viewing ${this.#name(marker.who)}'s`;
        this.#noteFailure(
          check,
          at,
          viewerWho,
          `${this.#markerWhere(marker, view)}: ${subject} note “${marker.text}” changed size from ${previous.width}×${previous.height} (${previous.context}) to ${current.width}×${current.height} (${current.context})`,
          marker.text,
          { from: previous, to: size },
        );
      }
    }
    this.#observations.set(key, current);
  }

  #recordTimeline(
    marker: Marker,
    view: View,
    viewerWho: number,
    info: CardInfo,
    image: Buffer | undefined,
    at: string,
  ): void {
    let timeline = this.#timelines.get(marker.text);
    if (!timeline) {
      timeline = {
        marker,
        slug: slugOf(marker.text),
        entries: [],
        images: new Map(),
      };
      this.#timelines.set(marker.text, timeline);
    }
    const seq = timeline.entries.length + 1;
    const imageName = image ? `${String(seq).padStart(3, '0')}-p${viewerWho}.png` : '';
    if (image && imageName !== '') timeline.images.set(imageName, image);
    timeline.entries.push({
      at,
      step: view.kind === 'step' ? view.title : null,
      round: view.kind === 'step' ? view.round : null,
      viewer: this.#name(viewerWho),
      viewerWho,
      surface: info.surface,
      width: info.width,
      height: info.height,
      context: info.context,
      ink: info.ink,
      blind: info.blind,
      text: info.text,
      author: info.author,
      image: imageName,
    });
  }

  /**
   * Marker notes must stay visible on their owner's page on every later step and round of
   * the structure, appear in its summary, and keep the same shape, size, ink and author for
   * every viewer who sees them.
   */
  async #checkMarkers(view: View): Promise<void> {
    const structureIndex = view.kind === 'step' ? view.si : this.#structure;
    if (structureIndex < 1) return;
    const at = this.#key(view);
    for (const marker of this.#markers) {
      if (marker.structureIndex !== structureIndex) continue;
      if (marker.framing === true || marker.loose === true) continue;
      for (const { who: viewerWho, page } of this.#present) {
        if (view.kind === 'step') {
          const live = this.#liveMarkers();
          const seen = await this.#inspectStepCard(page, marker.text, live);
          if (!seen) {
            if (viewerWho === marker.who) {
              this.#noteFailure(
                'persistence',
                at,
                viewerWho,
                `${this.#markerWhere(marker, view)}: ${this.#name(viewerWho)}'s posted note “${marker.text}” is not visible on their page`,
                marker.text,
                { from: this.#previousObservation(marker, viewerWho) },
              );
            }
            continue;
          }
          this.#checkCardContent(marker, view, viewerWho, seen.info, at, false);
          this.#checkCardContract(marker, view, viewerWho, seen.info, seen.contract, at);
          this.#observeSize(marker, view, viewerWho, page, seen.info, at);
          this.#recordTimeline(marker, view, viewerWho, seen.info, seen.image, at);
          continue;
        }
        if (view.kind === 'summary') {
          const live = this.#liveMarkers();
          const seen = await this.#inspectSummaryCard(page, marker.text, live);
          if (!seen.textFound) {
            if (viewerWho === marker.who) {
              this.#noteFailure(
                'persistence',
                at,
                viewerWho,
                `${this.#markerWhere(marker, view)}: ${this.#name(viewerWho)}'s posted note “${marker.text}” is missing from the summary screen`,
                marker.text,
                { from: this.#previousObservation(marker, viewerWho) },
              );
            }
            continue;
          }
          if (seen.any) {
            this.#checkCardContent(marker, view, viewerWho, seen.any.info, at, true);
            this.#checkCardContract(marker, view, viewerWho, seen.any.info, seen.any.contract, at);
          }
          if (seen.rendered) {
            this.#observeSize(marker, view, viewerWho, page, seen.rendered.info, at);
            this.#recordTimeline(
              marker,
              view,
              viewerWho,
              seen.rendered.info,
              seen.rendered.image,
              at,
            );
          }
        }
      }
    }
  }

  /**
   * Move the room on from a step. Next or Finish, whichever the console offers; when Next is
   * held, the room tries what the hold asks for, and after a few tries the facilitator finishes
   * the structure from the expanded console — which must always work.
   */
  async #advanceStep(at: string): Promise<void> {
    await this.#closeOpenSheets();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const view = await readView(this.#host);
      if (view.kind !== 'step' || !view.hold) {
        const finish = await this.#host.getByTestId('finish-structure').isVisible();
        await this.#do({ at, who: 0, kind: 'advance', via: finish ? 'finish' : 'next' });
        return;
      }
      if (!view.hold.trim()) throw new InvariantError(`Next is held at ${at} without a reason`);
      this.#notes.push(`held at ${at}: ${view.hold}`);
      for (const gesture of await this.#unhold(at, view.hold)) await this.#do(gesture);
      await this.#host.waitForTimeout(300);
    }
    this.#notes.push(`finished the structure early at ${at}: the hold did not clear`);
    await this.#do({ at, who: 0, kind: 'advance', via: 'end-structure' });
  }

  /** Gestures that answer a hold: put up a station card, take one back, or take a seat. */
  async #unhold(at: string, hold: string): Promise<Action[]> {
    const want = /set up a station/i.test(hold)
      ? 'station-input'
      : /take (a|their|\d+)?\s*cards? back/i.test(hold)
        ? 'station-tear'
        : /take (?:a|the|my|their)?\s*seat/i.test(hold) || /someone must take the seat/i.test(hold)
          ? 'take-seat'
          : undefined;
    if (!want) return [];
    const options: Action[] = [];
    for (const { who, page } of this.#present) {
      for (const candidate of await enumerate(page, this.#liveMarkers())) {
        if (candidate.target.selector !== `[data-testid="${want}"]`) continue;
        options.push(
          candidate.kind === 'fill'
            ? {
                at,
                who,
                kind: 'fill',
                target: candidate.target,
                text: randomText(this.#rng, { nonBlank: true, max: 120 }),
                commit: candidate.commit ?? 'enter',
              }
            : { at, who, kind: 'click', target: candidate.target },
        );
      }
    }
    return options.length > 0 ? [this.#rng.pick(options)] : [];
  }

  async #randomGesture(at: string, who: number): Promise<Action | undefined> {
    const rng = this.#rng;
    if (rng.chance(0.04)) return { at, who, kind: 'key', key: 'Escape' };
    const candidates = await enumerate(this.#page(who), this.#liveMarkers()).catch(() => []);
    if (candidates.length === 0) return undefined;
    const chosen = rng.weighted(
      candidates.map((candidate) => [candidate, WEIGHTS[candidate.kind]]),
    );
    const { target } = chosen;
    switch (chosen.kind) {
      case 'fill': {
        const roll = rng.next();
        const commit = chosen.commit && roll < 0.7 ? chosen.commit : roll < 0.9 ? 'enter' : 'none';
        return { at, who, kind: 'fill', target, text: randomText(rng), commit };
      }
      case 'number':
        return {
          at,
          who,
          kind: 'set',
          target,
          value: String(rng.pick([-1, 0, 1, 2, 3, 5, 10, 99, 1_000_000])),
        };
      case 'range': {
        const min = chosen.min ?? 0;
        const steps = Math.max(0, Math.floor(((chosen.max ?? 100) - min) / (chosen.step ?? 1)));
        return {
          at,
          who,
          kind: 'set',
          target,
          value: String(min + rng.int(0, steps) * (chosen.step ?? 1)),
        };
      }
      case 'date': {
        const pad = (value: number) => String(value).padStart(2, '0');
        const date = `${rng.int(2020, 2035)}-${pad(rng.int(1, 12))}-${pad(rng.int(1, 28))}`;
        const time = `${pad(rng.int(0, 23))}:${pad(rng.int(0, 59))}`;
        const value =
          chosen.inputType === 'time'
            ? time
            : chosen.inputType === 'datetime-local'
              ? `${date}T${time}`
              : date;
        return { at, who, kind: 'set', target, value };
      }
      case 'select':
        return {
          at,
          who,
          kind: 'select',
          target,
          index: rng.int(0, Math.max(0, (chosen.options ?? 1) - 1)),
        };
      case 'drag':
        return { at, who, kind: 'drag', target, to: [rng.next(), rng.next()] };
      case 'draw':
        return {
          at,
          who,
          kind: 'draw',
          target,
          points: Array.from({ length: rng.int(2, 6) }, () => [rng.next(), rng.next()] as const),
        };
      case 'click':
        return { at, who, kind: 'click', target };
    }
  }

  // --- Doing things --------------------------------------------------------------------------

  /** Record an action and do it. Random gestures may miss; the room's own moves may not. */
  async #do(action: Action): Promise<void> {
    this.#actions.push(action);
    if (action.kind !== 'advance') this.#visualDirty = true;
    switch (action.kind) {
      case 'advance':
        return this.#advance(action.via);
      case 'change-next':
        return this.#changeNext(action.structureId);
      case 'join':
        return this.#join(action.who);
      case 'reload':
        return this.#reload(action.who);
      case 'mark':
        return this.#postMarker(action);
      default:
        this.#gestures += 1;
        try {
          const marker = action.kind === 'click' ? await this.#markerAtDelete(action) : undefined;
          await this.#gesture(action);
          if (marker !== undefined) await this.#retireMarker(marker);
        } catch (error) {
          this.#missed += 1;
          action.outcome = firstLine(error);
        }
    }
  }

  /** The marker text on the card a delete control would tear, when it belongs to a marker. */
  async #markerAtDelete(action: Extract<Action, { kind: 'click' }>): Promise<string | undefined> {
    const testid = /^\[data-testid="([^"]+)"\]$/.exec(action.target.selector)?.[1];
    if (testid === undefined || !/(^|-)delete$/.test(testid)) return undefined;
    const markers = this.#liveMarkers();
    if (markers.length === 0) return undefined;
    return this.#page(action.who)
      .evaluate(
        ({ root, selector, nth, wanted }) => {
          const control = document.querySelector(root)?.querySelectorAll(selector)[nth];
          const own = control?.closest('.sticky-note, .note-face');
          if (own !== null && own !== undefined) {
            const text = own.textContent ?? '';
            return wanted.find((marker) => text.includes(marker));
          }
          const strip = control?.closest('.note-strip');
          if (strip === null || strip === undefined) return undefined;
          let box = strip.parentElement;
          for (let up = 0; box !== null && up < 2; up += 1, box = box.parentElement) {
            const face = box.querySelector('.sticky-note, .note-face');
            if (face !== null) {
              const text = face.textContent ?? '';
              return wanted.find((marker) => text.includes(marker));
            }
          }
          return undefined;
        },
        {
          root: ROOTS[action.target.root],
          selector: action.target.selector,
          nth: action.target.nth,
          wanted: markers,
        },
      )
      .catch(() => undefined);
  }

  /**
   * The owner set a marker card aside through the room's own control: wait for it to leave
   * every present page, then stop expecting it. A delete that leaves the card elsewhere keeps
   * the marker tracked so the persistence check reports it.
   */
  async #retireMarker(text: string): Promise<void> {
    const stillShown = async (): Promise<boolean> => {
      for (const { page } of this.#present) {
        const found = await page
          .evaluate((marker) => (document.body.textContent ?? '').includes(marker), text)
          .catch(() => false);
        if (found) return true;
      }
      return false;
    };
    const deadline = Date.now() + 2_000;
    while (await stillShown()) {
      if (Date.now() > deadline) return;
      await this.#host.waitForTimeout(100);
    }
    const index = this.#markers.findIndex((marker) => marker.text === text);
    if (index >= 0) {
      this.#markers.splice(index, 1);
      this.#notes.push(`retired ${text} at ${this.#currentAt}: its owner set the card aside`);
    }
  }

  #locate(page: Page, target: Target): Locator {
    return page.locator(ROOTS[target.root]).locator(target.selector).nth(target.nth);
  }

  async #gesture(action: Action): Promise<void> {
    const page = this.#page(action.who);
    const options = { timeout: GESTURE_MS };
    switch (action.kind) {
      case 'fill': {
        const field = this.#locate(page, action.target);
        await field.fill(action.text, options);
        if (action.commit === 'enter') await field.press('Enter', options);
        else if (action.commit !== 'none') {
          const button = this.#locate(page, action.commit);
          if (await button.isEnabled().catch(() => false)) await button.click(options);
        }
        return;
      }
      case 'click': {
        const target = this.#locate(page, action.target);
        const pick = await this.#inkPickAt(target);
        await target.click(options);
        if (pick !== null) this.#rememberPickedInk(pick, action.who);
        return;
      }
      case 'set':
        return this.#locate(page, action.target).fill(action.value, options);
      case 'select':
        await this.#locate(page, action.target).selectOption({ index: action.index }, options);
        return;
      case 'drag': {
        const element = this.#locate(page, action.target);
        await element.scrollIntoViewIfNeeded(options);
        const from = await element.boundingBox(options);
        const board = await page.locator(ROOTS.board).boundingBox(options);
        if (!from || !board) throw new Error('nothing to drag');
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2, { steps: 2 });
        await page.mouse.move(
          board.x + board.width * action.to[0],
          board.y + board.height * action.to[1],
          {
            steps: 8,
          },
        );
        await page.mouse.up();
        return;
      }
      case 'draw': {
        const element = this.#locate(page, action.target);
        await element.scrollIntoViewIfNeeded(options);
        const box = await element.boundingBox(options);
        if (!box) throw new Error('nothing to draw on');
        const [first, ...rest] = action.points;
        if (!first) return;
        await page.mouse.move(box.x + box.width * first[0], box.y + box.height * first[1]);
        await page.mouse.down();
        for (const [x, y] of rest) {
          await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
        }
        await page.mouse.up();
        return;
      }
      case 'key':
        return page.keyboard.press(action.key);
      case 'timer':
        return this.#timer(action.control, action.value);
      case 'release':
        return this.#host
          .locator('[data-testid^="release-wall-"]:enabled')
          .nth(action.nth)
          .click(options);
      default:
        throw new Error(`not a gesture: ${action.kind}`);
    }
  }

  async #timer(control: TimerControl, value: string | undefined): Promise<void> {
    const page = this.#host;
    const options = { timeout: GESTURE_MS };
    if (control === 'start-timer') return page.getByTestId('start-timer').click(options);
    const popover = page.locator('#timer-popover');
    if (!(await popover.isVisible())) await page.getByTestId('time-left').click(options);
    try {
      await expect(popover).toBeVisible(options);
      if (value !== undefined) await page.getByTestId('set-time-input').fill(value, options);
      await page.getByTestId(control).click(options);
    } finally {
      if (await popover.isVisible()) await page.keyboard.press('Escape');
    }
  }

  async #advance(via: AdvanceVia): Promise<void> {
    await this.#closeOpenSheets();
    const page = this.#host;
    switch (via) {
      case 'next':
        await consoleClick(page, 'advance-step');
        break;
      case 'finish':
        await finishStructure(page);
        break;
      case 'end-structure': {
        // The facilitator's way out of any step: the expanded console's "Finish this structure".
        await consoleClick(page, 'end-structure');
        await page.getByTestId('end-structure-confirm').click({ timeout: ROOM_MS });
        this.#endedEarly = true;
        const toggle = page.getByTestId('console-toggle');
        if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) === 'true') {
          await toggle.click({ timeout: ROOM_MS });
        }
        break;
      }
      case 'next-structure':
        await page.getByTestId('next-structure').click({ timeout: ROOM_MS });
        break;
    }
  }

  /**
   * Change the structure a non-closing summary leads into: pick it in the summary's picker,
   * update what the walker expects the string to be from here on, and hold every present page
   * to the summary prompt naming the new structure.
   */
  async #changeNext(structureId: string): Promise<void> {
    await this.#closeOpenSheets();
    const page = this.#host;
    const plan = this.#plans.get(structureId) ?? libraryPlan(structureId);
    if (!plan) throw new InvariantError(`the picker chose unknown structure “${structureId}”`);
    if (!this.#entries[this.#structure]) {
      throw new InvariantError(
        `there is no next entry after structure ${this.#structure} to change`,
      );
    }
    await page.getByTestId('change-next').click({ timeout: ROOM_MS });
    await page
      .locator(`[data-testid="change-next-option"][data-structure-id="${structureId}"]:enabled`)
      .click({ timeout: ROOM_MS });
    this.#entries = this.#entries.map((entry, position) =>
      position === this.#structure ? { ...entry, structureId, run: 'full' } : entry,
    );
    this.#plans.set(structureId, plan);
    for (const { who, page: present } of this.#present) {
      await expect(
        present.getByTestId('summary-prompt'),
        `${this.#name(who)} sees the new next structure`,
      ).toContainText(plan.title, { timeout: ROOM_MS });
    }
  }

  async #knock(who: number): Promise<void> {
    const seat = this.#seats[who] as Seat;
    this.#loads.set(who, (this.#loads.get(who) ?? 0) + 1);
    const context = await this.#browser.newContext(this.#contextOptions(seat.persona));
    const page = await context.newPage();
    const logs: string[] = [];
    this.#listen(page, logs);
    await page.goto(this.#invite, { timeout: ROOM_MS });
    await page.getByTestId('display-name').fill(seat.persona.name, { timeout: ROOM_MS });
    await page.getByTestId('start-button').click({ timeout: ROOM_MS });
    await expect(page.getByTestId('lobby-wait')).toBeVisible({ timeout: ROOM_MS });
    seat.page = page;
    seat.context = context;
    seat.logs = logs;
    seat.checked = 0;
  }

  /** A guest knocks mid-session; the facilitator admits them from the lobby sheet. */
  async #join(who: number): Promise<void> {
    await this.#knock(who);
    const host = this.#host;
    const lobby = (await host.getByTestId('lobby-list').isVisible())
      ? host
      : await openSheet(host, 'lobby');
    await lobby.getByTestId('admit').first().click({ timeout: ROOM_MS });
    if (lobby !== host) await closeSheet(host);
    await expect(
      this.#page(who).getByTestId('own-name'),
      `${this.#name(who)} is admitted`,
    ).not.toBeEmpty({
      timeout: ROOM_MS,
    });
    await this.#sync(who, await readView(host));
  }

  /** A guest's tab reloads: they come back as themselves, to the same place. */
  async #reload(who: number): Promise<void> {
    const page = this.#page(who);
    this.#loads.set(who, (this.#loads.get(who) ?? 0) + 1);
    await page.reload({ timeout: ROOM_MS });
    await expect(
      page.getByTestId('own-name'),
      `${this.#name(who)} rejoins after a reload`,
    ).not.toBeEmpty({
      timeout: ROOM_MS,
    });
    const hostView = await readView(this.#host);
    await this.#sync(who, hostView);
    await this.#checkInvariants(hostView);
  }

  // --- What must hold ------------------------------------------------------------------------

  /** Wait until the host's page leaves `from`; a hold that appears instead is reported back. */
  async #awaitMove(from: string): Promise<View> {
    const deadline = Date.now() + ROOM_MS;
    for (;;) {
      const view = await readView(this.#host);
      if (view.kind !== 'waiting' && this.#key(view) !== from) return view;
      if (Date.now() > deadline) {
        const last = this.#actions.at(-1);
        throw new InvariantError(
          `the room did not move on from ${from} (${signature(view)}) after ${last?.kind === 'advance' ? `“${last.via}”` : 'the last action'}${view.kind === 'step' && view.hold ? `; held: ${view.hold}` : ''}${view.kind === 'step' && view.refusal ? `; refused: ${view.refusal}` : ''}`,
        );
      }
      await this.#host.waitForTimeout(150);
    }
  }

  /** Check a state the room reached, then remember it. */
  async #settle(view: View): Promise<View> {
    this.#currentAt = this.#key(view);
    this.#checkTransition(this.#previous, view);
    if (view.kind === 'step') this.#structure = view.si;
    if (view.kind !== 'summary') this.#endedEarly = false;
    this.#previous = view;
    if (this.#structureId !== undefined) {
      const structureIndex = view.kind === 'step' ? view.si : this.#structure;
      if (structureIndex >= 1) {
        const coverage = this.#coverageFor(structureIndex);
        coverage.statesObserved += 1;
        if (view.kind === 'step' && !coverage.reached.has(view.sx)) {
          coverage.reached.set(view.sx, {
            sx: view.sx,
            title: view.title,
            participantNotes: this.#stepWritableBySomeone(view),
          });
        }
      }
    }
    for (const { who, page } of this.#present) {
      const own = who === 0 ? view : await readView(page);
      if (own.alarms.length > 0) {
        throw new InvariantError(`${this.#name(who)} shows ${own.alarms.join('; ')}`);
      }
      if (who > 0) await this.#sync(who, view);
    }
    await this.#checkInvariants(view, { afterAdvance: true });
    this.#uncaught();
    if (view.kind === 'step' && view.refusal)
      this.#notes.push(`refusal at ${this.#key(view)}: ${view.refusal}`);
    return view;
  }

  /** The checks every settled state must pass, on every page in the room. */
  async #checkInvariants(view: View, options?: { afterAdvance?: boolean }): Promise<void> {
    const at = this.#key(view);
    await this.#observeInks(at);
    await this.#checkComposerLabels(at);
    await this.#checkMarkers(view);
    if (view.kind === 'summary') await this.#checkSummaryParity(at);
    await this.#checkVisual(view, options?.afterAdvance === true);
    this.#visualDirty = false;
  }

  /**
   * A click on an ink swatch: the note card it recolours (if any) and the swatch's colour.
   * The walker's own palette gesture changes that card's ink, so the card is re-baselined.
   */
  #inkPickAt(
    target: Locator,
  ): Promise<{ readonly noteId: string; readonly owner: string; readonly color: string } | null> {
    return target
      .evaluate((element) => {
        const swatch = element.closest<HTMLElement>('.ink-swatch');
        if (swatch === null) return null;
        const card = swatch.closest<HTMLElement>('.sticky-note, .note-face');
        const noteId = card?.getAttribute('data-note-id') ?? card?.getAttribute('data-note') ?? '';
        if (card === null || noteId === '') return null;
        return {
          noteId,
          owner: card.getAttribute('data-owner') ?? '',
          color: getComputedStyle(swatch).backgroundColor,
        };
      })
      .catch(() => null);
  }

  #rememberPickedInk(
    pick: { readonly noteId: string; readonly owner: string; readonly color: string },
    who: number,
  ): void {
    this.#noteInks.set(pick.noteId, {
      who: this.#peerToWho.get(pick.owner) ?? who,
      color: pick.color,
    });
  }

  /**
   * Record each person's roster ink (from their name chip) and each note's own ink (from its
   * card) and fail if either changes, including across a rejoin after a reload. A note's chosen
   * ink is tracked per card, not as the author's roster ink.
   */
  async #observeInks(at: string): Promise<void> {
    for (const { who, page } of this.#present) {
      const peer = (
        await page
          .getByTestId('own-peer-id')
          .textContent()
          .catch(() => '')
      )?.trim();
      if (peer) this.#peerToWho.set(peer, who);
    }
    for (const { page } of this.#present) {
      const sightings = await page.evaluate(() => {
        const chips: { owner: string; color: string }[] = [];
        const cards: { owner: string; noteId: string; color: string }[] = [];
        for (const element of document.querySelectorAll<HTMLElement>('[data-ink-owner]')) {
          const owner = element.dataset['inkOwner'] ?? '';
          const color = getComputedStyle(element).backgroundColor;
          if (owner !== '' && color !== '' && color !== 'rgba(0, 0, 0, 0)') {
            chips.push({ owner, color });
          }
        }
        for (const element of document.querySelectorAll<HTMLElement>(
          '[data-testid="note-card"][data-owner]',
        )) {
          // A card scored blind is neutral paper until revealed, not the author's ink.
          if (element.closest('[data-blind]') !== null) continue;
          const owner = element.dataset['owner'] ?? '';
          const noteId =
            element.getAttribute('data-note-id') ?? element.getAttribute('data-note') ?? '';
          const color = getComputedStyle(element).backgroundColor;
          if (owner !== '' && noteId !== '' && color !== '' && color !== 'rgba(0, 0, 0, 0)') {
            cards.push({ owner, noteId, color });
          }
        }
        return { chips, cards };
      });
      for (const { owner, color } of sightings.chips) {
        const who = this.#peerToWho.get(owner);
        if (who === undefined) continue;
        const known = this.#inks.get(who);
        if (known === undefined) this.#inks.set(who, color);
        else if (known !== color) {
          throw new InvariantError(
            `${this.#name(who)}'s ink changed from ${known} to ${color} at ${at}`,
          );
        }
      }
      for (const { owner, noteId, color } of sightings.cards) {
        const known = this.#noteInks.get(noteId);
        if (known === undefined) {
          this.#noteInks.set(noteId, { who: this.#peerToWho.get(owner) ?? 0, color });
        } else if (known.color !== color) {
          throw new InvariantError(
            `${this.#name(known.who)}'s note “${noteId}” changed ink from ${known.color} to ${color} at ${at}`,
          );
        }
      }
    }
  }

  /**
   * Everyone who sees a composer sees it labelled the same for the same thing being written.
   * A role (a Troika client, a presenter) may show a composer others do not have, and a
   * segmented composer lets each person pick which of the step's artifacts they write this
   * time (the placeholder names the chosen artifact), so a field is compared only with the
   * field of the same test id and `data-artifact`. The trailing "Enter to …" hint is left out
   * of the comparison: it is shown only to a fine pointer outside the column view, so a phone
   * legitimately drops it.
   */
  async #checkComposerLabels(at: string): Promise<void> {
    const read = (page: Page): Promise<string[]> =>
      page.evaluate(() => {
        const composerIds = new Set(['note-input', 'artifact-input']);
        return [
          ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
        ]
          .filter((element) => {
            const id = element.getAttribute('data-testid');
            return id !== null && composerIds.has(id) && element.checkVisibility();
          })
          .map((element) => {
            const id = element.getAttribute('data-testid') ?? '';
            const artifact = element.getAttribute('data-artifact') ?? '';
            return `${id}\u0000${artifact}\u0000${element.getAttribute('placeholder') ?? ''}`;
          });
      });
    const byField = (entries: string[]): Map<string, string> =>
      new Map(
        entries.map((entry) => {
          const [id = '', artifact = '', placeholder = ''] = entry.split('\u0000');
          return [`${id}\u0000${artifact}`, placeholder.replace(/\s+Enter to [^…]*$/u, '')];
        }),
      );
    const host = await read(this.#host);
    const hostFields = byField(host);
    for (const { who, page } of this.#present) {
      if (who === 0) continue;
      const got = await read(page);
      const mismatch = [...byField(got)].some(
        ([field, placeholder]) => hostFields.has(field) && hostFields.get(field) !== placeholder,
      );
      if (mismatch) {
        throw new InvariantError(
          `${this.#name(who)} sees composer placeholders [${got.map((entry) => entry.split('\u0000').join(': ')).join(' | ')}] while the facilitator sees [${host.map((entry) => entry.split('\u0000').join(': ')).join(' | ')}] at ${at}`,
        );
      }
    }
  }

  /** Every present person sees the same non-private summary items at a summary state. */
  async #checkSummaryParity(at: string): Promise<void> {
    const read = (page: Page): Promise<string[]> =>
      page.evaluate(() => {
        const items: string[] = [];
        for (const card of document.querySelectorAll<HTMLElement>(
          '[data-testid="summary-artifact"], [data-testid="summary-note-card"]',
        )) {
          if (card.querySelector('[data-testid="summary-private"]') !== null) continue;
          for (const text of card.querySelectorAll<HTMLElement>('[data-testid$="-text"]')) {
            const value = (text.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (value !== '') items.push(value);
          }
        }
        return [...new Set(items)].sort();
      });
    const host = await read(this.#host);
    for (const { who, page } of this.#present) {
      if (who === 0) continue;
      const got = await read(page);
      if (got.join('\u0000') !== host.join('\u0000')) {
        throw new InvariantError(
          `${this.#name(who)} sees summary items [${got.join(' | ')}] while the facilitator sees [${host.join(' | ')}] at ${at}`,
        );
      }
    }
  }

  /** A guest's page shows the same place as the facilitator's. */
  async #sync(who: number, hostView: View): Promise<void> {
    const want = signature(hostView);
    let got = '';
    try {
      await expect
        .poll(async () => (got = signature(await readView(this.#page(who)))), { timeout: ROOM_MS })
        .toBe(want);
    } catch {
      throw new InvariantError(
        `${this.#name(who)} shows ${got} while the facilitator shows ${want}`,
      );
    }
  }

  /** Any uncaught error on any page fails the run, with the page it happened on. */
  #uncaught(): void {
    for (const { seat, who } of this.#present) {
      const fresh = seat.logs.slice(seat.checked);
      seat.checked = seat.logs.length;
      const thrown = fresh.filter((line) => line.startsWith('pageerror'));
      if (thrown.length > 0) {
        throw new InvariantError(`${this.#name(who)} threw: ${thrown.join(' | ')}`);
      }
    }
  }

  /** Check the state again after its markers and gestures changed the page. */
  async #checkVisualIfDirty(view: View): Promise<void> {
    if (!this.#visualDirty) return;
    this.#visualDirty = false;
    await this.#checkVisual(view, false);
  }

  #plan(si: number): { entry: Entry; plan: Plan } {
    const entry = this.#entries[si - 1];
    const plan = entry ? this.#plans.get(entry.structureId) : undefined;
    if (!entry || !plan)
      throw new InvariantError(`the room shows structure ${si}, which the string does not have`);
    return { entry, plan };
  }

  /** The string's order, checked from one settled state to the next. */
  #checkTransition(previous: View | undefined, view: View): void {
    const fail = (why: string): never => {
      throw new InvariantError(
        `${why} — from ${previous ? signature(previous) : 'Start'} to ${signature(view)}`,
      );
    };
    const passed = (plan: Plan, from: number, to: number): void => {
      for (let index = from; index < to; index += 1) {
        const step = plan.steps[index] as PlanStep;
        if (!skippable(step))
          fail(`step ${index + 1} “${step.title}” of ${plan.title} was skipped`);
      }
    };

    if (view.kind === 'step') {
      const { entry, plan } = this.#plan(view.si);
      if (view.structureCount !== this.#entries.length) {
        fail(
          `the room counts ${view.structureCount} structures, the string has ${this.#entries.length}`,
        );
      }
      if (view.structure !== plan.title)
        fail(`the structure is titled “${view.structure}”, not “${plan.title}”`);
      const fullRun = entry.run !== 'next-step';
      if (fullRun) {
        const step = plan.steps[view.sx];
        if (view.stepCount !== plan.steps.length) {
          fail(`${plan.title} counts ${view.stepCount} steps, its plan has ${plan.steps.length}`);
        }
        if (!step) return fail(`${plan.title} has no step ${view.sx + 1}`);
        if (view.title !== step.title)
          fail(`step ${view.sx + 1} is titled “${view.title}”, not “${step.title}”`);
        if (view.rounds !== step.rounds)
          fail(`“${step.title}” runs ${view.rounds} rounds, its plan says ${step.rounds}`);
      }
      if (view.round < 1 || view.round > view.rounds) fail(`round ${view.round} of ${view.rounds}`);

      if (!previous) {
        if (view.si !== 1) fail('the session did not start on the first structure');
        if (view.round !== 1) fail('the session did not start on round 1');
        if (fullRun) passed(plan, 0, view.sx);
        return;
      }
      if (previous.kind === 'summary') {
        if (view.si !== this.#structure + 1)
          fail('the next structure is not the one after the summary');
        if (view.round !== 1) fail('a structure did not start on round 1');
        if (fullRun) passed(plan, 0, view.sx);
        return;
      }
      if (previous.kind !== 'step') return fail('the room reached a step from nowhere');
      if (previous.si !== view.si) fail('the room changed structure without a summary');
      if (!fullRun) return;
      if (view.sx === previous.sx) {
        if (view.round !== previous.round + 1)
          fail(`round ${previous.round} was followed by round ${view.round}`);
        return;
      }
      if (view.sx < previous.sx) {
        // A consent step with a published loop returns the room to its questions/resolve step
        // while a proposal still needs the loop (ADR 0049): that go-back is the rule, not drift.
        const leaving = plan.steps[previous.sx] as PlanStep;
        const loop = leaving.loop;
        const back = plan.steps[view.sx];
        const returnsTo =
          loop?.while === 'consent-unresolved' &&
          previous.round === previous.rounds &&
          view.round === 1 &&
          back !== undefined &&
          (back.id === loop.questions || back.id === loop.resolve);
        if (!returnsTo) fail('the room went back a step');
        const max = loop?.max ?? 3;
        const key = `${view.si}:${leaving.id}`;
        const passes = (this.#loopPasses.get(key) ?? 0) + 1;
        this.#loopPasses.set(key, passes);
        if (passes >= max) {
          fail(`“${leaving.title}” looped back ${passes} times, past its rule's ${max} passes`);
        }
        return;
      }
      if (previous.round !== previous.rounds)
        fail(
          `the room left “${previous.title}” after round ${previous.round} of ${previous.rounds}`,
        );
      if (view.round !== 1) fail('a step did not start on round 1');
      passed(plan, previous.sx + 1, view.sx);
      return;
    }

    if (view.kind === 'summary') {
      if (previous?.kind !== 'step') return fail('a summary came without a structure before it');
      const { plan } = this.#plan(previous.si);
      if (view.title !== plan.title)
        fail(`the summary is for “${view.title}”, not “${plan.title}”`);
      if (view.last !== (previous.si === this.#entries.length)) {
        fail(
          view.last
            ? 'a summary closed the session early'
            : 'the last summary did not close the session',
        );
      }
      const { entry } = this.#plan(previous.si);
      if (!this.#endedEarly && entry.run !== 'next-step') {
        if (previous.sx !== plan.steps.length - 1 || previous.round !== previous.rounds) {
          fail(`${plan.title} ended before its last step`);
        }
      }
      return;
    }
    fail(`the room reached “${view.kind}”`);
  }

  // --- The string ----------------------------------------------------------------------------

  /** A random string, made the way a facilitator makes one: in the builder, before Start. */
  async #buildString(): Promise<void> {
    if (this.#structureId !== undefined) return this.#buildStructureString(this.#structureId);
    const rng = this.#rng;
    const page = this.#host;
    const log = (line: string) => this.#builder.push(line);
    const entries = page.getByTestId('builder-entry');
    const structureOf = async (index: number) =>
      (await entries.nth(index).getAttribute('data-structure')) ?? '?';

    if (rng.chance(0.35)) {
      const templates = page.locator('[data-testid="builder-template"]:enabled:visible');
      const templateCount = await templates.count();
      if (templateCount > 0) {
        const index = rng.int(0, templateCount - 1);
        log(
          `template “${((await templates.nth(index).textContent({ timeout: BUILDER_MS })) ?? '').trim().split('\n')[0]}”`,
        );
        await templates.nth(index).click({ timeout: BUILDER_MS });
      }
    }
    const size = rng.int(1, this.#settings.maxStructures);
    while ((await entries.count()) > size) {
      const removes = entries.locator('[data-testid="builder-remove"]:enabled:visible');
      const removeCount = await removes.count();
      if (removeCount === 0) {
        throw new InvariantError(
          `the builder offered no enabled remove for ${await entries.count()} entries — after: ${this.#builder.join('; ')}`,
        );
      }
      const index = rng.int(0, removeCount - 1);
      log(`remove ${index + 1} (${await structureOf(index)})`);
      await removes.nth(index).click({ timeout: BUILDER_MS });
    }
    let addAttempts = 0;
    while ((await entries.count()) < size && addAttempts < 20) {
      addAttempts += 1;
      // "More" suggestions live in a closed <details> until a person opens it; only visible
      // entries are pickable, so never choose a hidden one.
      const nextPicks = page.locator('[data-testid="builder-next-pick"]:enabled:visible');
      const suggested = await nextPicks.count();
      if (suggested > 0 && rng.chance(0.3)) {
        const pick = nextPicks.nth(rng.int(0, suggested - 1));
        log(`add next ${await pick.getAttribute('data-structure')}`);
        await pick.click({ timeout: BUILDER_MS });
        continue;
      }
      if (!(await page.getByTestId('builder-picker').isVisible())) {
        await page.getByTestId('builder-picker-toggle').click({ timeout: BUILDER_MS });
      }
      const picks = page.locator('[data-testid="builder-pick"]:enabled:visible');
      const pickCount = await picks.count();
      if (pickCount === 0) {
        throw new InvariantError(
          `the builder offered no enabled structure to add — after: ${this.#builder.join('; ')}`,
        );
      }
      const pick = picks.nth(rng.int(0, pickCount - 1));
      log(`add ${await pick.getAttribute('data-structure')}`);
      await pick.click({ timeout: BUILDER_MS });
    }
    if ((await entries.count()) < size) {
      throw new InvariantError(
        `the builder stopped growing at ${await entries.count()} of ${size} entries — after: ${this.#builder.join('; ')}`,
      );
    }
    for (let moves = rng.int(0, 2); moves > 0; moves -= 1) {
      const index = rng.int(0, (await entries.count()) - 1);
      const direction = rng.pick(['builder-move-up', 'builder-move-down']);
      const button = entries.nth(index).getByTestId(direction);
      if ((await button.isVisible()) && (await button.isEnabled())) {
        log(`${direction.replace('builder-', '')} ${index + 1}`);
        await button.click({ timeout: BUILDER_MS });
      }
    }
    const count = await entries.count();
    for (let index = 0; index < count; index += 1) {
      const entry = entries.nth(index);
      if (rng.chance(0.85)) {
        // Short: timers run out inside the step as often as not.
        const scale = rng.pick([250, 300, 400, 500, 750, 1000]);
        log(`duration ${index + 1} ${scale / 10}%`);
        await entry.getByTestId('builder-duration').fill(String(scale), { timeout: BUILDER_MS });
      }
      if (rng.chance(0.3)) {
        const invitation = randomText(rng, { nonBlank: true, max: 200 });
        this.#authored.push(invitation);
        log(`invitation ${index + 1} ${JSON.stringify(invitation)}`);
        await entry
          .getByTestId('builder-entry-invitation')
          .fill(invitation, { timeout: BUILDER_MS });
      }
    }
    if (rng.chance(0.5)) {
      const title = randomText(rng, { nonBlank: true, max: 60 });
      this.#authored.push(title);
      log(`title ${JSON.stringify(title)}`);
      await page.getByTestId('builder-title').fill(title, { timeout: BUILDER_MS });
    }
    const boards = page.locator('[data-testid="builder-board-add"]:enabled');
    const boardCount = await boards.count();
    if (rng.chance(0.3) && boardCount > 0) {
      const board = boards.nth(rng.int(0, boardCount - 1));
      log(
        `side board ${((await board.textContent({ timeout: BUILDER_MS })) ?? '').trim().split('\n')[0]}`,
      );
      await board.click({ timeout: BUILDER_MS });
    }

    const notReady = page.getByTestId('builder-not-ready');
    if (await notReady.isVisible()) {
      throw new InvariantError(
        `the builder made a string that is not ready: ${(await notReady.textContent({ timeout: BUILDER_MS }))?.trim()} — after: ${this.#builder.join('; ')}`,
      );
    }
    await page
      .locator('details', { hasText: 'Export text' })
      .locator('summary')
      .click({ timeout: BUILDER_MS });
    this.#stringFile =
      (await page.getByTestId('builder-export-text').textContent({ timeout: ROOM_MS })) ?? '';
  }

  /** The one-structure string a sweep runs, picked in the builder like a facilitator does. */
  async #buildStructureString(structureId: string): Promise<void> {
    const page = this.#host;
    await page.getByTestId('builder-picker-toggle').click({ timeout: BUILDER_MS });
    await page
      .locator(`[data-testid="builder-pick"]:enabled[data-structure="${structureId}"]`)
      .click({ timeout: BUILDER_MS });
    await expect(
      page.locator(`[data-testid="builder-entry"][data-structure="${structureId}"]`),
    ).toHaveCount(1, { timeout: ROOM_MS });
    this.#builder.push(`pick ${structureId}`);
    const notReady = page.getByTestId('builder-not-ready');
    if (await notReady.isVisible()) {
      throw new InvariantError(
        `the builder made a string that is not ready: ${(await notReady.textContent({ timeout: BUILDER_MS }))?.trim()}`,
      );
    }
    await page
      .locator('details', { hasText: 'Export text' })
      .locator('summary')
      .click({ timeout: BUILDER_MS });
    this.#stringFile =
      (await page.getByTestId('builder-export-text').textContent({ timeout: ROOM_MS })) ?? '';
  }

  /** A replay's string, brought in the way a facilitator brings a saved one: import. */
  async #importString(): Promise<void> {
    const page = this.#host;
    await page.getByTestId('builder-import-input').fill(this.#stringFile, { timeout: BUILDER_MS });
    await page.getByTestId('builder-import').click({ timeout: BUILDER_MS });
    await expect(page.getByTestId('builder-import-error')).toBeHidden({ timeout: ROOM_MS });
    await expect(page.getByTestId('builder-not-ready')).toBeHidden({ timeout: ROOM_MS });
  }

  #readString(): void {
    const file = JSON.parse(this.#stringFile) as StringFileShape;
    this.#entries = file.string.steps;
    this.#plans = new Map(file.structures.map((plan) => [plan.id, plan]));
  }

  // --- Evidence ------------------------------------------------------------------------------

  #contextOptions(persona: Persona): BrowserContextOptions {
    return { ...DEVICES[persona.device], colorScheme: persona.colorScheme };
  }

  #listen(page: Page, logs: string[]): void {
    // Every action waits at most a room sync; a blocked click becomes a reported failure
    // instead of an unbounded wait that eats the whole fuzz run.
    page.setDefaultTimeout(ROOM_MS);
    page.setDefaultNavigationTimeout(ROOM_MS);
    page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  }

  /** Close any sheet/popover a person left open, the way a person would (close or Escape). */
  async #closeOpenSheets(): Promise<void> {
    for (const { page } of this.#present) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const dialogs = page.locator('[role="dialog"]');
        const count = await dialogs.count();
        let open: Locator | null = null;
        for (let index = count - 1; index >= 0; index -= 1) {
          const candidate = dialogs.nth(index);
          if (await candidate.isVisible().catch(() => false)) {
            open = candidate;
            break;
          }
        }
        if (open === null) break;
        const isSheet = await open.evaluate((element) => element.classList.contains('sheet'));
        if (isSheet) {
          const close = open.locator('[data-sheet-close]').first();
          if ((await close.count()) > 0 && (await close.isVisible().catch(() => false))) {
            try {
              await close.click({ timeout: GESTURE_MS });
            } catch {
              await page.keyboard.press('Escape');
            }
          } else {
            await page.keyboard.press('Escape');
          }
        } else {
          await page.keyboard.press('Escape');
        }
        await expect(open)
          .toBeHidden({ timeout: GESTURE_MS })
          .catch(() => undefined);
      }
      const dialogs = page.locator('[role="dialog"]');
      const count = await dialogs.count();
      for (let index = 0; index < count; index += 1) {
        const open = dialogs.nth(index);
        if (await open.isVisible().catch(() => false)) {
          const testId = (await open.getAttribute('data-testid')) ?? 'dialog';
          throw new InvariantError(`a dialog stayed open before moving on: ${testId}`);
        }
      }
    }
  }

  #page(who: number): Page {
    const page = this.#seats[who]?.page;
    if (!page) throw new Error(`${this.#name(who)} is not in the room`);
    return page;
  }

  #name(who: number): string {
    const persona = this.#seats[who]?.persona;
    return who === 0
      ? `the facilitator (${persona?.device})`
      : `guest ${who} “${persona?.name}” (${persona?.device}, ${persona?.colorScheme})`;
  }

  /** Every page at this state, once, when screenshots are on. */
  async #shoot(at: string): Promise<void> {
    if (!this.#settings.shots || this.#shot.has(at)) return;
    this.#shot.add(at);
    this.#shotSeq += 1;
    const caption = signature(await readView(this.#host));
    const files: ShotRow['files'] = [];
    for (const { who, page } of this.#present) {
      const file = `${String(this.#shotSeq).padStart(3, '0')}-${at.replace(/\W+/g, '-')}-p${who}.png`;
      // Marker reads and containment checks may have scrolled the stage; a state's shot is its
      // first view (the per-note crops already captured the cards where they sit).
      await page.evaluate(() => {
        for (const element of document.querySelectorAll<HTMLElement>(
          '.stage-board, .stage-board *, .stage-anchor, .stage-dock',
        )) {
          if (element.scrollTop !== 0) element.scrollTop = 0;
          if (element.scrollLeft !== 0) element.scrollLeft = 0;
        }
        const scrolling = document.scrollingElement as HTMLElement | null;
        if (scrolling) {
          if (scrolling.scrollTop !== 0) scrolling.scrollTop = 0;
          if (scrolling.scrollLeft !== 0) scrolling.scrollLeft = 0;
        }
      });
      await page.screenshot({ path: path.join(this.#out, file), animations: 'disabled' });
      files.push({ who, file });
    }
    this.#shots.push({ seq: this.#shotSeq, at, caption, files });
  }

  #fuzzCase(): FuzzCase {
    return {
      version: 1,
      seed: this.#seed,
      personas: this.#seats.map((seat) => seat.persona),
      builder: this.#builder,
      stringFile: this.#stringFile,
      actions: this.#actions,
    };
  }

  /** Write every marker's cropped card images, timeline.json and timeline.html. */
  #persistTimelines(): void {
    if (this.#timelinesPersisted) return;
    this.#timelinesPersisted = true;
    for (const timeline of this.#timelines.values()) {
      if (timeline.entries.length === 0) continue;
      const dir = path.join(this.#out, 'cards', timeline.slug);
      mkdirSync(dir, { recursive: true });
      for (const [name, buffer] of timeline.images) writeFileSync(path.join(dir, name), buffer);
      writeFileSync(
        path.join(dir, 'timeline.json'),
        `${JSON.stringify(
          {
            marker: timeline.marker.text,
            structureId: timeline.marker.structureId,
            structureTitle: timeline.marker.structureTitle,
            author: this.#seats[timeline.marker.who]?.persona.name ?? '',
            entries: timeline.entries,
          },
          null,
          2,
        )}\n`,
      );
      writeFileSync(path.join(dir, 'timeline.html'), this.#timelineHtml(timeline));
    }
  }

  #timelineHtml(timeline: MarkerTimeline): string {
    const rows = timeline.entries
      .map((entry, index) => {
        const image =
          entry.image === ''
            ? ''
            : `<a href="${escapeHtml(entry.image)}"><img src="${escapeHtml(entry.image)}" loading="lazy" alt="card at ${escapeHtml(entry.at)}"></a>`;
        return `<tr><td>${index + 1}</td><td><code>${escapeHtml(entry.at)}</code></td><td>${entry.step === null ? '—' : escapeHtml(entry.step)}</td><td>${entry.round === null ? '—' : String(entry.round)}</td><td>${escapeHtml(entry.viewer)}</td><td>${escapeHtml(entry.surface)}</td><td>${entry.width}×${entry.height}</td><td>${entry.context}</td><td><code>${escapeHtml(entry.ink)}</code></td><td>${escapeHtml(entry.text)}</td><td>${image}</td></tr>`;
      })
      .join('\n');
    return `<!doctype html><meta charset="utf-8"><title>Card timeline ${escapeHtml(timeline.marker.text)}</title>
<style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px;vertical-align:top;text-align:left}img{max-width:360px;max-height:240px}</style>
<h1>Card timeline — ${escapeHtml(timeline.marker.text)}</h1>
<p><a href="../../index.html">Back to the run</a> · <a href="timeline.json">timeline.json</a> · ${escapeHtml(timeline.marker.structureTitle)} (${escapeHtml(timeline.marker.structureId)})</p>
<table><tr><th>#</th><th>at</th><th>step</th><th>round</th><th>viewer</th><th>surface</th><th>size</th><th>context</th><th>ink</th><th>text</th><th>image</th></tr>
${rows}</table>\n`;
  }

  /** Write one structure sweep's collected result to <out>/sweep/<id>.json. */
  #writeSweep(status: 'passed' | 'failed', failures: readonly SweepFailure[]): void {
    if (this.#structureId === undefined) return;
    const dir = path.join(this.#settings.out, 'sweep');
    mkdirSync(dir, { recursive: true });
    const coverage = this.#coverage.get(1);
    writeFileSync(
      path.join(dir, `${this.#structureId}.json`),
      `${JSON.stringify(
        {
          structureId: this.#structureId,
          status,
          failures,
          markersPosted: coverage?.markersPosted ?? 0,
          markerSteps: coverage?.markerSteps ?? [],
          statesObserved: coverage?.statesObserved ?? 0,
          contrastSkipped: this.#contrastSkipped,
        },
        null,
        2,
      )}\n`,
    );
  }

  #report(status: 'passed' | 'failed', failure?: string): void {
    const fuzzCase = this.#fuzzCase();
    writeFileSync(path.join(this.#out, 'case.json'), `${JSON.stringify(fuzzCase, null, 2)}\n`);
    let titles: string[] = [];
    try {
      titles = this.#entries.map(
        (entry) => this.#plans.get(entry.structureId)?.title ?? entry.structureId,
      );
    } catch {
      // The string was never read.
    }
    const consoleErrors = this.#seats.flatMap((seat, who) =>
      seat.logs
        .filter((line) => line.startsWith('error:'))
        .map((line) => `${this.#name(who)}: ${line}`),
    );
    const report = {
      status,
      seed: this.#seed,
      failure,
      string: titles,
      room: this.#seats.map((seat) => seat.persona),
      states: this.#states,
      gestures: this.#gestures,
      missed: this.#missed,
      notes: this.#notes,
      contrastSkipped: this.#contrastSkipped,
      failures: this.#failures,
      consoleErrors,
    };
    writeFileSync(path.join(this.#out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    const timelines = this.#timelinesPersisted
      ? [...this.#timelines.values()].filter((timeline) => timeline.entries.length > 0)
      : [];
    if (this.#shots.length > 0 || timelines.length > 0) {
      this.#writeIndex(titles, failure, timelines);
    }
    console.log(
      [
        `fuzz ${status}: seed ${this.#seed} · ${titles.join(' → ') || '(no string)'} · ${this.#seats.length === 1 ? 'the facilitator alone' : `${this.#seats.length} people`}`,
        `  ${this.#states} states, ${this.#gestures} gestures (${this.#missed} missed), ${this.#notes.length} notes, ${consoleErrors.length} console errors`,
        `  evidence: ${path.relative(ROOT, this.#out)}/`,
        ...(status === 'failed'
          ? [
              `  rerun the seed:   FUZZ_SEED=${this.#seed} pnpm fuzz`,
              `  replay the case:  FUZZ_CASE=${path.relative(ROOT, path.join(this.#out, 'case.json'))} pnpm fuzz`,
              `  pin it as a test: copy case.json to e2e/fuzz/cases/<what-broke>.json`,
            ]
          : []),
      ].join('\n'),
    );
  }

  /** A contact sheet: one row per state, one column per person. */
  #writeIndex(
    titles: readonly string[],
    failure: string | undefined,
    timelines: readonly MarkerTimeline[],
  ): void {
    const head = this.#seats
      .map(
        (seat, who) =>
          `<th>${escapeHtml(who === 0 ? 'facilitator' : seat.persona.name)}<br><small>${seat.persona.device} · ${seat.persona.colorScheme}</small></th>`,
      )
      .join('');
    const rows = this.#shots
      .map((row) => {
        const cells = this.#seats
          .map((_, who) => {
            const file = row.files.find((shot) => shot.who === who)?.file;
            return `<td>${file ? `<a href="${file}"><img src="${file}" loading="lazy"></a>` : ''}</td>`;
          })
          .join('');
        return `<tr><th><code>${escapeHtml(row.at)}</code><br>${escapeHtml(row.caption)}</th>${cells}</tr>`;
      })
      .join('\n');
    const failed = failure ? `<p class="fail">${escapeHtml(failure)}</p>` : '';
    const timelineLinks = timelines
      .map(
        (timeline) =>
          `<li><a href="cards/${escapeHtml(timeline.slug)}/timeline.html">${escapeHtml(timeline.marker.text)}</a> — ${timeline.entries.length} observation(s) · <a href="cards/${escapeHtml(timeline.slug)}/timeline.json">json</a></li>`,
      )
      .join('\n');
    const timelineBlock = timelineLinks ? `<h2>Card timelines</h2><ul>${timelineLinks}</ul>` : '';
    writeFileSync(
      path.join(this.#out, 'index.html'),
      `<!doctype html><meta charset="utf-8"><title>fuzz ${this.#seed}</title>
<style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px;vertical-align:top;text-align:left}th{max-width:16rem}img{max-height:320px;max-width:360px}.fail{color:#b00;font-weight:600;white-space:pre-wrap}</style>
<h1>Seed ${this.#seed}</h1><p>${escapeHtml(titles.join(' → '))}</p>${failed}${timelineBlock}
<table><tr><th>state</th>${head}</tr>
${rows}</table>\n`,
    );
  }

  /** On failure: every page as it is, the case to replay, and the report. */
  async fail(error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    for (const { who, page } of this.#present) {
      try {
        const body = await page.screenshot({ path: path.join(this.#out, `failure-p${who}.png`) });
        await this.#testInfo.attach(`failure-${this.#name(who)}.png`, {
          body,
          contentType: 'image/png',
        });
      } catch {
        // A closed page has nothing to show.
      }
    }
    if (this.#shots.length > 0) {
      this.#shots.push({
        seq: this.#shotSeq + 1,
        at: 'failure',
        caption: firstLine(error),
        files: this.#present.map(({ who }) => ({ who, file: `failure-p${who}.png` })),
      });
    }
    this.#persistTimelines();
    if (this.#structureId !== undefined) {
      if (!(error instanceof CollectedInvariantError)) {
        this.#failures.push({
          at: this.#currentAt,
          check: 'navigation/other',
          who: null,
          message: firstLine(error),
          fromSurface: null,
          toSurface: null,
          fromContext: null,
          toContext: null,
          dw: null,
          dh: null,
          page: null,
          selector: null,
          text: null,
          rects: null,
        });
      }
      this.#writeSweep('failed', this.#failures);
    }
    for (const markerText of this.#timelineFailMarkers) {
      const timeline = this.#timelines.get(markerText);
      if (!timeline || timeline.entries.length === 0) continue;
      const dir = path.join(this.#out, 'cards', timeline.slug);
      await this.#testInfo.attach(`timeline-${timeline.slug}.html`, {
        path: path.join(dir, 'timeline.html'),
        contentType: 'text/html',
      });
      await this.#testInfo.attach(`timeline-${timeline.slug}.json`, {
        path: path.join(dir, 'timeline.json'),
        contentType: 'application/json',
      });
    }
    this.#report('failed', message);
    await this.#testInfo.attach('case.json', {
      path: path.join(this.#out, 'case.json'),
      contentType: 'application/json',
    });
  }

  async close(): Promise<void> {
    for (const seat of this.#seats) await seat.context?.close().catch(() => undefined);
  }
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char,
  );
}
