/**
 * Gallery feedback: the pins a reviewer drops on a screen, the review's general notes, and the
 * two exports an agent can act on. Pure data and formatting only — no DOM, no storage; the
 * gallery page owns the browser bits.
 *
 * A pin is either a point pin (a spot on the frame, with the element under it) or a
 * whole-screen pin (a comment on the screen, with no position). Pins are grouped by structure,
 * then by screen ID (ordered by step, round, then screen ID), then by pin number. Each screen
 * names its step, its viewer persona and its frame URL. A markdown pin reads:
 *
 *   - [major] (#1 @ 120,340 → [data-testid="step-title"] "Clarifying questions") The title wraps.
 *     - element 96,322 410×36 · board scrolled 0px of 1800px in an 820px view (980px below)
 *   - [minor] (#2 · whole screen) Too much chrome above the notes. — tag: layout
 */
import { findStructureExample } from '@libcon/examples';
import { findStructure } from '@libcon/structures';

import { exampleFor, viewerPersona } from './frames.js';
import { parseScreenId } from './screen-id.js';

export type PinSeverity = 'blocker' | 'major' | 'minor' | 'nit';
export type PinTag =
  'layout' | 'colour' | 'type' | 'copy' | 'icon' | 'a11y' | 'motion' | 'flow' | 'interaction';

export const PIN_SEVERITIES: readonly PinSeverity[] = Object.freeze([
  'blocker',
  'major',
  'minor',
  'nit',
]);

export const PIN_TAGS: readonly PinTag[] = Object.freeze([
  'layout',
  'colour',
  'type',
  'copy',
  'icon',
  'a11y',
  'motion',
  'flow',
  'interaction',
]);

/** A rectangle in CSS pixels from the frame viewport's top-left. */
export interface PinRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The frame's `.stage-board` scroll position and size when the pin was dropped, in CSS px. */
export interface BoardScroll {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

interface PinBase {
  readonly id: string;
  readonly screenId: string;
  readonly number: number;
  readonly comment: string;
  readonly severity: PinSeverity;
  readonly tag?: PinTag;
  /** Absent on pins stored before the board scroll was recorded, and on boardless screens. */
  readonly board?: BoardScroll;
}

/** A pin on one spot. Coordinates are CSS pixels in the frame's viewport. */
export interface PointPin extends PinBase {
  readonly scope?: never;
  readonly x: number;
  readonly y: number;
  /** A short CSS selector for the element under the pin, preferring a `data-testid`. */
  readonly selector: string;
  /** The target element's text, trimmed to 80 characters; empty when it has none. */
  readonly text: string;
  /** The target element's bounding box; absent on pins stored before it was recorded. */
  readonly rect?: PinRect;
}

/** A comment on the whole screen, with no position. */
export interface ScreenPin extends PinBase {
  readonly scope: 'screen';
}

export type FeedbackPin = PointPin | ScreenPin;

/** Everything one review exports: its pins and the reviewer's general notes. */
export interface FeedbackReview {
  readonly pins: readonly FeedbackPin[];
  /** Prose about the review as a whole; rendered before any screen. */
  readonly notes?: string;
}

export interface FeedbackExportOptions {
  /** `YYYY-MM-DD`; `undated` when absent. */
  readonly date?: string;
  /** The gallery's origin (e.g. `http://localhost:5173`), prefixed to each frame path. */
  readonly origin?: string;
}

/** The persona a screen renders for. */
export interface FeedbackViewer {
  readonly id: string;
  /** The persona's name, or `Builder` for builder screens; the viewer ID when unknown. */
  readonly name: string;
  readonly role: 'facilitator' | 'participant' | 'builder' | 'unknown';
}

export interface FeedbackScreenGroup {
  readonly screenId: string;
  readonly stepIndex: number;
  readonly round: number;
  /** `3 · All — Harvest together` (0-based step index, as in the screen ID); empty if unknown. */
  readonly stepTitle: string;
  readonly viewer: FeedbackViewer;
  /** `/gallery/frame/<screenId>`. */
  readonly framePath: string;
  readonly pins: readonly FeedbackPin[];
}

export interface FeedbackStructureGroup {
  readonly structureId: string;
  readonly title: string;
  readonly screens: readonly FeedbackScreenGroup[];
}

/** The explanation of the screen ID scheme and the pin fields, shared by markdown and JSON. */
export const SCREEN_ID_SCHEME =
  'Screen IDs are `structureId/step.round/viewer-device-theme`: `step` is the 0-based step ' +
  'index, `round` is 1-based, `viewer` is `facilitator`, `participant` (the first participant ' +
  'persona) or `participant-<personaId>`, `device` is `phone` (390×844), `tablet` (820×1180) ' +
  'or `desktop` (1440×900), and `theme` is `light` or `dark`. Builder screens use ' +
  '`builder/<scenario>/viewer-device-theme`. Each screen lists its step title, the persona ' +
  'it renders for, and its frame URL (`/gallery/frame/<screenId>`; add `?variant=stress` for ' +
  "the stress example). Pin coordinates are CSS pixels from the frame viewport's top-left; " +
  'the selector and quoted text identify the element under the pin, and `element` is that ' +
  "element's box (x,y width×height). `board` is the frame's `.stage-board` scroll when the " +
  'pin was dropped: its scrollTop, scrollHeight and clientHeight, so a viewport point sits at ' +
  'board offset y + scrollTop. A `whole screen` pin comments on the screen with no position.';

/** Escape a value placed inside double quotes in the markdown pin line. */
export function escapeQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Keep a comment on the pin's list line by escaping line breaks. */
export function escapeComment(value: string): string {
  return value.trim().replace(/\r\n|\r|\n/g, '\\n');
}

/** Flatten a selector onto one line so it cannot break the markdown list structure. */
export function escapeSelector(value: string): string {
  return value.replace(/\r\n|\r|\n/g, ' ').trim();
}

function sortedPins(pins: readonly FeedbackPin[]): readonly FeedbackPin[] {
  return [...pins].sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
}

/** The 0-based step index and the structure's title for that step, e.g. `3 · All — Harvest`. */
function stepTitleFor(structureId: string, stepIndex: number, round: number): string {
  const title = findStructure(structureId)?.steps[stepIndex]?.title;
  if (title === undefined) return '';
  return round > 1 ? `${stepIndex} · ${title} (round ${round})` : `${stepIndex} · ${title}`;
}

function viewerFor(screenId: string): FeedbackViewer {
  const parsed = parseScreenId(screenId);
  if (parsed === null) return { id: '', name: '', role: 'unknown' };
  if (parsed.kind === 'builder') return { id: parsed.viewer, name: 'Builder', role: 'builder' };
  // Extra participants exist only in the grown examples; run them only for those viewers.
  const persona =
    viewerPersona(parsed.viewer, findStructureExample(parsed.structureId)?.personas ?? []) ??
    viewerPersona(
      parsed.viewer,
      exampleFor(parsed.structureId, 'stress')?.example.personas ?? [],
    ) ??
    viewerPersona(parsed.viewer, exampleFor(parsed.structureId, 'full')?.example.personas ?? []);
  return persona === undefined
    ? { id: parsed.viewer, name: parsed.viewer, role: 'unknown' }
    : { id: parsed.viewer, name: persona.name, role: persona.role };
}

/**
 * Group pins for display and export: structure (by id) → screen (by step, round, then screen
 * ID) → pin (by number).
 */
export function groupFeedback(pins: readonly FeedbackPin[]): readonly FeedbackStructureGroup[] {
  const byStructure = new Map<
    string,
    Map<string, { stepIndex: number; round: number; pins: FeedbackPin[] }>
  >();

  for (const pin of pins) {
    const parsed = parseScreenId(pin.screenId);
    const structureId =
      parsed === null
        ? (pin.screenId.split('/')[0] ?? 'unknown')
        : parsed.kind === 'room'
          ? parsed.structureId
          : `builder/${parsed.scenario}`;
    let screens = byStructure.get(structureId);
    if (screens === undefined) {
      screens = new Map();
      byStructure.set(structureId, screens);
    }
    let screen = screens.get(pin.screenId);
    if (screen === undefined) {
      screen = {
        stepIndex: parsed?.kind === 'room' ? parsed.stepIndex : Number.MAX_SAFE_INTEGER,
        round: parsed?.kind === 'room' ? parsed.round : Number.MAX_SAFE_INTEGER,
        pins: [],
      };
      screens.set(pin.screenId, screen);
    }
    screen.pins.push(pin);
  }

  const groupKeys = [...byStructure.keys()].sort((a, b) => a.localeCompare(b));
  return groupKeys.map((structureId) => {
    const screens = byStructure.get(structureId) ?? new Map();
    const orderedScreens = [...screens.entries()]
      .sort(
        ([aId, a], [bId, b]) =>
          a.stepIndex - b.stepIndex || a.round - b.round || aId.localeCompare(bId),
      )
      .map(([screenId, screen]) => ({
        screenId,
        stepIndex: screen.stepIndex,
        round: screen.round,
        stepTitle: stepTitleFor(structureId, screen.stepIndex, screen.round),
        viewer: viewerFor(screenId),
        framePath: `/gallery/frame/${screenId}`,
        pins: sortedPins(screen.pins),
      }));
    const builderScenarioId = structureId.startsWith('builder/')
      ? structureId.slice('builder/'.length)
      : undefined;
    return {
      structureId,
      title:
        findStructure(structureId)?.title ??
        (builderScenarioId !== undefined ? `Builder: ${builderScenarioId}` : structureId),
      screens: orderedScreens,
    };
  });
}

/** `board scrolled 0px of 1800px in an 820px view (980px below)`, or `board fits` when it does. */
export function describeBoard(board: BoardScroll): string {
  const overflow = board.scrollHeight - board.clientHeight;
  if (overflow <= 0) return `board fits (${board.clientHeight}px view, no scroll)`;
  const below = Math.max(0, overflow - board.scrollTop);
  return (
    `board scrolled ${board.scrollTop}px of ${board.scrollHeight}px in a ` +
    `${board.clientHeight}px view (${below}px below)`
  );
}

/** The pin's context sub-line: element box and board scroll, or null when neither is known. */
function pinContext(pin: FeedbackPin): string | null {
  const parts: string[] = [];
  if (pin.scope !== 'screen' && pin.rect !== undefined) {
    const { x, y, width, height } = pin.rect;
    parts.push(`element ${x},${y} ${width}×${height}`);
  }
  if (pin.board !== undefined) parts.push(describeBoard(pin.board));
  return parts.length === 0 ? null : `  - ${parts.join(' · ')}`;
}

/** One markdown bullet for a pin, plus an indented context line when it has one. */
export function formatPinLine(pin: FeedbackPin): string {
  const comment = escapeComment(pin.comment);
  const tag = pin.tag === undefined ? '' : ` — tag: ${pin.tag}`;
  const where =
    pin.scope === 'screen'
      ? `#${pin.number} · whole screen`
      : `#${pin.number} @ ${pin.x},${pin.y} → ${escapeSelector(pin.selector)} "${escapeQuoted(pin.text)}"`;
  const line = `- [${pin.severity}] (${where}) ${comment}${tag}`;
  const context = pinContext(pin);
  return context === null ? line : `${line}\n${context}`;
}

/** The line under a screen heading: step, viewer persona and frame URL. */
function screenLine(screen: FeedbackScreenGroup, origin: string | undefined): string {
  const parts: string[] = [];
  if (screen.stepTitle !== '') parts.push(`Step ${screen.stepTitle}`);
  if (screen.viewer.name !== '') {
    parts.push(
      screen.viewer.role === 'unknown'
        ? `viewer ${screen.viewer.name}`
        : `viewer ${screen.viewer.name} (${screen.viewer.role})`,
    );
  }
  parts.push(`frame <${origin ?? ''}${screen.framePath}>`);
  return parts.join(' · ');
}

/**
 * The feedback markdown an agent reads: general notes first, then the scheme, then
 * structure → screen → pins.
 */
export function formatFeedbackMarkdown(
  review: FeedbackReview,
  options: FeedbackExportOptions = {},
): string {
  const date = options.date ?? 'undated';
  const lines: string[] = [`# Gallery feedback — ${date}`, ''];
  const notes = review.notes?.trim() ?? '';
  if (notes !== '') lines.push('## General notes', '', notes, '');
  lines.push(SCREEN_ID_SCHEME, '');
  const groups = groupFeedback(review.pins);
  if (groups.length === 0) {
    lines.push('No pins recorded.', '');
    return lines.join('\n');
  }
  for (const group of groups) {
    const title =
      group.title === group.structureId
        ? `\`${group.structureId}\``
        : `${group.title} (\`${group.structureId}\`)`;
    lines.push(`## ${title}`, '');
    for (const screen of group.screens) {
      lines.push(`### \`${screen.screenId}\``, '', screenLine(screen, options.origin), '');
      for (const pin of screen.pins) lines.push(formatPinLine(pin));
      lines.push('');
    }
  }
  return lines.join('\n');
}

export interface FeedbackDocument {
  readonly date: string;
  readonly scheme: string;
  readonly notes: string;
  readonly groups: readonly {
    readonly structureId: string;
    readonly title: string;
    readonly screens: readonly {
      readonly screenId: string;
      readonly stepIndex: number;
      readonly round: number;
      readonly stepTitle: string;
      readonly viewer: FeedbackViewer;
      readonly frameUrl: string;
      readonly pins: readonly FeedbackPin[];
    }[];
  }[];
}

/** The JSON export: the same notes, groups and scheme, as a machine-readable document. */
export function feedbackDocument(
  review: FeedbackReview,
  options: FeedbackExportOptions = {},
): FeedbackDocument {
  return {
    date: options.date ?? 'undated',
    scheme: SCREEN_ID_SCHEME,
    notes: review.notes?.trim() ?? '',
    groups: groupFeedback(review.pins).map((group) => ({
      structureId: group.structureId,
      title: group.title,
      screens: group.screens.map((screen) => ({
        screenId: screen.screenId,
        stepIndex: screen.stepIndex,
        round: screen.round,
        stepTitle: screen.stepTitle,
        viewer: screen.viewer,
        frameUrl: `${options.origin ?? ''}${screen.framePath}`,
        pins: screen.pins,
      })),
    })),
  };
}

/** Serialise {@link feedbackDocument} for the `.json` download. */
export function formatFeedbackJson(
  review: FeedbackReview,
  options: FeedbackExportOptions = {},
): string {
  return `${JSON.stringify(feedbackDocument(review, options), null, 2)}\n`;
}

/** `YYYY-MM-DD` in the browser's local time, for the export file names. */
export function feedbackDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** The next pin number on one screen: one past the highest current pin. */
export function nextPinNumber(pins: readonly FeedbackPin[]): number {
  return pins.reduce((highest, pin) => Math.max(highest, pin.number), 0) + 1;
}
