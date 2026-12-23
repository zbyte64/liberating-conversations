import { describe, expect, it } from 'vitest';

import type { TurnView } from '@libcon/agent-peer';

import {
  speakingOrderModeOf,
  speakingOrderOf,
  type SpeakingOrderInput,
} from '#lib/room/speaking-order';

const ROSTER: SpeakingOrderInput['roster'] = [
  { peer: 'alice', name: 'Alice', roles: [], agent: false, capabilities: [] },
  { peer: 'bo', name: 'Bo', roles: [], agent: false, capabilities: [] },
  { peer: 'cy', name: 'Cy', roles: [], agent: false, capabilities: [] },
];

function turn(overrides: Partial<TurnView> = {}): TurnView {
  return {
    id: 1,
    stringIndex: 0,
    structureId: 'turn-fixture',
    stepId: 'talk',
    order: ['alice', 'bo', 'cy'],
    index: 1,
    direction: 1,
    starter: 'alice',
    seconds: 60,
    remainingMs: 30_000,
    noPass: false,
    passes: ['alice'],
    startedAt: 1_000,
    ...overrides,
  };
}

function input(overrides: Partial<SpeakingOrderInput> = {}): SpeakingOrderInput {
  return {
    turn: turn(),
    speakingOrder: null,
    roster: ROSTER,
    ownPeerId: 'bo',
    canFacilitate: false,
    liveMs: 30_000,
    ...overrides,
  };
}

describe('speaking-order view model', () => {
  it('shows now and next, the phrase, and the seats in order', () => {
    const model = speakingOrderOf(input());
    expect(model.active).toBe(true);
    expect(model.phrase).toBe('Bo, then Cy');
    expect(model.seats.map((seat) => [seat.name, seat.state, seat.passed])).toEqual([
      ['Alice', 'done', true],
      ['Bo', 'now', false],
      ['Cy', 'next', false],
    ]);
    expect(model.now?.name).toBe('Bo');
    expect(model.next?.name).toBe('Cy');
    expect(model.mineNow).toBe(true);
    expect(model.canDone).toBe(true);
    expect(model.canPass).toBe(true);
    expect(model.canStart).toBe(false);
    expect(model.canStop).toBe(false);
    expect(model.timed).toBe(true);
    expect(model.seconds).toBe(60);
  });

  it('refuses passing in a no-pass round and shows the last speaker without a next', () => {
    const noPass = speakingOrderOf(input({ turn: turn({ noPass: true }) }));
    expect(noPass.canPass).toBe(false);
    expect(noPass.canDone).toBe(true);
    const last = speakingOrderOf(
      input({ turn: turn({ index: 2, passes: ['alice', 'bo'] }), ownPeerId: 'cy' }),
    );
    expect(last.phrase).toBe('Cy');
    expect(last.next).toBeNull();
    expect(last.mineNow).toBe(true);
  });

  it('only lets a facilitator move past a silent speaker once the timer has run out', () => {
    const running = speakingOrderOf(
      input({ ownPeerId: 'alice', canFacilitate: true, liveMs: 1_000 }),
    );
    expect(running.canAdvanceSilent).toBe(false);
    expect(running.canStop).toBe(true);
    const expired = speakingOrderOf(input({ ownPeerId: 'alice', canFacilitate: true, liveMs: 0 }));
    expect(expired.canAdvanceSilent).toBe(true);
    // The current speaker themselves uses Done, not the facilitator's silent advance.
    const current = speakingOrderOf(input({ ownPeerId: 'bo', canFacilitate: true, liveMs: 0 }));
    expect(current.canAdvanceSilent).toBe(false);
    expect(current.canDone).toBe(true);
  });

  it('does not allow facilitator advance on an untimed round', () => {
    const untimed = speakingOrderOf(
      input({
        turn: turn({ seconds: undefined, remainingMs: null }),
        ownPeerId: 'alice',
        canFacilitate: true,
        liveMs: null,
      }),
    );
    expect(untimed.timed).toBe(false);
    expect(untimed.canAdvanceSilent).toBe(false);
  });

  it('shows a step-declared round pre-armed with its settings', () => {
    const pre = speakingOrderOf(
      input({
        turn: null,
        speakingOrder: { seconds: 45, noPass: true },
        ownPeerId: 'bo',
        canFacilitate: true,
      }),
    );
    expect(pre.active).toBe(false);
    expect(pre.preArmed).toBe(true);
    expect(pre.startSeconds).toBe(45);
    expect(pre.startNoPass).toBe(true);
    expect(pre.canStart).toBe(true);
    expect(pre.seats).toEqual([]);

    const participant = speakingOrderOf(
      input({
        turn: null,
        speakingOrder: { noPass: false },
        ownPeerId: 'bo',
        canFacilitate: false,
      }),
    );
    expect(participant.preArmed).toBe(true);
    expect(participant.seconds).toBeNull();
    expect(participant.startSeconds).toBeNull();
    expect(participant.startNoPass).toBe(false);
    expect(participant.canStart).toBe(false);
  });

  it('gives a facilitator a plain start on any step, and no start to a participant', () => {
    const facilitator = speakingOrderOf(
      input({ turn: null, ownPeerId: 'alice', canFacilitate: true }),
    );
    expect(facilitator.preArmed).toBe(false);
    expect(facilitator.canStart).toBe(true);
    const participant = speakingOrderOf(
      input({ turn: null, ownPeerId: 'alice', canFacilitate: false }),
    );
    expect(participant.preArmed).toBe(false);
    expect(participant.canStart).toBe(false);
  });
});

describe('speaking-order presentation mode', () => {
  it('uses the full strip while a round runs, pre-armed when the step asks for one, and a one-line disclosure otherwise', () => {
    expect(speakingOrderModeOf(speakingOrderOf(input()))).toBe('active');
    expect(
      speakingOrderModeOf(
        speakingOrderOf(input({ turn: null, speakingOrder: { seconds: 60 }, canFacilitate: true })),
      ),
    ).toBe('prearmed');
    expect(
      speakingOrderModeOf(
        speakingOrderOf(input({ turn: null, speakingOrder: null, canFacilitate: true })),
      ),
    ).toBe('disclosure');
    expect(
      speakingOrderModeOf(
        speakingOrderOf(input({ turn: null, speakingOrder: null, canFacilitate: false })),
      ),
    ).toBe('hidden');
  });
});
