import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import {
  arcSeats,
  clientQueue,
  inRound,
  openSeatsState,
  ownChallengeOf,
  roundCount,
  seatCircle,
  stageOf,
  openSeatsReservedText,
} from '#lib/surfaces/spotlight';

describe('the Wise Crowds stage helpers', () => {
  it('reads the part of the structure a step is from its id', () => {
    expect(stageOf('reflect')).toEqual({ kind: 'reflect', round: 0 });
    expect(stageOf('select')).toEqual({ kind: 'select', round: 0 });
    expect(stageOf('r2-consult')).toEqual({ kind: 'consult', round: 2 });
    expect(stageOf('r3-satellites')).toEqual({ kind: 'satellites', round: 3 });
    expect(stageOf('r1-insights')).toEqual({ kind: 'other', round: 0 });
    expect(stageOf('closing')).toEqual({ kind: 'other', round: 0 });
  });

  it('counts the rounds by their pick steps', () => {
    expect(roundCount(['reflect', 'select', 'r1-pick', 'r1-share', 'r2-pick', 'r2-share'])).toBe(2);
    expect(roundCount(['reflect', 'select', 'closing'])).toBe(0);
  });

  it('marks the client queue done, current and next against the step round', () => {
    const names: Record<string, string> = { ada: 'Ada', ben: 'Ben' };
    const queue = clientQueue(
      3,
      [
        { round: 1, client: 'ada' },
        { round: 2, client: 'ben' },
      ],
      2,
      (peer) => names[peer] ?? peer,
    );
    expect(queue).toEqual([
      { round: 1, name: 'Ada', state: 'done' },
      { round: 2, name: 'Ben', state: 'current' },
      { round: 3, name: null, state: 'next' },
    ]);
  });

  it('seats consultants on a symmetric, distinct arc inside the stage', () => {
    for (const count of [1, 2, 3]) {
      const seats = arcSeats(count);
      expect(seats).toHaveLength(count);
      for (const seat of seats) {
        expect(seat.x).toBeGreaterThanOrEqual(0);
        expect(seat.x).toBeLessThanOrEqual(1);
        expect(seat.y).toBeGreaterThanOrEqual(0);
        expect(seat.y).toBeLessThanOrEqual(1);
      }
    }
    const three = arcSeats(3);
    expect(three[0]?.x).toBeCloseTo(1 - (three[2]?.x ?? 0));
    expect(three[0]?.y).toBeCloseTo(three[2]?.y ?? 0);
    expect(new Set(three.map((seat) => `${seat.x}:${seat.y}`)).size).toBe(3);
  });

  it('keeps a round pad to cards born in any step of that round', () => {
    const cards = [
      { bornStepId: 'r1-consult' },
      { bornStepId: 'r2-consult' },
      { bornStepId: 'r2-takeaways' },
      { bornStepId: 'r12-consult' },
      { bornStepId: 'reflect' },
    ];
    expect(inRound(cards, 2).map((card) => card.bornStepId)).toEqual([
      'r2-consult',
      'r2-takeaways',
    ]);
    expect(inRound(cards, 1).map((card) => card.bornStepId)).toEqual(['r1-consult']);
    expect(inRound(cards, 0)).toEqual(cards);
  });

  it('spaces open seats around a ring inside the stage', () => {
    for (const count of [3, 5, 8]) {
      const seats = seatCircle(count);
      expect(seats).toHaveLength(count);
      for (const seat of seats) {
        expect(seat.x).toBeGreaterThanOrEqual(0);
        expect(seat.x).toBeLessThanOrEqual(1);
        expect(seat.y).toBeGreaterThanOrEqual(0);
        expect(seat.y).toBeLessThanOrEqual(1);
      }
      expect(new Set(seats.map((seat) => `${seat.x.toFixed(4)}:${seat.y.toFixed(4)}`)).size).toBe(
        count,
      );
    }
    expect(seatCircle(0)).toEqual([]);
  });
});

describe('the spotlight challenge ownership helper', () => {
  const challenge = (noteId: string, owner: string, bornStepId: string): BoardCard => ({
    artifactId: 'challenge',
    noteId,
    owner,
    ownerName: owner === 'ada' ? 'Ada' : 'Bo',
    text: noteId,
    stepId: 'reflect',
    bornStepId,
    held: false,
  });

  it('treats only a card born in reflect as my challenge and keeps carried cards read-only', () => {
    const carried = challenge('n1', 'ada', 'plenary');
    const mine = challenge('n2', 'ada', 'reflect');
    const theirs = challenge('n3', 'bo', 'reflect');
    expect(ownChallengeOf([carried], 'ada', 'reflect')).toEqual({ carried: [carried] });
    expect(ownChallengeOf([carried], 'ada', 'reflect').mine).toBeUndefined();
    const both = ownChallengeOf([carried, mine, theirs], 'ada', 'reflect');
    expect(both.mine?.noteId).toBe('n2');
    expect(both.carried.map((card) => card.noteId)).toEqual(['n1']);
  });
});

describe('the open-seat circle helper', () => {
  const names: Record<string, string> = { ada: 'Ada', bo: 'Bo', cy: 'Cy', bot: 'Bot' };
  const nameOf = (peer: string) => names[peer] ?? peer;

  it('places the seated in the chairs and reports my seat and the free controls', () => {
    const state = openSeatsState({
      seats: 3,
      seated: ['ada', 'bo'],
      ownPeerId: 'cy',
      agent: false,
      canFacilitate: false,
      agentPeers: ['bot'],
      nameOf,
    });
    expect(state.seats).toBe(3);
    expect(state.filled).toBe(2);
    expect(state.full).toBe(false);
    expect(state.promptFree).toBe(false);
    expect(state.mine).toBe(false);
    expect(state.canTake).toBe(true);
    expect(state.canLeave).toBe(false);
    expect(state.canFree).toBe(false);
    expect(state.chairs.map((chair) => chair.name)).toEqual(['Ada', 'Bo', undefined]);
    expect(state.chairs[0]?.mine).toBe(false);
  });

  it('refuses to take a seat when the circle is full and asks the seated to free one', () => {
    const waiting = openSeatsState({
      seats: 3,
      seated: ['ada', 'bo', 'cy'],
      ownPeerId: 'dee',
      agent: false,
      canFacilitate: false,
      agentPeers: [],
      nameOf,
    });
    expect(waiting.full).toBe(true);
    expect(waiting.promptFree).toBe(true);
    expect(waiting.canTake).toBe(false);
    expect(waiting.chairs.map((chair) => chair.name)).toEqual(['Ada', 'Bo', 'Cy']);

    const seated = openSeatsState({
      seats: 3,
      seated: ['ada', 'bo', 'cy'],
      ownPeerId: 'ada',
      agent: false,
      canFacilitate: true,
      agentPeers: [],
      nameOf,
    });
    expect(seated.mine).toBe(true);
    expect(seated.canLeave).toBe(true);
    expect(seated.canTake).toBe(false);
    expect(seated.canFree).toBe(true);
    expect(seated.promptFree).toBe(true);
  });

  it('never seats an agent, and agents cannot take or free a seat', () => {
    const state = openSeatsState({
      seats: 3,
      seated: ['ada', 'bot'],
      ownPeerId: 'bot',
      agent: true,
      canFacilitate: true,
      agentPeers: ['bot'],
      nameOf,
    });
    expect(state.filled).toBe(1);
    expect(state.mine).toBe(false);
    expect(state.canTake).toBe(false);
    expect(state.canLeave).toBe(false);
    expect(state.canFree).toBe(false);
    expect(state.chairs.map((chair) => chair.name)).toEqual(['Ada', undefined, undefined]);
  });

  it('reports seats left, seated names and a bound seat’s reservation', () => {
    const state = openSeatsState({
      seats: 1,
      seated: [],
      ownPeerId: 'bo',
      agent: false,
      canFacilitate: true,
      agentPeers: [],
      only: ['ada'],
      nameOf,
    });
    expect(state.seatsLeft).toBe(1);
    expect(state.seatedNames).toEqual([]);
    expect(state.reservedText).toBe('Only Ada can sit here.');
    expect(state.canTake).toBe(false);
    const holder = openSeatsState({
      seats: 1,
      seated: ['ada'],
      ownPeerId: 'ada',
      agent: false,
      canFacilitate: false,
      agentPeers: [],
      only: ['ada'],
      nameOf,
    });
    expect(holder.mine).toBe(true);
    expect(holder.seatedNames).toEqual(['Ada']);
    expect(holder.seatsLeft).toBe(0);
    expect(holder.reservedText).toBeUndefined();
  });

  it('lets a human facilitator free a seated person’s chair', () => {
    const state = openSeatsState({
      seats: 3,
      seated: ['ada', 'bo'],
      ownPeerId: 'host',
      agent: false,
      canFacilitate: true,
      agentPeers: [],
      nameOf,
    });
    expect(state.canFree).toBe(true);
    expect(state.canTake).toBe(true);
    expect(state.mine).toBe(false);
  });
});

describe('openSeatsReservedText (ADR 0055)', () => {
  const nameOf = (peer: string) => ({ ada: 'Ada', bo: 'Bo' })[peer] ?? peer;
  it('names the bound holder, and says no one can sit when the record is empty', () => {
    expect(openSeatsReservedText({ only: undefined, nameOf })).toBeUndefined();
    expect(openSeatsReservedText({ only: ['ada'], nameOf })).toBe('Only Ada can sit here.');
    expect(openSeatsReservedText({ only: ['ada', 'bo'], nameOf })).toBe(
      'Only Ada or Bo can sit here.',
    );
    expect(openSeatsReservedText({ only: [], nameOf })).toBe(
      'No one can sit here. The facilitator can finish this structure.',
    );
  });
});
