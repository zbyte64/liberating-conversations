/**
 * Starter templates (Phase 3): the two strings the roadmap names, built from the shipped
 * definitions, valid against the string schema, with carry-overs that point at artifacts the
 * structures really collect.
 */
import { describe, expect, it } from 'vitest';

import {
  CREATIVE_DESTRUCTION_ID,
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  IMPROMPTU_NETWORKING_ID,
  KICKOFF_TEMPLATE_ID,
  MIN_SPECS_ID,
  ONE_TWO_FOUR_ALL_ID,
  RETROSPECTIVE_TEMPLATE_ID,
  SHIFT_AND_SHARE_ID,
  SPIRAL_JOURNAL_ID,
  TEMPLATES,
  WHAT_SO_WHAT_NOW_WHAT_ID,
  buildTemplate,
  checkCarryOvers,
  defaultCarryOver,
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
        for (const carry of step.carryOver) expect(carry.scope).toBe('own');
      }
    }
  });

  it('carries only the previous structure’s harvest output into the next one', () => {
    // Kickoff: Impromptu Networking's harvest is spoken, so 1-2-4-All starts empty; 15%
    // Solutions starts from the released wall of ideas, not every raw note of 1-2-4-All.
    const kickoff = kickoffString();
    expect(kickoff.steps[1]?.carryOver).toEqual([]);
    expect(kickoff.steps[2]?.carryOver).toEqual([
      { fromArtifact: 'ideas', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    // Retrospective: the Now What commitments feed 15% Solutions' first cards.
    expect(retrospectiveString().steps[1]?.carryOver).toEqual([
      { fromArtifact: 'next-step', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    // The same pair produces the same default mapping from the library helper.
    expect(defaultCarryOver(ONE_TWO_FOUR_ALL_ID, FIFTEEN_PERCENT_SOLUTIONS_ID)).toEqual({
      fromArtifact: 'ideas',
      toArtifact: 'solo-notes',
      scope: 'own',
    });
    expect(defaultCarryOver(WHAT_SO_WHAT_NOW_WHAT_ID, FIFTEEN_PERCENT_SOLUTIONS_ID)).toEqual({
      fromArtifact: 'next-step',
      toArtifact: 'solo-notes',
      scope: 'own',
    });
    // A structure whose first step is facilitator framing is not seeded with earlier notes.
    expect(defaultCarryOver(SPIRAL_JOURNAL_ID, CREATIVE_DESTRUCTION_ID)).toBeUndefined();
    expect(defaultCarryOver(SHIFT_AND_SHARE_ID, MIN_SPECS_ID)).toBeUndefined();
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
