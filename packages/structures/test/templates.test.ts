/**
 * Starter templates (Phase 3): the two strings the roadmap names, built from the shipped
 * definitions, valid against the string schema, with carry-overs that point at artifacts the
 * structures really collect.
 */
import { describe, expect, it } from 'vitest';

import {
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  IMPROMPTU_NETWORKING_ID,
  KICKOFF_TEMPLATE_ID,
  ONE_TWO_FOUR_ALL_ID,
  RETROSPECTIVE_TEMPLATE_ID,
  TEMPLATES,
  WHAT_SO_WHAT_NOW_WHAT_ID,
  buildTemplate,
  checkCarryOvers,
  findStructure,
  findTemplate,
  kickoffString,
  lsStringSchema,
  plansFor,
  retrospectiveString,
} from '../src/index.js';

const resolve = findStructure;

describe('starter templates', () => {
  it('offers the two the roadmap names, by id', () => {
    expect(TEMPLATES.map((template) => template.id)).toEqual([
      KICKOFF_TEMPLATE_ID,
      RETROSPECTIVE_TEMPLATE_ID,
    ]);
    expect(findTemplate(RETROSPECTIVE_TEMPLATE_ID)).toBeDefined();
    expect(findTemplate('nope')).toBeUndefined();
  });

  it('builds "Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions"', () => {
    const string = kickoffString();
    expect(string.title).toBe('Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions');
    expect(string.steps.map((step) => step.structureId)).toEqual([
      IMPROMPTU_NETWORKING_ID,
      ONE_TWO_FOUR_ALL_ID,
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(lsStringSchema.safeParse(string).success).toBe(true);
    // The planner's own question and both structures' invitations survive into the entries.
    expect(string.invitation.length).toBeGreaterThan(0);
    expect(string.steps[0]?.invitation).toMatch(/What do you want/);
    expect(string.steps[2]?.invitation).toMatch(/smallest first move/);
  });

  it('builds "Retrospective: What So What Now What → 15% Solutions"', () => {
    const string = retrospectiveString();
    expect(string.title).toBe('Retrospective: What So What Now What → 15% Solutions');
    expect(string.steps.map((step) => step.structureId)).toEqual([
      WHAT_SO_WHAT_NOW_WHAT_ID,
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(lsStringSchema.safeParse(string).success).toBe(true);
  });

  it('maps carry-overs between structures, and every mapping names a real artifact', () => {
    for (const string of [kickoffString(), retrospectiveString()]) {
      const plans = plansFor(string, resolve);
      expect(checkCarryOvers(string, plans), string.id).toEqual([]);
      // The first entry carries nothing: there is nothing before it.
      expect(string.steps[0]?.carryOver).toEqual([]);
      for (const [index, step] of string.steps.entries()) {
        if (index === 0) continue;
        expect(step.carryOver.length, `${string.id} entry ${index}`).toBeGreaterThan(0);
        for (const carry of step.carryOver) expect(carry.scope).toBe('own');
      }
    }
  });

  it('refuses a template that moves an artifact the earlier structure never collects', () => {
    const broken = {
      id: 'broken',
      title: 'Broken',
      summary: 'Moves something nobody writes.',
      entries: [
        { structureId: FIFTEEN_PERCENT_SOLUTIONS_ID },
        {
          structureId: ONE_TWO_FOUR_ALL_ID,
          carries: [{ from: 'not-collected', to: 'notes' }],
        },
      ],
    };
    expect(() => buildTemplate(broken)).toThrow(/collects no not-collected/);
  });

  it('refuses a template that moves an artifact into a structure that does not collect it', () => {
    const broken = {
      id: 'broken',
      title: 'Broken',
      summary: 'Moves something into the wrong artifact id.',
      entries: [
        { structureId: IMPROMPTU_NETWORKING_ID },
        {
          structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
          carries: [{ from: 'notes', to: 'not-collected-either' }],
        },
      ],
    };
    expect(() => buildTemplate(broken)).toThrow(/collects no not-collected-either/);
  });

  it('ends each template on a structure that says what happens next', () => {
    for (const string of [kickoffString(), retrospectiveString()]) {
      const last = string.steps[string.steps.length - 1];
      const structure = findStructure(last?.structureId ?? '');
      expect(structure?.summaryScreen, string.id).toBeDefined();
    }
  });
});
