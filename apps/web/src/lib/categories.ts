/**
 * The category each Liberating Structure belongs to (DESIGN.md, "Category colour"): what the
 * structure does for the group, in seven plain verbs. A category is a hue, a line glyph and a
 * name; the name is written once on a page (label-once), and later uses are the glyph alone
 * with a tooltip and an accessible name, so colour is never the only channel. Category colour
 * belongs to structures and their prompts (the prompt card's border, the builder's string
 * cards, the progress line); a participant's note keeps its author's ink.
 *
 * Names, not components, so the map can be read and tested without compiling Svelte;
 * `CategoryGlyph.svelte` maps each glyph name to its lucide icon. A custom (`x-`) or unknown
 * structure is `other`.
 */

export type CategoryId =
  'connect' | 'ideas' | 'understand' | 'help' | 'decide' | 'act' | 'reflect' | 'other';

export type CategoryGlyphName =
  | 'messages-square'
  | 'sparkles'
  | 'search'
  | 'life-buoy'
  | 'check-check'
  | 'flag'
  | 'sunset'
  | 'shapes';

export interface Category {
  readonly id: CategoryId;
  /** The category's name, written beside its glyph the first time the category appears. */
  readonly name: string;
  /** One line on what structures in this category do, for the builder and screen readers. */
  readonly does: string;
  readonly glyph: CategoryGlyphName;
}

/** The categories in spectrum order: the order the builder lists them in. */
export const CATEGORIES: readonly Category[] = Object.freeze([
  {
    id: 'connect',
    name: 'Connect',
    does: 'Meet each other and hear every voice',
    glyph: 'messages-square',
  },
  {
    id: 'ideas',
    name: 'Ideas',
    does: 'Come up with many ideas, then build on the best',
    glyph: 'sparkles',
  },
  { id: 'understand', name: 'Understand', does: 'Make sense of what is going on', glyph: 'search' },
  { id: 'help', name: 'Help', does: 'Help one person with their challenge', glyph: 'life-buoy' },
  { id: 'decide', name: 'Decide', does: 'Choose together what to focus on', glyph: 'check-check' },
  { id: 'act', name: 'Act', does: 'Turn what we know into next steps', glyph: 'flag' },
  { id: 'reflect', name: 'Reflect', does: 'Look back and learn from it', glyph: 'sunset' },
  { id: 'other', name: 'Other', does: 'A structure made for this group', glyph: 'shapes' },
]);

const BY_ID: ReadonlyMap<CategoryId, Category> = new Map(
  CATEGORIES.map((category) => [category.id, category]),
);

/** Every shipped structure id and its category. */
export const STRUCTURE_CATEGORIES: Readonly<Record<string, CategoryId>> = Object.freeze({
  'check-in': 'connect',
  'impromptu-networking': 'connect',
  'peer-appreciation': 'connect',
  'social-network-webbing': 'connect',
  'shift-and-share': 'connect',

  '1-2-4-all': 'ideas',
  'brainwriting-round': 'ideas',
  '25-10-crowdsourcing': 'ideas',
  'creative-destruction': 'ideas',
  'drawing-together': 'ideas',
  'statement-builder': 'ideas',

  'what-so-what-now-what': 'understand',
  'nine-whys': 'understand',
  'ecocycle-planning': 'understand',
  'critical-uncertainties': 'understand',
  'agreement-and-certainty': 'understand',
  'value-chain-map': 'understand',
  'folding-spectrogram': 'understand',
  'picture-forming': 'understand',
  'metrics-review': 'understand',
  'progress-notes': 'understand',
  'read-back': 'understand',

  'troika-consulting': 'help',
  'wise-crowds': 'help',
  fishbowl: 'help',
  'focus-review': 'help',

  'consent-round': 'decide',
  'selection-process': 'decide',
  'scored-options': 'decide',
  'impact-effort-map': 'decide',
  'proposal-forming': 'decide',
  'min-specs': 'decide',
  'lean-coffee': 'decide',
  agenda: 'decide',
  'agenda-labels': 'decide',

  'fifteen-percent-solutions': 'act',
  'next-step': 'act',
  'update-backlog': 'act',
  'checklist-review': 'act',
  admin: 'act',

  'spiral-journal': 'reflect',
  'meeting-evaluation': 'reflect',
  'team-pulse': 'reflect',
  'generative-relationships-star': 'reflect',
});

/** A category by id. */
export function category(id: CategoryId): Category {
  // Every CategoryId is in CATEGORIES.
  return BY_ID.get(id) as Category;
}

/**
 * The indices where each key first appears: a list names a category once (DESIGN.md
 * "Iconography", label once) and shows its glyph alone after that.
 */
export function firstOccurrences(keys: readonly string[]): ReadonlySet<number> {
  const seen = new Set<string>();
  const first = new Set<number>();
  keys.forEach((key, index) => {
    if (seen.has(key)) return;
    seen.add(key);
    first.add(index);
  });
  return first;
}

/** The category of a structure id: its own, or `other` for a custom or unknown structure. */
export function categoryOf(structureId: string): Category {
  return category(STRUCTURE_CATEGORIES[structureId] ?? 'other');
}
