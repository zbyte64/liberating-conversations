/**
 * The ink picker's radio options and keyboard moves, kept free of Svelte so the swatch labels
 * and arrow-key wrap are unit-tested without a DOM.
 */
import { INK_NAMES, NOTE_COLORS } from '#lib/surfaces/board';

export interface InkOption {
  readonly index: number;
  readonly name: string;
  readonly color: string;
}

/** The six swatches: colour, ink index and its accessible name, in palette order. */
export const INK_OPTIONS: readonly InkOption[] = NOTE_COLORS.map((color, index) => ({
  index,
  name: INK_NAMES[index] ?? '',
  color,
}));

/** The swatch index an arrow/Home/End key moves to, wrapping around the row; null otherwise. */
export function inkSwatchTarget(index: number, key: string): number | null {
  const count = INK_OPTIONS.length;
  if (count === 0) return null;
  const current = Math.max(0, Math.min(count - 1, index));
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
