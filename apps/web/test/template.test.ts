import { describe, expect, it } from 'vitest';

import { BOARD_TEMPLATES } from '@libcon/structures';

import {
  CARD_CENTRE,
  cardZones,
  ECOCYCLE,
  occupiedZones,
  STRADDLE,
  TEMPLATES,
  zonesAt,
} from '#lib/surfaces/template';

describe('fixed templates', () => {
  it('draws exactly the zones every definition may name', () => {
    // A definition's `surface.highlight` is validated against BOARD_TEMPLATES; a zone the
    // schema accepts but this build has no geometry for would never light up.
    for (const [id, zones] of Object.entries(BOARD_TEMPLATES)) {
      expect(TEMPLATES[id]?.zones.map((zone) => zone.id).sort()).toEqual([...zones].sort());
    }
    expect(Object.keys(TEMPLATES).sort()).toEqual(Object.keys(BOARD_TEMPLATES).sort());
  });
});

describe('the Ecocycle zones', () => {
  it('puts each quarter of the board in its phase', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.25, y: 0.25 })).toEqual(['renewal']);
    expect(zonesAt(ECOCYCLE, { x: 0.75, y: 0.25 })).toEqual(['maturity']);
    expect(zonesAt(ECOCYCLE, { x: 0.75, y: 0.75 })).toEqual(['creative-destruction']);
    expect(zonesAt(ECOCYCLE, { x: 0.25, y: 0.75 })).toEqual(['birth']);
  });

  it('counts a card on the line between two phases in both (the unresolved case)', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.5 + STRADDLE / 2, y: 0.2 }).sort()).toEqual([
      'maturity',
      'renewal',
    ]);
    expect(zonesAt(ECOCYCLE, { x: 0.5, y: 0.5 })).toHaveLength(4);
    expect(zonesAt(ECOCYCLE, { x: 0.5 + STRADDLE * 2, y: 0.2 })).toEqual(['maturity']);
  });

  it('finds the rigidity trap between maturity and creative destruction', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.92, y: 0.4 }).sort()).toEqual(['maturity', 'rigidity-trap']);
    expect(zonesAt(ECOCYCLE, { x: 0.92, y: 0.5 })).toContain('rigidity-trap');
    expect(zonesAt(ECOCYCLE, { x: 0.92, y: 0.1 })).not.toContain('rigidity-trap');
  });

  it('finds the scarcity trap between renewal and birth', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.08, y: 0.6 }).sort()).toEqual(['birth', 'scarcity-trap']);
    expect(zonesAt(ECOCYCLE, { x: 0.3, y: 0.6 })).not.toContain('scarcity-trap');
  });

  it('judges a placed card by its centre, not its top-left corner', () => {
    // The corner is in renewal; the card's body hangs over into maturity.
    const pos = { x: 0.5 - CARD_CENTRE.x + 0.1, y: 0.1 };
    expect(cardZones(ECOCYCLE, pos)).toEqual(['maturity']);
  });

  it('collects every zone a set of cards occupies', () => {
    const occupied = occupiedZones(ECOCYCLE, [
      { x: 0.92 - CARD_CENTRE.x, y: 0.5 - CARD_CENTRE.y },
      { x: 0.1, y: 0.7 },
    ]);
    expect(occupied.has('rigidity-trap')).toBe(true);
    expect(occupied.has('birth')).toBe(true);
    expect(occupied.has('scarcity-trap')).toBe(false);
  });
});
