/**
 * The workshop emoji palette and the caret insertion a note composer uses. Kept free of Svelte
 * and the DOM so the insertion rule and grid navigation are unit-tested on their own.
 */

/** The curated set the emoji popover offers, in reading order (six columns). */
export const WORKSHOP_EMOJI = [
  '👍',
  '❤️',
  '🎉',
  '💡',
  '❓',
  '❗',
  '✅',
  '❌',
  '⚠️',
  '🔥',
  '🙏',
  '👏',
  '😀',
  '😂',
  '😮',
  '😢',
  '😬',
  '🤔',
  '👀',
  '🚀',
  '⭐',
  '📌',
  '🌱',
  '🧭',
  '🛠️',
  '⏳',
  '💬',
  '🎯',
  '🤝',
  '🧩',
] as const;

/** How many emoji sit on one row of the popover grid. */
export const EMOJI_COLUMNS = 6;

/** One symbol in the composer's symbol grid: a large emoji and its spoken name. */
export interface SymbolChoice {
  readonly symbol: string;
  readonly name: string;
}

/** How many symbols sit on one row of the symbol grid. */
export const SYMBOL_COLUMNS = 5;

/**
 * The curated adult symbols offered beside the composer, in rows: feelings, then answers, then
 * needs, then a few everyday replies. Each carries its name so a symbol can be read aloud and
 * is never a bare picture. Emoji here are user content (the note's text), not interface icons.
 */
export const SYMBOL_SET: readonly SymbolChoice[] = Object.freeze([
  { symbol: '😌', name: 'calm' },
  { symbol: '😊', name: 'happy' },
  { symbol: '😢', name: 'sad' },
  { symbol: '😟', name: 'worried' },
  { symbol: '😠', name: 'angry' },
  { symbol: '😴', name: 'tired' },
  { symbol: '😕', name: 'confused' },
  { symbol: '✅', name: 'yes' },
  { symbol: '❌', name: 'no' },
  { symbol: '🤔', name: 'maybe' },
  { symbol: '👍', name: 'agree' },
  { symbol: '👎', name: 'disagree' },
  { symbol: '❓', name: 'question' },
  { symbol: '💡', name: 'idea' },
  { symbol: '❗', name: 'important' },
  { symbol: '⏸️', name: 'pause' },
  { symbol: '⏳', name: 'more time' },
  { symbol: '🔊', name: 'too loud' },
  { symbol: '☕', name: 'break' },
  { symbol: '🙋', name: 'help' },
  { symbol: '🏁', name: 'done' },
  { symbol: '👌', name: 'okay' },
  { symbol: '✋', name: 'stop' },
  { symbol: '🙏', name: 'thank you' },
]);

/** The value after inserting `emoji` at the selection, and where the caret lands. */
export interface CaretInsertion {
  readonly value: string;
  readonly caret: number;
}

/**
 * Insert `emoji` into `value` replacing the selection `[start, end)` (a collapsed caret when
 * `end` is omitted). Out-of-range or non-finite offsets clamp to the text, so a textarea whose
 * selection was never set still inserts at the end.
 */
export function insertEmojiAtCaret(
  value: string,
  emoji: string,
  start: number | null,
  end: number | null = start,
): CaretInsertion {
  const clamp = (offset: number | null, fallback: number): number =>
    offset === null || !Number.isFinite(offset)
      ? fallback
      : Math.max(0, Math.min(value.length, Math.trunc(offset)));
  const from = clamp(start, value.length);
  const to = Math.max(from, clamp(end, from));
  return {
    value: `${value.slice(0, from)}${emoji}${value.slice(to)}`,
    caret: from + emoji.length,
  };
}

/**
 * The emoji index an arrow key moves focus to from `index` in a `columns`-wide grid of
 * `count` items; null for keys that do not navigate. Arrows wrap around the grid.
 */
export function emojiFocusTarget(
  index: number,
  key: string,
  count: number = WORKSHOP_EMOJI.length,
  columns: number = EMOJI_COLUMNS,
): number | null {
  if (count <= 0) return null;
  const current = Math.max(0, Math.min(count - 1, index));
  const row = Math.floor(current / columns);
  const col = current % columns;
  const rows = Math.ceil(count / columns);
  const at = (targetRow: number, targetCol: number): number => {
    const wrappedRow = ((targetRow % rows) + rows) % rows;
    const target = wrappedRow * columns + targetCol;
    return Math.min(count - 1, target);
  };
  switch (key) {
    case 'ArrowRight':
      return (current + 1) % count;
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'ArrowDown':
      return at(row + 1, col);
    case 'ArrowUp':
      return at(row - 1, col);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
