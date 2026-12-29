/**
 * Room rules as a closed shape (ADR 0063 §1–§2): every kind's limits, no regular expressions,
 * the shipped starter set, and the Consent Round's `roomRules` declaration.
 */
import { describe, expect, it } from 'vitest';

import {
  ROOM_RULE_KINDS,
  STARTER_ROOM_RULES,
  consentRoundDefinition,
  roomRuleSchema,
} from '../src/index.js';

const validRules = [
  {
    id: 'short',
    kind: 'length',
    text: 'Keep notes short.',
    max: 600,
    action: 'refuse',
  },
  { id: 'links', kind: 'links', text: 'One link.', max: 1, action: 'withhold' },
  { id: 'no-repeat', kind: 'repeat', text: 'No repeats.', within: 3, action: 'refuse' },
  {
    id: 'words',
    kind: 'words',
    text: 'No shouting.',
    list: ['shout', 'all caps'],
    match: 'word',
    action: 'refuse',
  },
  { id: 'reflect', kind: 'replies', text: 'Reflect.', mode: 'reflect', action: 'refuse' },
  { id: 'pace', kind: 'rate', text: 'Slow down.', perMinute: 3 },
  { id: 'newcomer', kind: 'slow-mode', text: 'Ease in.', minutes: 30, perMinute: 2 },
  { id: 'needs', kind: 'flags', text: 'Two needs.', min: 2 },
  { id: 'removal', kind: 'removal', text: 'Hear people first.', mode: 'by-consent' },
] as const;

describe('room rule schema (ADR 0063)', () => {
  it('accepts one rule of every kind and rejects a wrong or extra field', () => {
    expect(validRules.map((rule) => rule.kind).sort()).toEqual([...ROOM_RULE_KINDS].sort());
    for (const rule of validRules)
      expect(roomRuleSchema.safeParse(rule).success, rule.kind).toBe(true);

    expect(roomRuleSchema.safeParse({ ...validRules[0], max: 19 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[0], max: 2001 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[1], max: 11 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[2], within: 21 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[3], list: [] }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[3], list: ['x'.repeat(61)] }).success).toBe(
      false,
    );
    expect(roomRuleSchema.safeParse({ ...validRules[3], list: Array(201).fill('x') }).success).toBe(
      false,
    );
    expect(roomRuleSchema.safeParse({ ...validRules[4], mode: 'maybe' }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[5], perMinute: 31 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[6], minutes: 61 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[6], perMinute: 11 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[7], min: 1 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[8], hearingHours: 169 }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[8], mode: 'by-vote' }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[0], action: 'ignore' }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[0], extra: true }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[0], text: '   ' }).success).toBe(false);
    expect(roomRuleSchema.safeParse({ ...validRules[0], id: 'Not Kebab' }).success).toBe(false);
  });

  it('ships a starter set in the group’s own words and no word list', () => {
    expect(STARTER_ROOM_RULES.length).toBeGreaterThan(0);
    for (const rule of STARTER_ROOM_RULES) {
      expect(roomRuleSchema.safeParse(rule).success, rule.id).toBe(true);
    }
    expect(STARTER_ROOM_RULES.map((rule) => rule.kind).sort()).toEqual([
      'flags',
      'length',
      'links',
      'removal',
      'repeat',
      'slow-mode',
    ]);
    expect(STARTER_ROOM_RULES.some((rule) => rule.kind === 'words')).toBe(false);
    expect(STARTER_ROOM_RULES.find((rule) => rule.kind === 'flags')).toMatchObject({ min: 2 });
    expect(STARTER_ROOM_RULES.find((rule) => rule.kind === 'removal')).toMatchObject({
      mode: 'by-consent',
    });
  });

  it('lets the Consent Round proposals carry a consented room rule', () => {
    const proposals = consentRoundDefinition.steps
      .flatMap((step) => step.artifacts ?? [])
      .find((artifact) => artifact.id === 'proposals');
    expect(proposals?.kind.kind).toBe('notes');
    if (proposals?.kind.kind === 'notes') {
      expect(proposals.kind.versioned).toBe(true);
      expect(proposals.kind.roomRules).toBe(true);
    }
  });
});
