/**
 * A working group's charter as a closed shape (ADR 0071 §1): each field's limits, the Consent
 * Round's `charter` declaration, and the founding string's language defaults.
 */
import { describe, expect, it } from 'vitest';

import {
  CHARTER_FIELDS,
  FOUND_A_WORKING_GROUP_TEMPLATE_ID,
  buildTemplate,
  charterSchema,
  consentRoundDefinition,
  findTemplate,
  foundAWorkingGroupString,
  foundingCharterProposals,
  templateLanguages,
} from '../src/index.js';

const validFields = [
  { field: 'name', value: 'Garden Circle' },
  { field: 'aim', value: 'Keep the garden growing.' },
  { field: 'visibility', value: 'hidden' },
  { field: 'joinRule', value: 'invite' },
  { field: 'size', value: 12 },
  { field: 'identity', value: 'names' },
  { field: 'agents', value: 'observe' },
  { field: 'languages', value: ['en', 'fr-CA'] },
  { field: 'nudges', value: 'person' },
  { field: 'oneSeatPerModel', value: true },
] as const;

describe('charter schema (ADR 0071)', () => {
  it('accepts one value of every field and rejects wrong or extra values', () => {
    expect(validFields.map((entry) => entry.field).sort()).toEqual([...CHARTER_FIELDS].sort());
    for (const entry of validFields)
      expect(charterSchema.safeParse(entry).success, entry.field).toBe(true);

    expect(charterSchema.safeParse({ field: 'name', value: '' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'name', value: '   ' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'name', value: 'x'.repeat(61) }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'name', value: 'x'.repeat(60) }).success).toBe(true);
    expect(charterSchema.safeParse({ field: 'aim', value: '' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'aim', value: 'x'.repeat(281) }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'aim', value: '   ' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'visibility', value: 'public' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'joinRule', value: 'open' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'size', value: 1 }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'size', value: 41 }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'size', value: 2.5 }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'identity', value: 'email' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'agents', value: 'admin' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'languages', value: [] }).success).toBe(false);
    expect(
      charterSchema.safeParse({ field: 'languages', value: ['en', 'fr', 'es', 'de'] }).success,
    ).toBe(false);
    expect(charterSchema.safeParse({ field: 'languages', value: ['not a language'] }).success).toBe(
      false,
    );
    expect(charterSchema.safeParse({ field: 'nudges', value: 'always' }).success).toBe(false);
    expect(charterSchema.safeParse({ field: 'oneSeatPerModel', value: false }).success).toBe(false);
    expect(charterSchema.safeParse({ ...validFields[0], extra: true }).success).toBe(false);
  });

  it('lets the Consent Round proposals carry a charter field', () => {
    const proposals = consentRoundDefinition.steps
      .flatMap((step) => step.artifacts ?? [])
      .find((artifact) => artifact.id === 'proposals');
    expect(proposals?.kind.kind).toBe('notes');
    if (proposals?.kind.kind === 'notes') {
      expect(proposals.kind.versioned).toBe(true);
      expect(proposals.kind.charter).toBe(true);
    }
  });

  it('offers the group name in the first sitting and prefills the seven membership defaults', () => {
    const template = findTemplate(FOUND_A_WORKING_GROUP_TEMPLATE_ID);
    if (!template) throw new Error('found-a-working-group missing');
    const built = buildTemplate(template, { languages: ['ja'] });
    expect(built.steps[1]?.starterCards?.map((card) => card.charter)).toEqual([
      { field: 'name', value: 'Our working group' },
    ]);
    expect(built.steps[1]?.invitation).toContain('Name and aim');

    const cards = foundingCharterProposals(['de-AT']);
    expect(cards.map((card) => card.charter)).toEqual([
      { field: 'joinRule', value: 'invite' },
      { field: 'size', value: 12 },
      { field: 'identity', value: 'names' },
      { field: 'visibility', value: 'hidden' },
      { field: 'agents', value: 'observe' },
      { field: 'languages', value: ['de-AT'] },
      { field: 'nudges', value: 'person' },
    ]);
    expect(templateLanguages(['fr', 'not a tag', 'fr', 'es', 'de'])).toEqual(['fr', 'es', 'de']);
    expect(templateLanguages([])).toEqual(['en']);
    expect(built.steps[2]?.starterCards?.[5]?.charter).toEqual({
      field: 'languages',
      value: ['ja'],
    });
    expect(foundAWorkingGroupString(['pt-BR']).id).toBe(FOUND_A_WORKING_GROUP_TEMPLATE_ID);
  });
});
