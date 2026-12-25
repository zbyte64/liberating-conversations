/**
 * Symbol cards (`lib/notes/symbol.ts`): a note of only one to three emoji is a symbol card.
 * The check decides whether a note shows its emoji large, so it must accept single, spaced
 * and joined emoji, and refuse any note that carries words.
 */
import { describe, expect, it } from 'vitest';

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
});
