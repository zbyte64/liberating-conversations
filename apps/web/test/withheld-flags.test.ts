/**
 * ADR 0064 web helpers: the four needs worded as what the flagger needs, and the facilitator
 * console's ready-made process changes from `heatOf` (never applied until the room agrees).
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  applyEvent,
  fixedClock,
  type HeatOf,
} from '@libcon/engine';
import { planForStructure, projectView } from '@libcon/agent-peer';

import { FLAG_NEED_OPTIONS, flagNeedLabel } from '#lib/notes/flag-options';
import { heatOffersFor, heatSummary, hasHeat } from '#lib/room/heat-offers';
import { asCard } from '#lib/surfaces/props';
import { agreeFrame } from './frame';

function baseHeat(): HeatOf {
  return {
    exchanges: 0,
    withheld: 0,
    flags: { safety: 0, respect: 0, 'on-topic': 0, privacy: 0 },
    objections: 0,
    overrun: 0,
    departures: 0,
  };
}

function heat(overrides: Partial<HeatOf> = {}): HeatOf {
  return { ...baseHeat(), ...overrides };
}

describe('need flag wording (ADR 0064 §2)', () => {
  it('names what the flagger needs in the first person for all four needs', () => {
    expect(FLAG_NEED_OPTIONS.map((option) => option.need)).toEqual([
      'safety',
      'respect',
      'on-topic',
      'privacy',
    ]);
    for (const option of FLAG_NEED_OPTIONS) {
      expect(option.label.startsWith('I need')).toBe(true);
      expect(flagNeedLabel(option.need)).toBe(option.label);
    }
  });
});

describe('flag-blocked cards in the web view (ADR 0064 §2)', () => {
  it('keeps the flag control data off recorded decisions', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({ sessionId: 'web-flag-block', stateHost: 'host', clock });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    const started = host.run('host', { type: 'start', string: planForStructure('check-in') });
    if (!started.accepted) throw new Error(started.detail);
    agreeFrame(host);
    const state = applyEvent(
      host.state,
      {
        type: 'artifactPosted',
        artifact: {
          stepId: 'check-in',
          artifactId: 'check-in',
          owner: 'host',
          scope: 'participant',
          text: 'A recorded decision',
          noteId: 'dec-1',
          decision: { proposal: 'n1', version: 1 },
          updatedAt: 10_000,
        },
      },
      10_000,
    );
    const view = projectView(state, {
      peer: 'host',
      now: 10_000,
      hostOffset: 0,
      refusal: { reason: '', id: 0, command: null },
      log: [],
    });
    const artifact = view.artifacts.find((candidate) => candidate.noteId === 'dec-1');
    if (artifact === undefined) throw new Error('no decision artifact in view');
    expect(asCard(artifact)?.flagBlocked).toBe(true);
  });
});

describe('heat offers in the facilitator console (ADR 0064 §3)', () => {
  it('offers replies-off and extend when exchanges or withheld are above zero', () => {
    const view = {
      heat: heat({ exchanges: 1, withheld: 1 }),
      summary: null,
      stepId: 'write',
      stopped: false,
      tempo: 'sync' as const,
      cohort: null,
      timerPolicy: { pausable: true, extendable: true, skippable: true },
      timerRunning: true,
      timerPaused: false,
    };
    expect(hasHeat(view.heat)).toBe(true);
    expect(heatSummary(view.heat)).toContain('1 exchange');
    expect(heatSummary(view.heat)).toContain('1 withheld');
    expect(heatOffersFor(view, []).map((offer) => offer.kind)).toEqual(['replies-off', 'extend']);
    expect(heatOffersFor({ ...view, heat: heat({ exchanges: 0, withheld: 0 }) }, [])).toEqual([]);
  });

  it('offers an Empathy Circle next only when the library has that repair structure', () => {
    const summaryView = {
      heat: heat(),
      summary: {
        title: 'Between steps',
        last: false,
        structureId: 'check-in',
        structureTitle: 'Check in',
        prompt: '',
        next: { structureId: 'next-step', title: 'Next step' },
        artifacts: [],
        notes: [],
        roomHasItems: false,
      },
      stepId: '',
      stopped: false,
      tempo: 'sync' as const,
      cohort: null,
      timerPolicy: { pausable: true, extendable: true, skippable: true },
      timerRunning: false,
      timerPaused: false,
    };
    expect(heatOffersFor(summaryView, [])).toEqual([]);
    expect(
      heatOffersFor(summaryView, ['check-in', 'empathy-circle']).map((offer) => offer.structureId),
    ).toEqual(['empathy-circle']);
  });
});
