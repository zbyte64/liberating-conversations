/**
 * Symbol cards: a note that is only one to three emoji (spaces allowed) is a symbol card. It
 * renders its symbols large, so a participant who answers without words is read at a glance.
 * Pure string logic, unit-tested on its own.
 */

const SYMBOL_MAX = 3;

/** One emoji grapheme: a pictographic base, any modifiers, joiners, keycaps or flags. */
const EMOJI_GRAPHEME =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)/u;

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined;

/** The symbols of a symbol card, or `null` when the text holds anything but 1–3 emoji. */
export function symbolsOf(text: string): readonly string[] | null {
  const trimmed = text.trim();
  if (trimmed === '' || segmenter === undefined) return null;
  const symbols: string[] = [];
  for (const { segment } of segmenter.segment(trimmed)) {
    if (/^\s+$/u.test(segment)) continue;
    if (!EMOJI_GRAPHEME.test(segment)) return null;
    symbols.push(segment);
    if (symbols.length > SYMBOL_MAX) return null;
  }
  return symbols.length === 0 ? null : symbols;
}

/** True when the note renders as a symbol card. */
export function isSymbolNote(text: string): boolean {
  return symbolsOf(text) !== null;
}
