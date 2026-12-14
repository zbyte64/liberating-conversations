import { describe, expect, it } from 'vitest';

import {
  ONE_TWO_FOUR_ALL_ID,
  ECOCYCLE_PLANNING_ID,
  ONE_TWO_FOUR_ALL_URL,
  STRUCTURES,
  ecocyclePlanning,
  findStructure,
  lsStringSchema,
  oneTwoFourAll,
  parseLsString,
  structureDefinitionSchema,
  type StructureInput,
} from '../src/index.js';

describe('1-2-4-All as data', () => {
  it('is the shipped definition, found by its id', () => {
    // Phase 3 ships four v1 structures and the follow-up; 1-2-4-All is still in the library.
    expect(STRUCTURES).toHaveLength(6);
    const parsed = structureDefinitionSchema.parse(oneTwoFourAll);
    expect(findStructure(ONE_TWO_FOUR_ALL_ID)).toEqual(parsed);
    // The shipped definition is the raw data with every default filled in, nothing else.
    expect(parsed.steps[0]?.timer).toEqual({ pausable: true, extendable: true, skippable: true });
    expect(findStructure('no-such-structure')).toBeUndefined();
  });

  it('validates against the structure schema', () => {
    expect(structureDefinitionSchema.safeParse(oneTwoFourAll).success).toBe(true);
  });

  it('runs solo → pairs → foursomes → all, with the declared grouping rules', () => {
    expect(oneTwoFourAll.steps.map((step) => step.id)).toEqual([
      'solo',
      'pairs',
      'foursomes',
      'all',
    ]);
    expect(oneTwoFourAll.steps.map((step) => step.grouping.kind)).toEqual([
      'solo',
      'pairs',
      'merge',
      'all',
    ]);
    const foursomes = oneTwoFourAll.steps[2];
    expect(foursomes?.grouping).toMatchObject({ kind: 'merge', size: 4 });
  });

  it('carries each person’s own notes across every step', () => {
    for (const step of oneTwoFourAll.steps) {
      const notes = (step.artifacts ?? []).find((artifact) => artifact.id === 'notes');
      expect(notes, step.id).toBeDefined();
      expect(notes?.kind, step.id).toEqual({ kind: 'notes' });
      expect(notes?.carry, step.id).toBe('own');
      expect(notes?.scope, step.id).toBe('participant');
    }
  });

  it('keeps solo and pair notes away from agents, and harvests in the open', () => {
    expect(oneTwoFourAll.steps.map((step) => step.visibility)).toEqual([
      'agents-excluded',
      'agents-excluded',
      'agents-excluded',
      'all',
    ]);
  });

  it('has a canonical https link and attribution, and is written in our own words', () => {
    expect(oneTwoFourAll.attribution.url).toBe(ONE_TWO_FOUR_ALL_URL);
    expect(oneTwoFourAll.attribution.url).toMatch(/^https:\/\/www\.liberatingstructures\.com\//);
    expect(oneTwoFourAll.attribution.authors).toMatch(/Lipmanowicz/);
    // Our text never quotes the original site: no long verbatim passage, no "Liberating
    // Structures" boilerplate sentence.
    expect(oneTwoFourAll.summary).not.toMatch(/Copyright|©/i);
    expect(oneTwoFourAll.invitation.length).toBeLessThan(400);
  });

  it('declares a positive duration for every step and a matching total', () => {
    const total = oneTwoFourAll.steps.reduce((sum, step) => sum + step.durationMs, 0);
    expect(total).toBe(oneTwoFourAll.totalDurationMs);
    for (const step of oneTwoFourAll.steps) expect(step.durationMs).toBeGreaterThanOrEqual(1_000);
  });
});

describe('structure schema', () => {
  const base: StructureInput = oneTwoFourAll;

  it('rejects duplicate step ids and duplicate artifact ids within a step', () => {
    const duplicateStep = {
      ...base,
      steps: [base.steps[0], base.steps[0]],
    };
    expect(structureDefinitionSchema.safeParse(duplicateStep).success).toBe(false);

    const duplicateArtifact = {
      ...base,
      steps: [
        {
          ...base.steps[0],
          artifacts: [base.steps[0]?.artifacts?.[0], base.steps[0]?.artifacts?.[0]],
        },
      ],
    };
    expect(structureDefinitionSchema.safeParse(duplicateArtifact).success).toBe(false);
  });

  it('rejects inverted group ranges and empty step lists', () => {
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [{ ...base.steps[0], grouping: { kind: 'groupsOf', min: 6, max: 4 } }],
      }).success,
    ).toBe(false);
    expect(structureDefinitionSchema.safeParse({ ...base, steps: [] }).success).toBe(false);
  });

  it('requires an https canonical link', () => {
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        attribution: { authors: 'Somebody', url: 'http://example.test/' },
      }).success,
    ).toBe(false);
  });

  it('defaults the timer, carry and visibility fields', () => {
    const parsed = structureDefinitionSchema.parse({
      id: 'tiny',
      title: 'Tiny',
      summary: 'One step.',
      attribution: { authors: 'Us', url: 'https://example.test/' },
      invitation: 'Say hello.',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Think.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [{ id: 'notes', kind: { kind: 'notes' }, label: 'Notes' }],
        },
      ],
    });
    expect(parsed.steps[0]?.rounds).toBe(1);
    expect(parsed.steps[0]?.timer).toEqual({ pausable: true, extendable: true, skippable: true });
    expect(parsed.steps[0]?.visibility).toBe('group');
    expect(parsed.steps[0]?.artifacts[0]).toMatchObject({ scope: 'participant', carry: 'own' });
  });

  /** The smallest valid definition, so a schema test names one field at a time. */
  const tiny = (step: Record<string, unknown> = {}) => ({
    id: 'tiny',
    title: 'Tiny',
    summary: 'One step.',
    attribution: { authors: 'Us', url: 'https://example.test/' },
    invitation: 'Say hello.',
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Think.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [{ id: 'notes', kind: { kind: 'notes' }, label: 'Notes' }],
        ...step,
      },
    ],
  });

  it('declares a surface by component name and an optional artifact list', () => {
    const parsed = structureDefinitionSchema.parse(
      tiny({ surface: { component: 'merge-ladder', artifacts: ['notes'] } }),
    );
    expect(parsed.steps[0]?.surface).toEqual({ component: 'merge-ladder', artifacts: ['notes'] });
  });

  it('leaves a step with no declared surface without one', () => {
    expect(structureDefinitionSchema.parse(tiny()).steps[0]?.surface).toBeUndefined();
  });

  it('refuses an unknown surface component and a bad artifact id', () => {
    expect(
      structureDefinitionSchema.safeParse(tiny({ surface: { component: 'whiteboard' } })).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse(
        tiny({ surface: { component: 'merge-ladder', artifacts: ['Not An Id'] } }),
      ).success,
    ).toBe(false);
  });

  it('defaults a submission to not held, and keeps a declared hold', () => {
    const parsed = structureDefinitionSchema.parse(tiny());
    expect(parsed.steps[0]?.artifacts[0]?.held).toBe(false);
    const held = structureDefinitionSchema.parse({
      ...tiny(),
      steps: [
        {
          ...tiny().steps[0],
          artifacts: [{ id: 'ideas', kind: { kind: 'notes' }, label: 'Our idea', held: true }],
        },
      ],
    });
    expect(held.steps[0]?.artifacts[0]?.held).toBe(true);
  });
});

describe('LS string schema', () => {
  const string = {
    id: 'retro-one-two-four',
    title: 'Retro 1-2-4-All',
    summary: 'A retro that starts from what everyone noticed.',
    invitation: 'What surprised you this week?',
    steps: [{ structureId: ONE_TWO_FOUR_ALL_ID, carryOver: [] }],
  };

  it('accepts a string of one structure and freezes the result', () => {
    const parsed = parseLsString(string);
    expect(parsed.steps).toHaveLength(1);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.steps[0])).toBe(true);
  });

  it('rejects a first entry that carries from nothing', () => {
    const bad = {
      ...string,
      steps: [
        {
          structureId: ONE_TWO_FOUR_ALL_ID,
          carryOver: [{ fromArtifact: 'notes', toArtifact: 'notes' }],
        },
      ],
    };
    expect(lsStringSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects an empty string and bad identifiers', () => {
    expect(lsStringSchema.safeParse({ ...string, steps: [] }).success).toBe(false);
    expect(lsStringSchema.safeParse({ ...string, steps: [{ structureId: 'x' }] }).success).toBe(
      false,
    );
  });
});

describe('the Ecocycle board as data', () => {
  // A fresh copy of the shipped definition per case, so a mutation never leaks between them.
  const copy = (): StructureInput => structuredClone(ecocyclePlanning);
  const step = (input: StructureInput, index: number) => {
    const found = input.steps[index];
    if (!found) throw new Error(`no step ${index}`);
    return found;
  };
  const actionsOf = (input: StructureInput) => {
    const found = step(input, 4).artifacts?.find((artifact) => artifact.id === 'actions');
    if (!found) throw new Error('no actions artifact');
    return found;
  };

  it('is found by its id and validates against the structure schema', () => {
    expect(findStructure(ECOCYCLE_PLANNING_ID)?.id).toBe(ECOCYCLE_PLANNING_ID);
    expect(structureDefinitionSchema.safeParse(ecocyclePlanning).success).toBe(true);
  });

  it('rejects a template-board surface without a template', () => {
    const input = copy();
    delete step(input, 0).surface?.template;
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects a template on a surface that is not a template board', () => {
    const input = copy();
    step(input, 0).surface = { component: 'chatterfall', template: 'ecocycle' };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects a highlight zone the template does not have', () => {
    const input = copy();
    step(input, 3).surface = {
      component: 'template-board',
      template: 'ecocycle',
      highlight: ['no-such-zone'],
    };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects an attachTo that names no artifact of the step', () => {
    const input = copy();
    actionsOf(input).kind = { kind: 'notes', attachTo: 'ghost' };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects an attachTo that names the artifact itself', () => {
    const input = copy();
    actionsOf(input).kind = { kind: 'notes', attachTo: 'actions' };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects an attachTo on an artifact that is not notes', () => {
    const input = copy();
    actionsOf(input).kind = { kind: 'list', attachTo: 'activities' } as never;
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });
});
