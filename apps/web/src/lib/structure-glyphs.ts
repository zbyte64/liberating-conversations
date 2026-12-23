/**
 * The line glyph each Liberating Structure carries (DESIGN.md, "Structure glyphs"), keyed by
 * the structure id and chosen for what the structure does. The glyph carries its structure's
 * category hue; its label is the structure's name beside it (or a tip where the name is
 * already written).
 *
 * Names, not components, so the map can be read and tested without compiling Svelte; the
 * `StructureGlyph.svelte` component maps each name to its lucide icon. A custom (`x-`) or
 * unknown structure gets the neutral fallback.
 */
const GLYPHS = {
  '1-2-4-all': 'merge',
  'impromptu-networking': 'handshake',
  'what-so-what-now-what': 'footprints',
  'fifteen-percent-solutions': 'percent',
  'ecocycle-planning': 'sprout',
  'agreement-and-certainty': 'scale',
  'critical-uncertainties': 'compass',
  'folding-spectrogram': 'fold-horizontal',
  'generative-relationships-star': 'star',
  'drawing-together': 'pen-tool',
  'social-network-webbing': 'network',
  '25-10-crowdsourcing': 'shuffle',
  'next-step': 'milestone',
  'spiral-journal': 'notebook-pen',
  'troika-consulting': 'users-round',
  'wise-crowds': 'users',
  'min-specs': 'filter',
  'creative-destruction': 'bomb',
  'shift-and-share': 'gallery-horizontal',
  'lean-coffee': 'coffee',
  'impact-effort-map': 'grid-2x2',
  'consent-round': 'vote',
  'nine-whys': 'arrow-down',
  fishbowl: 'circle-dot',
  'brainwriting-round': 'brain',
  'statement-builder': 'quote',
  'value-chain-map': 'workflow',
  'peer-appreciation': 'hand-heart',
  'scored-options': 'sliders-horizontal',
  'team-pulse': 'heart-pulse',
  'selection-process': 'user-check',
  'proposal-forming': 'file-pen-line',
  'picture-forming': 'lightbulb',
  'focus-review': 'speech',
  'check-in': 'handshake',
  admin: 'notebook-pen',
  agenda: 'coffee',
  'update-backlog': 'workflow',
  'meeting-evaluation': 'heart-pulse',
  'read-back': 'quote',
  'checklist-review': 'filter',
  'metrics-review': 'sliders-horizontal',
  'progress-notes': 'footprints',
  'agenda-labels': 'shuffle',
} as const;

/** The neutral glyph for a custom or unknown structure. */
export const STRUCTURE_GLYPH_FALLBACK = 'puzzle' as const;

/** Every icon name a structure glyph can resolve to. */
export type StructureGlyphName =
  (typeof GLYPHS)[keyof typeof GLYPHS] | typeof STRUCTURE_GLYPH_FALLBACK;

/** The shipped structure id to icon name map. */
export const STRUCTURE_GLYPHS: Readonly<Record<string, StructureGlyphName>> = GLYPHS;

/** The glyph for a structure id: its own, or the neutral fallback for custom/unknown ids. */
export function structureGlyphName(structureId: string): StructureGlyphName {
  return STRUCTURE_GLYPHS[structureId] ?? STRUCTURE_GLYPH_FALLBACK;
}
