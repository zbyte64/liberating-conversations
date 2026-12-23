/**
 * Symbol cards (`lib/notes/symbol.ts`): a note of only one to three emoji is a symbol card.
 * The check decides whether a note shows its emoji large, so it must accept the curated
 * symbol set, spaced symbols and joined emoji, and refuse any note that carries words.
 */
import { describe, expect, it } from 'vitest';

import { SYMBOL_SET } from '#lib/notes/emoji';
import { isSymbolNote, symbolsOf } from '#lib/notes/symbol';

describe('symbol cards', () => {
  it('reads a single emoji as one symbol', () => {
    expect(symbolsOf('👍')).toEqual(['👍']);
    expect(isSymbolNote('😌')).toBe(true);
  });

  it('keeps up to three emoji and ignores spaces between them', () => {
    expect(symbolsOf(' 👍 ❤️ 🎉 ')).toEqual(['👍', '❤️', '🎉']);
    expect(isSymbolNote('😢 😠')).toBe(true);
  });

  it('refuses text, empty text and more than three symbols', () => {
    expect(symbolsOf('')).toBeNull();
    expect(symbolsOf('   ')).toBeNull();
    expect(symbolsOf('yes 👍')).toBeNull();
    expect(isSymbolNote('👍 ok')).toBe(false);
    expect(symbolsOf('😀 😀 😀 😀')).toBeNull();
  });

  it('offers only symbols that post as a symbol card', () => {
    for (const choice of SYMBOL_SET) {
      expect(symbolsOf(choice.symbol), choice.name).toEqual([choice.symbol]);
      expect(isSymbolNote(choice.symbol), choice.name).toBe(true);
    }
  });
});
