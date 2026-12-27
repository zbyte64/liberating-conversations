/**
 * The glyph each scoring criterion draws with (DESIGN.md "Iconography"). A criterion is a
 * quality, so every criterion glyph takes the describing word class; its shape says which
 * quality: a feather for ease, a target for impact, a party popper for fun. A custom criterion
 * matches by its id or label, and an unknown one falls back to a gauge (a measured quality).
 */
import {
  Coins,
  Dumbbell,
  Feather,
  Gauge,
  Gem,
  Hourglass,
  PartyPopper,
  Target,
  TriangleAlert,
} from '@lucide/svelte';
import type { LucideProps } from '@lucide/svelte';
import type { Component } from 'svelte';

import type { IconRole } from '#lib/icon-roles';

/** Each known quality's glyph, matched on a word start in the criterion's id, then its label. */
const CRITERION_GLYPHS: readonly (readonly [RegExp, Component<LucideProps>])[] = [
  [/\b(ease|easy|easi|feasib|simpl)/i, Feather],
  [/\b(impact|effect|benefit)/i, Target],
  [/\b(fun|joy|enjoy|delight)/i, PartyPopper],
  [/\b(value|worth)/i, Gem],
  [/\b(effort|work)/i, Dumbbell],
  [/\b(cost|price|budget)/i, Coins],
  [/\b(risk|danger)/i, TriangleAlert],
  [/\b(urgen|time|speed|fast)/i, Hourglass],
];

/** The glyph of one criterion. */
export function criterionGlyph(criterion: {
  readonly id: string;
  readonly label: string;
}): Component<LucideProps> {
  for (const text of [criterion.id, criterion.label]) {
    const match = CRITERION_GLYPHS.find(([pattern]) => pattern.test(text));
    if (match !== undefined) return match[1];
  }
  return Gauge;
}

/** A criterion is a quality: the describing word class. */
export const CRITERION_ROLE: IconRole = 'describe';

/** A named colour level (the RAG scale): its status hue, its glyph and its word. */
export interface NamedLevelColor {
  /** The status hue it takes: `--color-error`, `--color-warning`, `--color-success`. */
  readonly tone: 'error' | 'warning' | 'success';
  /** The line glyph paired with the hue, so the level never relies on colour alone. */
  readonly glyph: string;
  /** The word people read ("Red", "Amber", "Green"). */
  readonly word: string;
}

/** The three named colour levels, low to high (Red → Amber → Green). */
export const NAMED_LEVEL_COLORS: readonly NamedLevelColor[] = [
  { tone: 'error', glyph: '▼', word: 'Red' },
  { tone: 'warning', glyph: '◆', word: 'Amber' },
  { tone: 'success', glyph: '▲', word: 'Green' },
];

/**
 * The named colour level a level value or display word names ("red", "Red", "Amber"), so a
 * scale's levels take their status hue from their own names; undefined for a numeric level or
 * any word that is not a colour name.
 */
export function namedLevelColor(value: string | number | undefined): NamedLevelColor | undefined {
  if (value === undefined) return undefined;
  const word = String(value).trim().toLowerCase();
  return NAMED_LEVEL_COLORS.find((level) => level.word.toLowerCase() === word);
}

/** The criterion's anchors, low end first ("Hard to do → Easy to do"); empty without any. */
export function criterionAnchors(criterion: {
  readonly low?: string | undefined;
  readonly high?: string | undefined;
}): string {
  const low = criterion.low?.trim() ?? '';
  const high = criterion.high?.trim() ?? '';
  if (low === '' && high === '') return '';
  if (high === '') return `Low: ${low}`;
  if (low === '') return `High: ${high}`;
  return `${low} → ${high}`;
}
