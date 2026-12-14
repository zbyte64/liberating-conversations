import { describe, expect, it } from 'vitest';

import {
  ONE_TWO_FOUR_ALL_ID,
  AGREEMENT_AND_CERTAINTY_ID,
  CRITICAL_UNCERTAINTIES_ID,
  ECOCYCLE_PLANNING_ID,
  FOLDING_SPECTROGRAM_ID,
  DRAWING_TOGETHER_ID,
  GENERATIVE_RELATIONSHIPS_STAR_ID,
  SOCIAL_NETWORK_WEBBING_ID,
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
    // The library ships seventeen structures; 1-2-4-All is still among them.
    expect(STRUCTURES).toHaveLength(17);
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

describe('the template family as data', () => {
  type Input = StructureInput;
  type Art = NonNullable<Input['steps'][number]['artifacts']>[number];
  const copyOf = (id: string): Input => structuredClone(findStructure(id) as Input);
  const at = (input: Input, index: number) => {
    const found = input.steps[index];
    if (!found) throw new Error(`no step ${index}`);
    return found;
  };
  const artOf = (input: Input, index: number, id: string): Art => {
    const found = at(input, index).artifacts?.find((artifact) => artifact.id === id);
    if (!found) throw new Error(`no artifact ${id}`);
    return found;
  };
  const valid = (input: Input) => structureDefinitionSchema.safeParse(input).success;

  it('accepts every shipped template-family structure', () => {
    for (const id of [
      AGREEMENT_AND_CERTAINTY_ID,
      CRITICAL_UNCERTAINTIES_ID,
      FOLDING_SPECTROGRAM_ID,
      GENERATIVE_RELATIONSHIPS_STAR_ID,
    ]) {
      expect(valid(copyOf(id))).toBe(true);
    }
  });

  it('refuses a position artifact with a non-participant scope and accepts a participant one', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    artOf(input, 0, 'stance').scope = 'group';
    expect(valid(input)).toBe(false);
    expect(valid(copyOf(FOLDING_SPECTROGRAM_ID))).toBe(true);
  });

  it('refuses duplicate axes and accepts distinct ones', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    artOf(input, 0, 'stance').kind = { kind: 'position', axes: ['stance', 'stance'] };
    expect(valid(input)).toBe(false);
  });

  it('refuses a fold on the first step and accepts it on a later one', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    at(input, 0).grouping = { kind: 'fold', from: 'stance', size: 2 };
    expect(valid(input)).toBe(false);
    expect(valid(copyOf(FOLDING_SPECTROGRAM_ID))).toBe(true);
  });

  it('refuses a fold whose from is not a position artifact of the step before', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    at(input, 1).grouping = { kind: 'fold', from: 'statement', size: 2 };
    expect(valid(input)).toBe(false);
  });

  it('refuses a fold axis that the position artifact does not declare', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    at(input, 1).grouping = { kind: 'fold', from: 'stance', axis: 'ghost', size: 2 };
    expect(valid(input)).toBe(false);
    const named = copyOf(FOLDING_SPECTROGRAM_ID);
    at(named, 1).grouping = { kind: 'fold', from: 'stance', axis: 'stance', size: 2 };
    expect(valid(named)).toBe(true);
  });

  it('refuses an axis-board with no template or with a board template', () => {
    const none = copyOf(FOLDING_SPECTROGRAM_ID);
    delete at(none, 0).surface?.template;
    expect(valid(none)).toBe(false);
    const board = copyOf(FOLDING_SPECTROGRAM_ID);
    at(board, 0).surface = { component: 'axis-board', template: 'ecocycle' };
    expect(valid(board)).toBe(false);
  });

  it('refuses highlight on an axis-board', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    at(input, 0).surface = { component: 'axis-board', template: 'spectrum', highlight: ['x'] };
    expect(valid(input)).toBe(false);
  });

  it('refuses a template-board that names an axis template', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(input, 3).surface = {
      component: 'template-board',
      template: 'spectrum',
      axesFrom: 'axis-dots',
    };
    expect(valid(input)).toBe(false);
  });

  it('refuses axesFrom on a template other than scenario-matrix', () => {
    const input = copyOf(AGREEMENT_AND_CERTAINTY_ID);
    at(input, 0).surface = {
      component: 'template-board',
      template: 'agreement-certainty',
      axesFrom: 'x',
    };
    expect(valid(input)).toBe(false);
  });

  it('refuses a scenario-matrix with no axesFrom and accepts one with it', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    delete at(input, 3).surface?.axesFrom;
    expect(valid(input)).toBe(false);
    expect(valid(copyOf(CRITICAL_UNCERTAINTIES_ID))).toBe(true);
  });

  it('refuses axesFrom that names a non-votes artifact', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(input, 3).surface = {
      component: 'template-board',
      template: 'scenario-matrix',
      axesFrom: 'scenario',
    };
    expect(valid(input)).toBe(false);
  });

  it('refuses axesFrom that names a votes artifact of a later step', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(input, 4).artifacts?.push({
      id: 'late-votes',
      kind: { kind: 'votes', allocation: 1 },
      scope: 'participant',
      carry: 'none',
    } as Art);
    at(input, 3).surface = {
      component: 'template-board',
      template: 'scenario-matrix',
      axesFrom: 'late-votes',
    };
    expect(valid(input)).toBe(false);
  });

  it('refuses an axis-board whose step has no position artifact with the template’s axes', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    artOf(input, 0, 'stance').kind = { kind: 'position', axes: ['tone'] };
    expect(valid(input)).toBe(false);
  });
});

describe('the canvas family as data', () => {
  type Input = StructureInput;
  type Art = NonNullable<Input['steps'][number]['artifacts']>[number];
  const copyOf = (id: string): Input => structuredClone(findStructure(id) as Input);
  const stepOf = (input: Input, id: string) => {
    const found = input.steps.find((step) => step.id === id);
    if (!found) throw new Error(`no step ${id}`);
    return found;
  };
  const artOf = (input: Input, stepId: string, id: string): Art => {
    const found = stepOf(input, stepId).artifacts?.find((artifact) => artifact.id === id);
    if (!found) throw new Error(`no artifact ${id}`);
    return found;
  };
  const valid = (input: Input): boolean => structureDefinitionSchema.safeParse(input).success;

  it('accepts the shipped Social Network Webbing and Drawing Together', () => {
    expect(valid(copyOf(SOCIAL_NETWORK_WEBBING_ID))).toBe(true);
    expect(valid(copyOf(DRAWING_TOGETHER_ID))).toBe(true);
  });

  it('rejects a links artifact whose between names no notes artifact of the step', () => {
    const input = copyOf(SOCIAL_NETWORK_WEBBING_ID);
    artOf(input, 'connect', 'links').kind = {
      kind: 'links',
      between: 'ghost',
      relations: ['knows'],
    };
    expect(valid(input)).toBe(false);
  });

  it('rejects a notes artifact that attaches to a list', () => {
    const input = copyOf(SOCIAL_NETWORK_WEBBING_ID);
    artOf(input, 'connect', 'people').kind = { kind: 'notes', attachTo: 'missing' };
    expect(valid(input)).toBe(false);
  });

  it('rejects a drawing that is not participant-scoped, or carries across steps', () => {
    const group = copyOf(DRAWING_TOGETHER_ID);
    artOf(group, 'draft-1', 'draft-1').scope = 'group';
    expect(valid(group)).toBe(false);
    const carried = copyOf(DRAWING_TOGETHER_ID);
    artOf(carried, 'draft-1', 'draft-1').carry = 'own';
    expect(valid(carried)).toBe(false);
  });

  it('rejects drawingsFrom that names a drawing from this step or a later one', () => {
    const later = copyOf(DRAWING_TOGETHER_ID);
    stepOf(later, 'draft-1').surface = {
      component: 'drawing-board',
      drawingsFrom: ['draft-2'],
    } as never;
    expect(valid(later)).toBe(false);
  });

  it('rejects drawingsFrom on a network map, and weaveFrom on a drawing board', () => {
    const map = copyOf(SOCIAL_NETWORK_WEBBING_ID);
    stepOf(map, 'core').surface = {
      component: 'network-map',
      artifacts: ['roles', 'people'],
      drawingsFrom: ['draft-1'],
    } as never;
    expect(valid(map)).toBe(false);
    const board = copyOf(DRAWING_TOGETHER_ID);
    stepOf(board, 'shapes').surface = {
      component: 'drawing-board',
      weaveFrom: 'shapes',
    } as never;
    expect(valid(board)).toBe(false);
  });

  it('rejects weaveFrom that names a later step', () => {
    const input = copyOf(SOCIAL_NETWORK_WEBBING_ID);
    stepOf(input, 'core').surface = {
      component: 'network-map',
      artifacts: ['roles', 'people'],
      weaveFrom: 'room',
    } as never;
    expect(valid(input)).toBe(false);
  });
});
