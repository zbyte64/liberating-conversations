/**
 * Gallery feedback: the pin records a reviewer drops on a screen, and the two exports an agent
 * can act on. Pure data and formatting only — no DOM, no storage; the gallery page owns the
 * browser bits.
 *
 * Pins are grouped by structure, then by screen ID (ordered by step, round, then screen ID),
 * then by pin number. A markdown line reads:
 *
 *   - [major] (#1 @ 120,340 → [data-testid="step-title"] "Clarifying questions") The title wraps.
 */
import { findStructure } from '@libcon/structures';

import { parseScreenId } from './screen-id.js';

export type PinSeverity = 'blocker' | 'major' | 'minor' | 'nit';
export type PinTag = 'layout' | 'colour' | 'type' | 'copy' | 'icon' | 'a11y' | 'motion';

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
]);

/** One numbered pin on one screen. Coordinates are CSS pixels in the frame's viewport. */
export interface FeedbackPin {
  readonly id: string;
  readonly screenId: string;
  readonly number: number;
  readonly x: number;
  readonly y: number;
  /** A short CSS selector for the element under the pin, preferring a `data-testid`. */
  readonly selector: string;
  /** The target element's text, trimmed to 80 characters; empty when it has none. */
  readonly text: string;
  readonly comment: string;
  readonly severity: PinSeverity;
  readonly tag?: PinTag;
}

export interface FeedbackScreenGroup {
  readonly screenId: string;
  readonly stepIndex: number;
  readonly round: number;
  readonly pins: readonly FeedbackPin[];
}

export interface FeedbackStructureGroup {
  readonly structureId: string;
  readonly title: string;
  readonly screens: readonly FeedbackScreenGroup[];
}

/** The one-line explanation of the screen ID scheme, shared by markdown and JSON. */
export const SCREEN_ID_SCHEME =
  'Screen IDs are `structureId/step.round/viewer-device-theme`: `step` is the 0-based step ' +
  'index, `round` is 1-based, `viewer` is `facilitator`, `participant` (the first participant ' +
  'persona) or `participant-<personaId>`, `device` is `phone` (390×844), `tablet` (820×1180) ' +
  'or `desktop` (1440×900), and `theme` is `light` or `dark`. Builder screens use ' +
  '`builder/<scenario>/viewer-device-theme`. Pin coordinates are CSS pixels ' +
  "from the frame's top-left; the selector and quoted text identify the element under the pin.";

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

/** One markdown bullet for a pin. */
export function formatPinLine(pin: FeedbackPin): string {
  const selector = escapeSelector(pin.selector);
  const text = escapeQuoted(pin.text);
  const comment = escapeComment(pin.comment);
  const tag = pin.tag === undefined ? '' : ` — tag: ${pin.tag}`;
  return `- [${pin.severity}] (#${pin.number} @ ${pin.x},${pin.y} → ${selector} "${text}") ${comment}${tag}`;
}

/** The feedback markdown an agent reads: scheme first, then structure → screen → pins. */
export function formatFeedbackMarkdown(
  pins: readonly FeedbackPin[],
  options: { readonly date?: string } = {},
): string {
  const date = options.date ?? 'undated';
  const lines: string[] = [`# Gallery feedback — ${date}`, '', SCREEN_ID_SCHEME, ''];
  const groups = groupFeedback(pins);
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
      lines.push(`### \`${screen.screenId}\``, '');
      for (const pin of screen.pins) lines.push(formatPinLine(pin));
      lines.push('');
    }
  }
  return lines.join('\n');
}

/** The JSON export: the same groups and scheme, as a machine-readable document. */
export function feedbackDocument(
  pins: readonly FeedbackPin[],
  options: { readonly date?: string } = {},
): {
  readonly date: string;
  readonly scheme: string;
  readonly groups: readonly {
    readonly structureId: string;
    readonly title: string;
    readonly screens: readonly {
      readonly screenId: string;
      readonly stepIndex: number;
      readonly round: number;
      readonly pins: readonly FeedbackPin[];
    }[];
  }[];
} {
  return {
    date: options.date ?? 'undated',
    scheme: SCREEN_ID_SCHEME,
    groups: groupFeedback(pins).map((group) => ({
      structureId: group.structureId,
      title: group.title,
      screens: group.screens.map((screen) => ({
        screenId: screen.screenId,
        stepIndex: screen.stepIndex,
        round: screen.round,
        pins: screen.pins,
      })),
    })),
  };
}

/** Serialise {@link feedbackDocument} for the `.json` download. */
export function formatFeedbackJson(
  pins: readonly FeedbackPin[],
  options: { readonly date?: string } = {},
): string {
  return `${JSON.stringify(feedbackDocument(pins, options), null, 2)}\n`;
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
