import { describe, expect, it } from 'vitest';
import type { GroupView } from '@libcon/agent-peer';
import {
  dedupeByNote,
  markerPercent,
  phaseOf,
  presenterLine,
  stationIdOf,
  stationTiles,
} from '#lib/surfaces/stations';

const group = (id: string, names: string[], members: string[]): GroupView => ({
  id,
  names,
  members,
});

describe('the station map helpers', () => {
  it('reads the phase from the step id', () => {
    expect(phaseOf('stations')).toEqual({ kind: 'setup' });
    expect(phaseOf('plenary')).toEqual({ kind: 'plenary' });
    expect(phaseOf('r2-present')).toEqual({ kind: 'round', round: 2, phase: 'present' });
    expect(phaseOf('r7-feedback')).toEqual({ kind: 'round', round: 7, phase: 'feedback' });
    expect(phaseOf('something-else')).toEqual({ kind: 'other' });
  });

  it('reads the station a group is seated at, and none for a plain group', () => {
    expect(stationIdOf(group('station-n1', ['Ada', 'Ben'], ['a', 'b']))).toBe('n1');
    expect(stationIdOf(group('g3-1', ['Ada'], ['a']))).toBeNull();
    expect(stationIdOf(null)).toBeNull();
  });

  it('lists each station with its presenter first and the audience after', () => {
    const tiles = stationTiles([
      group('station-n1', ['Ada', 'Ben', 'Cy'], ['a', 'b', 'c']),
      group('station-n2', ['Dee', 'Eli'], ['d', 'e']),
      group('g1-1', ['Ada', 'Dee'], ['a', 'd']),
    ]);
    expect(tiles).toEqual([
      { id: 'n1', presenter: 'a', presenterName: 'Ada', audienceNames: ['Ben', 'Cy'] },
      { id: 'n2', presenter: 'd', presenterName: 'Dee', audienceNames: ['Eli'] },
    ]);
  });

  it('describes a presenter with no audience and with one', () => {
    expect(presenterLine([])).toBe('Nobody has come to your station yet.');
    expect(presenterLine(['Ben', 'Cy'])).toBe("You're presenting to Ben, Cy.");
  });

  it('centres the marker over its slot of the rail', () => {
    expect(markerPercent(0, 4)).toBeCloseTo(12.5);
    expect(markerPercent(3, 4)).toBeCloseTo(87.5);
    expect(markerPercent(0, 0)).toBe(0);
  });

  it('keeps the first copy of a card that arrives more than once', () => {
    const cards = [
      { noteId: 'n1', text: 'first' },
      { noteId: 'n2', text: 'second' },
      { noteId: 'n1', text: 'carried copy' },
    ];
    expect(dedupeByNote(cards)).toEqual([
      { noteId: 'n1', text: 'first' },
      { noteId: 'n2', text: 'second' },
    ]);
  });
});
