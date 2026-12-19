import { describe, expect, it } from 'vitest';

import {
  formatGateDeadline,
  formatGateRemaining,
  gateAbstainedText,
  gateDeadlineLocalMs,
  gateDoneText,
  gateQuorumText,
  gateReasonLabel,
  gateRemainingMs,
  gateWaitText,
} from '#lib/room/gate-state';
import type { GateView } from '@libcon/agent-peer';

const OPEN: GateView = {
  open: true,
  closedReason: null,
  deadlineAt: 1_000_000,
  remainingMs: 120_000,
  quorum: { needed: 3, have: 1 },
  done: { count: 1, total: 4, mine: false },
  whenAllDone: false,
  hand: false,
  silence: 'abstain',
  abstained: [],
};

describe('the async gate countdown', () => {
  it('formats what is left in plain words, from seconds up to days', () => {
    expect(formatGateRemaining(45_000)).toBe('45 s');
    expect(formatGateRemaining(12 * 60_000)).toBe('12 min');
    expect(formatGateRemaining(3 * 3_600_000 + 20 * 60_000)).toBe('3 h 20 min');
    expect(formatGateRemaining(2 * 3_600_000)).toBe('2 h');
    expect(formatGateRemaining(86_400_000)).toBe('1 day');
    expect(formatGateRemaining(2 * 86_400_000 + 4 * 3_600_000)).toBe('2 days 4 h');
  });

  it('says now at the deadline rather than a negative time', () => {
    expect(formatGateRemaining(0)).toBe('now');
    expect(formatGateRemaining(-5_000)).toBe('now');
  });

  it('decays an open gate between events, and stands still once closed', () => {
    const measuredAt = 10_000;
    expect(gateRemainingMs(OPEN, measuredAt, measuredAt)).toBe(120_000);
    expect(gateRemainingMs(OPEN, measuredAt, measuredAt + 60_000)).toBe(60_000);
    expect(gateRemainingMs(OPEN, measuredAt, measuredAt + 500_000)).toBe(0);
    expect(gateRemainingMs({ ...OPEN, open: false }, measuredAt, measuredAt + 30_000)).toBeNull();
    expect(
      gateRemainingMs({ ...OPEN, remainingMs: null }, measuredAt, measuredAt + 30_000),
    ).toBeNull();
  });

  it('turns the remaining time into a local deadline instant', () => {
    const measuredAt = 10_000;
    expect(gateDeadlineLocalMs(OPEN, measuredAt)).toBe(130_000);
    expect(gateDeadlineLocalMs({ ...OPEN, remainingMs: null }, measuredAt)).toBe(1_000_000);
    expect(gateDeadlineLocalMs({ ...OPEN, deadlineAt: null }, measuredAt)).toBeNull();
    expect(
      gateDeadlineLocalMs({ ...OPEN, deadlineAt: null, remainingMs: 0 }, measuredAt),
    ).toBeNull();
  });

  it('formats the deadline as a local date and time', () => {
    const at = Date.UTC(2026, 11, 19, 14, 30);
    expect(formatGateDeadline(at, 'en-GB', 'UTC')).toBe('Sat 19 Dec, 14:30');
    expect(formatGateDeadline(Number.NaN, 'en-GB', 'UTC')).toBe('');
  });
});

describe('the async gate text', () => {
  it('names why a closed gate closed, and nothing while it is open', () => {
    expect(gateReasonLabel(null)).toBe('');
    expect(gateReasonLabel('deadline')).toBe('the deadline passed');
    expect(gateReasonLabel('quorum')).toBe('the quorum was reached');
    expect(gateReasonLabel('all-done')).toBe('everyone marked done');
    expect(gateReasonLabel('hand')).toBe('a facilitator closed it');
  });

  it('counts who marked done and how many contributors make the quorum', () => {
    expect(gateDoneText(OPEN)).toBe('1 of 4 marked done');
    expect(gateQuorumText(OPEN)).toBe('Quorum: 1 of 3 contributors');
    expect(gateQuorumText({ ...OPEN, quorum: null })).toBe('');
  });

  it('lists abstained names only once the gate is closed', () => {
    expect(gateAbstainedText(OPEN)).toBe('');
    expect(gateAbstainedText({ ...OPEN, open: false, abstained: ['Ada', 'Ben'] })).toBe(
      'Abstained: Ada, Ben',
    );
    expect(gateAbstainedText({ ...OPEN, open: false, abstained: [] })).toBe('');
  });

  it('says when a closed gate waits for the facilitator', () => {
    expect(gateWaitText(OPEN)).toBe('');
    expect(gateWaitText({ ...OPEN, open: false, hand: false })).toBe('');
    expect(gateWaitText({ ...OPEN, open: false, hand: true })).toBe(
      'Waiting for a facilitator to move on.',
    );
  });
});
