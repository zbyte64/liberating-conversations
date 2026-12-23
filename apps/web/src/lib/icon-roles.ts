/**
 * The colour a glyph takes by what it means (DESIGN.md "Iconography", styles/iconography.css):
 * the modified Fitzgerald Key AAC boards use, plus `category` for a structure or category glyph.
 */
export type IconRole =
  'people' | 'action' | 'thing' | 'describe' | 'social' | 'question' | 'negate' | 'category';

/** The class that colours a glyph (or the element whose `currentColor` it draws with). */
export function iconClass(role: IconRole): string {
  return `icon-${role}`;
}
