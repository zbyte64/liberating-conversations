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
});
