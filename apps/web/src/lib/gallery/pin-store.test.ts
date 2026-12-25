import { describe, expect, it } from 'vitest';

import {
  PIN_STORAGE_KEY,
  loadPinMap,
  loadReviewNotes,
  savePinMap,
  saveReviewNotes,
  type PinStorage,
} from './pin-store.js';

function memoryStorage(initial: Record<string, string> = {}): PinStorage & {
  readonly values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const SCREEN = 'consent-round/2.1/participant-phone-dark';

const legacyPin = {
  id: 'old',
  screenId: SCREEN,
  number: 1,
  x: 10,
  y: 20,
  selector: '[data-testid="stage"]',
  text: 'Stage',
  comment: 'Stored before rect and board existed.',
  severity: 'minor',
};

describe('pin store', () => {
  it('loads pins stored before the rect, board and scope fields existed', () => {
    const storage = memoryStorage({ [PIN_STORAGE_KEY]: JSON.stringify({ [SCREEN]: [legacyPin] }) });
    expect(loadPinMap(storage)).toEqual({ [SCREEN]: [legacyPin] });
  });

  it('round-trips point pins with rect and board, and whole-screen pins', () => {
    const storage = memoryStorage();
    const pins = {
      [SCREEN]: [
        {
          ...legacyPin,
          tag: 'flow' as const,
          severity: 'major' as const,
          rect: { x: 1, y: 2, width: 30, height: 40 },
          board: { scrollTop: 120, scrollHeight: 1800, clientHeight: 820 },
        },
        {
          scope: 'screen' as const,
          id: 'whole',
          screenId: SCREEN,
          number: 2,
          comment: 'I have to scroll.',
          severity: 'blocker' as const,
          board: { scrollTop: 0, scrollHeight: 1800, clientHeight: 820 },
        },
      ],
    };
    savePinMap(pins, storage);
    expect(loadPinMap(storage)).toEqual(pins);
  });

  it('drops malformed pins but keeps the valid ones on the same screen', () => {
    const storage = memoryStorage({
      [PIN_STORAGE_KEY]: JSON.stringify({
        [SCREEN]: [
          legacyPin,
          { ...legacyPin, id: 'bad-rect', rect: { x: 1, y: 2 } },
          { ...legacyPin, id: 'bad-board', board: { scrollTop: '0' } },
          { ...legacyPin, id: 'bad-tag', tag: 'vibes' },
          { ...legacyPin, id: 'no-x', x: undefined },
          { scope: 'screen', id: 'bad-screen', screenId: SCREEN, number: 3, comment: 'x' },
          { ...legacyPin, id: 'bad-scope', scope: 'region' },
        ],
      }),
    });
    expect(loadPinMap(storage)[SCREEN]?.map((pin) => pin.id)).toEqual(['old']);
  });

  it('stores and loads the general notes', () => {
    const storage = memoryStorage();
    expect(loadReviewNotes(storage)).toBe('');
    saveReviewNotes('Whole review prose.', storage);
    expect(loadReviewNotes(storage)).toBe('Whole review prose.');
    expect(loadReviewNotes(null)).toBe('');
  });
});
