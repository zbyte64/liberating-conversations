import { describe, expect, it } from 'vitest';

import { refusalSentence } from '#lib/room/refusal';

const GENERIC = 'That did not go through. Try again, or ask the facilitator if it keeps happening.';

// Every rejection code the engine can return. A code added to the engine without a sentence
// fails the type check, and this list keeps the test honest about which codes need one.
const CODES = [
  'not-member',
  'missing-capability',
  'unknown-structure',
  'no-session',
  'invalid',
  'no-timer',
  'not-last-step',
  'unknown-peer',
  'cannot-target-host',
  'cannot-grant-unheld',
  'cannot-change-own-scope',
  'unknown-artifact',
  'unknown-note',
  'empty-note',
  'no-core-group',
  'agents-excluded',
  'rate-limited',
  'unknown-proposal',
  'gate-closed',
  'not-yet-open',
  'already-nudged',
  'digest-too-soon',
  'anonymous-closed',
  'no-speakers',
  'turn-active',
  'no-turn',
  'not-your-turn',
  'turn-untimed',
  'turn-not-silent',
  'turn-no-pass',
  'assembly-excluded-step',
  'seat-taken',
  'invite-only',
  'group-full',
  'agents-not-allowed',
  'over-charter',
  'key-required',
];

describe('refusal sentences', () => {
  it.each(CODES)('says something specific for %s, not the raw code or the generic line', (code) => {
    const sentence = refusalSentence(code);
    expect(sentence).not.toBe(GENERIC);
    expect(sentence).not.toContain(code);
    expect(sentence).toMatch(/\.$/);
  });

  it('falls back to the generic sentence for a code it does not know', () => {
    expect(refusalSentence('some-future-code')).toBe(GENERIC);
  });

  it('tells a non-holder of a role-scoped writer how to take the seat', () => {
    expect(refusalSentence('missing-capability', { seatWriter: true })).toBe(
      'Only the person in the seat writes here — take the seat to write',
    );
    expect(refusalSentence('invalid', { seatWriter: true })).toBe(
      'That does not fit the current step. Check the step and try again.',
    );
  });
});
