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
  resolveBoardText,
  resolvedHold,
  resolvedReveal,
  stepArtifactSchema,
  stepBoard,
  structureDefinitionSchema,
  surfaceSchema,
  type Layout,
  type StructureInput,
} from '../src/index.js';

describe('1-2-4-All as data', () => {
  it('is the shipped definition, found by its id', () => {
    // The library ships twenty-seven structures; 1-2-4-All is still among them.
    expect(STRUCTURES).toHaveLength(27);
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

  it('leaves held and reveal unresolved in the definition and resolves them from the kind', () => {
    const parsed = structureDefinitionSchema.parse(tiny());
    const note = parsed.steps[0]?.artifacts[0];
    if (!note) throw new Error('the tiny structure has no artifact');
    expect(note.held).toBeUndefined();
    expect(note.reveal).toBeUndefined();
    expect(resolvedHold(note)).toBe(false);
    expect(resolvedReveal(note)).toBe('release');
    const held = structureDefinitionSchema.parse({
      ...tiny(),
      steps: [
        {
          ...tiny().steps[0],
          artifacts: [{ id: 'ideas', kind: { kind: 'notes' }, label: 'Our idea', held: true }],
        },
      ],
    });
    const heldNote = held.steps[0]?.artifacts[0];
    if (!heldNote) throw new Error('the held structure has no artifact');
    expect(heldNote.held).toBe(true);
    expect(resolvedHold(heldNote)).toBe(true);
    expect(resolvedReveal(heldNote)).toBe('release');

    const votes = stepArtifactSchema.parse({
      id: 'dots',
      kind: { kind: 'votes' },
      label: 'Dots',
    });
    expect(resolvedHold(votes)).toBe(true);
    expect(resolvedReveal(votes)).toBe('step-end');
    const signUp = stepArtifactSchema.parse({
      id: 'claims',
      kind: { kind: 'votes' },
      label: 'Claims',
      held: false,
    });
    expect(resolvedHold(signUp)).toBe(false);
    const consent = stepArtifactSchema.parse({
      id: 'consent',
      kind: {
        kind: 'choice',
        of: 'ideas',
        options: [
          { id: 'agree', label: 'Agree' },
          { id: 'not-yet', label: 'Not yet' },
          { id: 'object', label: 'Object' },
        ],
        consent: true,
      },
      label: 'Consent',
    });
    expect(resolvedHold(consent)).toBe(true);
    expect(resolvedReveal(consent)).toBe('step-end');
    const groupPlacement = stepArtifactSchema.parse({
      id: 'places',
      kind: { kind: 'placement', of: 'ideas', axes: ['x'] },
      scope: 'group',
      label: 'Places',
    });
    expect(resolvedHold(groupPlacement)).toBe(false);
    expect(resolvedReveal(groupPlacement)).toBe('release');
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

  it('draws on its SVG board and declares the phases and traps on its notes artifact', () => {
    const parsed = structureDefinitionSchema.parse(ecocyclePlanning);
    expect(parsed.boards?.map((board) => board.id)).toEqual(['ecocycle']);
    expect(parsed.boards?.[0]?.svg).toContain('data-zone="rigidity-trap"');
    const solo = parsed.steps[0];
    expect(solo?.surface?.board).toBe('ecocycle');
    expect(solo?.surface?.layout).toBeUndefined();
    const activities = solo?.artifacts.find((artifact) => artifact.id === 'activities');
    expect(
      activities?.kind.kind === 'notes' ? activities.kind.zones?.map((zone) => zone.id) : [],
    ).toEqual([
      'renewal',
      'maturity',
      'creative-destruction',
      'birth',
      'rigidity-trap',
      'scarcity-trap',
    ]);
  });

  it('rejects a template-board surface without a layout or a board', () => {
    const input = copy();
    delete step(input, 0).surface?.board;
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects a layout on a surface that is not a template board', () => {
    const input = copy();
    step(input, 0).surface = {
      component: 'chatterfall',
      layout: { kind: 'grid', columns: [{ id: 'one', label: 'One' }] },
    };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects a highlight zone no notes artifact of the step declares', () => {
    const input = copy();
    const surface = step(input, 3).surface;
    if (surface === undefined) throw new Error('the traps step has a surface');
    surface.highlight = ['no-such-zone'];
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('rejects an attachTo that names no artifact of the step', () => {
    const input = copy();
    actionsOf(input).kind = { kind: 'notes', attachTo: 'ghost' };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(false);
  });

  it('accepts an attachTo that names the artifact itself, with an optional chain depth', () => {
    const input = copy();
    actionsOf(input).kind = { kind: 'notes', attachTo: 'actions', depth: 4 };
    expect(structureDefinitionSchema.safeParse(input).success).toBe(true);
    const deep = copy();
    actionsOf(deep).kind = { kind: 'notes', attachTo: 'actions', depth: 13 };
    expect(structureDefinitionSchema.safeParse(deep).success).toBe(false);
    const misplaced = copy();
    actionsOf(misplaced).kind = { kind: 'notes', attachTo: 'activities', depth: 3 };
    expect(structureDefinitionSchema.safeParse(misplaced).success).toBe(false);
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

  it('refuses an axis-board with no board or with a card-board layout', () => {
    const none = copyOf(FOLDING_SPECTROGRAM_ID);
    delete at(none, 0).surface?.board;
    expect(valid(none)).toBe(false);
    const board = copyOf(AGREEMENT_AND_CERTAINTY_ID);
    at(board, 0).surface = {
      component: 'axis-board',
      layout: { kind: 'grid', columns: [{ id: 'one', label: 'One' }] },
    };
    expect(valid(board)).toBe(false);
  });

  it('refuses highlight on an axis-board', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    const board = at(input, 0).surface?.board;
    if (board === undefined) throw new Error('the spectrogram step draws a board');
    at(input, 0).surface = { component: 'axis-board', board, highlight: ['x'] };
    expect(valid(input)).toBe(false);
  });

  it('refuses a template-board that names an axis layout', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(input, 3).surface = {
      component: 'template-board',
      layout: { kind: 'spectrum', id: 'stance', low: 'No', high: 'Yes' },
    };
    expect(valid(input)).toBe(false);
  });

  const plane: Extract<Layout, { kind: 'plane' }> = {
    kind: 'plane' as const,
    x: { id: 'x', low: 'less', high: 'more' },
    y: { id: 'y', low: 'less', high: 'more' },
    quadrants: [
      { id: 'top-left', label: 'A' },
      { id: 'top-right', label: 'B' },
      { id: 'bottom-left', label: 'C' },
      { id: 'bottom-right', label: 'D' },
    ],
  };

  it('refuses axesFrom outside a plane layout and inside a non-plane layout', () => {
    const input = copyOf(AGREEMENT_AND_CERTAINTY_ID);
    const board = at(input, 0).surface?.board;
    if (board === undefined) throw new Error('the Agreement step draws a board');
    at(input, 0).surface = { component: 'template-board', board, axesFrom: 'x' } as never;
    expect(valid(input)).toBe(false);
    const scene = copyOf(AGREEMENT_AND_CERTAINTY_ID);
    at(scene, 0).surface = {
      component: 'template-board',
      layout: { kind: 'grid', columns: [{ id: 'one', label: 'One' }], axesFrom: 'x' } as never,
    };
    expect(valid(scene)).toBe(false);
  });

  it('accepts a plane layout without axesFrom as well as with it', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(input, 3).surface = {
      component: 'template-board',
      layout: { ...plane, axesFrom: 'axis-dots' },
    };
    expect(valid(input)).toBe(true);
    const without = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(without, 3).surface = { component: 'template-board', layout: plane };
    expect(valid(without)).toBe(true);
  });

  it('refuses axesFrom that names a non-votes artifact', () => {
    const input = copyOf(CRITICAL_UNCERTAINTIES_ID);
    at(input, 3).surface = {
      component: 'template-board',
      layout: { ...plane, axesFrom: 'uncertainties' },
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
      layout: { ...plane, axesFrom: 'late-votes' },
    };
    expect(valid(input)).toBe(false);
  });

  it('refuses an axis-board whose step has no position artifact with the spectrum axis', () => {
    const input = copyOf(FOLDING_SPECTROGRAM_ID);
    artOf(input, 0, 'stance').kind = { kind: 'position', axes: ['tone'] };
    expect(valid(input)).toBe(false);
  });

  it('refuses an axis-board whose radial axes do not match the position artifact', () => {
    const input = copyOf(GENERATIVE_RELATIONSHIPS_STAR_ID);
    artOf(input, 0, 'star').kind = {
      kind: 'position',
      axes: ['separateness', 'tuning', 'action', 'tone'],
    };
    expect(valid(input)).toBe(false);
  });
});

describe('board layouts as data (ADR 0035 §1)', () => {
  const grid = {
    kind: 'grid' as const,
    columns: [{ id: 'now', label: 'Now' }],
    rows: [
      { id: 'ours', label: 'Ours' },
      { id: 'theirs', label: 'Theirs' },
    ],
  };
  const plane = {
    kind: 'plane' as const,
    x: { id: 'effort', low: 'Easy', high: 'Hard' },
    y: { id: 'impact', low: 'Low', high: 'High' },
    quadrants: [
      { id: 'top-left', label: 'Quick wins' },
      { id: 'top-right', label: 'Big bets' },
      { id: 'bottom-left', label: 'Fill-ins' },
      { id: 'bottom-right', label: 'Thanksless' },
    ],
  };

  it('names a grid cell <row>-<column> for highlight and rejects a bare row id', () => {
    expect(
      surfaceSchema.safeParse({
        component: 'template-board',
        layout: grid,
        highlight: ['ours-now'],
      }).success,
    ).toBe(true);
    expect(
      surfaceSchema.safeParse({
        component: 'template-board',
        layout: grid,
        highlight: ['ours'],
      }).success,
    ).toBe(false);
  });

  it('accepts the layouts wave 2 surfaces declare and refuses the wrong kind', () => {
    expect(surfaceSchema.safeParse({ component: 'topic-queue', layout: grid }).success).toBe(true);
    expect(surfaceSchema.safeParse({ component: 'topic-queue', layout: plane }).success).toBe(
      false,
    );
    expect(surfaceSchema.safeParse({ component: 'placement-board', layout: plane }).success).toBe(
      true,
    );
    expect(surfaceSchema.safeParse({ component: 'placement-board', layout: grid }).success).toBe(
      false,
    );
    expect(surfaceSchema.safeParse({ component: 'network-map', layout: plane }).success).toBe(true);
    expect(
      surfaceSchema.safeParse({
        component: 'chain-ladder',
        layout: { kind: 'chain', direction: 'down' },
      }).success,
    ).toBe(true);
    expect(surfaceSchema.safeParse({ component: 'chain-ladder' }).success).toBe(true);
    expect(surfaceSchema.safeParse({ component: 'chain-ladder', direction: 'left' }).success).toBe(
      true,
    );
    expect(surfaceSchema.safeParse({ component: 'chain-ladder', layout: grid }).success).toBe(
      false,
    );
    expect(
      surfaceSchema.safeParse({ component: 'chain-ladder', direction: 'around' }).success,
    ).toBe(false);
    expect(
      surfaceSchema.safeParse({ component: 'topic-queue', layout: grid, direction: 'down' })
        .success,
    ).toBe(false);
    expect(
      surfaceSchema.safeParse({
        component: 'template-board',
        layout: { kind: 'chain', direction: 'down' },
      }).success,
    ).toBe(false);
  });

  it('accepts a scene with exactly its fixed zones and refuses missing or unknown ones', () => {
    const spiral = {
      kind: 'scene' as const,
      scene: 'spiral' as const,
      zones: [
        { id: 'top-left', label: 'Protect' },
        { id: 'top-right', label: 'Resist' },
        { id: 'bottom-right', label: 'Invent' },
        { id: 'bottom-left', label: 'Let go' },
      ],
    };
    expect(surfaceSchema.safeParse({ component: 'template-board', layout: spiral }).success).toBe(
      true,
    );
    expect(
      surfaceSchema.safeParse({
        component: 'template-board',
        layout: { ...spiral, zones: spiral.zones.slice(0, 3) },
      }).success,
    ).toBe(false);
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

describe('SVG boards and stored zones (ADR 0040 §5–§7)', () => {
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g data-zone="open"><text data-text="zone.open">Open</text></g></svg>';

  const boarded = (): StructureInput => ({
    id: 'boarded',
    title: 'Boarded',
    summary: 'A structure whose second step draws an SVG board.',
    attribution: { authors: 'Us', url: 'https://example.test/boarded' },
    invitation: 'What is on the board?',
    boards: [
      {
        id: 'field',
        title: 'The field',
        svg: SVG,
        axes: [{ id: 'impact', label: 'Impact', low: 'Low', high: 'High' }],
        slots: [
          { id: 'top', from: { artifact: 'dots', rank: 1 } },
          { id: 'note', text: 'A note' },
        ],
      },
    ],
    steps: [
      {
        id: 'write',
        title: 'Write',
        prompt: 'Dot the ideas.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 3 },
            label: 'Dots',
            carry: 'none',
          },
        ],
      },
      {
        id: 'map',
        title: 'Map',
        prompt: 'Place the ideas on the field.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: {
              kind: 'notes',
              zones: [
                { id: 'open', label: 'Open', prompt: 'What is open?' },
                { id: 'closed', label: 'Closed' },
              ],
            },
            label: 'Ideas',
          },
          {
            id: 'places',
            kind: { kind: 'placement', of: 'ideas', axes: ['impact'] },
            label: 'Places',
          },
        ],
        surface: {
          component: 'template-board',
          board: 'field',
          highlight: ['open'],
          activeZone: 'open',
        },
      },
    ],
  });

  const valid = (input: unknown): boolean => structureDefinitionSchema.safeParse(input).success;

  it('accepts a definition with a board, declared axes, slots and zones', () => {
    const parsed = structureDefinitionSchema.parse(boarded());
    const board = stepBoard(parsed, parsed.steps[1] as (typeof parsed.steps)[number]);
    expect(board?.id).toBe('field');
    expect(stepBoard(parsed, parsed.steps[0] as (typeof parsed.steps)[number])).toBeUndefined();
  });

  it('refuses a surface.board that names no declared board', () => {
    const input = boarded();
    const step = input.steps[1];
    if (step?.surface === undefined) throw new Error('the map step has a surface');
    step.surface.board = 'ghost';
    expect(valid(input)).toBe(false);
  });

  it('refuses a highlight or active zone no notes artifact of the step declares', () => {
    const highlighted = boarded();
    const highlightStep = highlighted.steps[1];
    if (highlightStep?.surface === undefined) throw new Error('the map step has a surface');
    highlightStep.surface.highlight = ['ghost'];
    expect(valid(highlighted)).toBe(false);

    const active = boarded();
    const activeStep = active.steps[1];
    if (activeStep?.surface === undefined) throw new Error('the map step has a surface');
    activeStep.surface.activeZone = 'closed-elsewhere';
    expect(valid(active)).toBe(false);
  });

  it('refuses a surface that names both a board and a layout', () => {
    const input = boarded();
    const step = input.steps[1];
    if (step?.surface === undefined) throw new Error('the map step has a surface');
    step.surface.layout = { kind: 'grid', columns: [{ id: 'one', label: 'One' }] };
    expect(valid(input)).toBe(false);
  });

  it('refuses an oversized SVG and markup that does not start with <svg', () => {
    const oversized = boarded();
    const big = oversized.boards?.[0];
    if (big === undefined) throw new Error('the boarded definition has a board');
    big.svg = `<svg>${'x'.repeat(48 * 1024 + 1)}</svg>`;
    expect(valid(oversized)).toBe(false);

    const notSvg = boarded();
    const wrong = notSvg.boards?.[0];
    if (wrong === undefined) throw new Error('the boarded definition has a board');
    wrong.svg = '<div>not a board</div>';
    expect(valid(notSvg)).toBe(false);
  });

  it('accepts an XML declaration and comments before the root <svg>', () => {
    const input = boarded();
    const board = input.boards?.[0];
    if (board === undefined) throw new Error('the boarded definition has a board');
    board.svg = `<?xml version="1.0"?>\n<!-- drawn by hand -->\n${SVG}`;
    expect(valid(input)).toBe(true);
  });

  it('refuses an axis a position or placement artifact uses that the board does not declare', () => {
    const input = boarded();
    const map = input.steps[1];
    const places = map?.artifacts?.find((artifact) => artifact.id === 'places');
    if (places === undefined) throw new Error('the map step has a placement artifact');
    places.kind = { kind: 'placement', of: 'ideas', axes: ['ghost'] };
    expect(valid(input)).toBe(false);
  });

  it('refuses a slot that draws from a non-votes artifact or a later step', () => {
    const nonVotes = boarded();
    const nonVotesBoard = nonVotes.boards?.[0];
    if (nonVotesBoard === undefined) throw new Error('the boarded definition has a board');
    nonVotesBoard.slots = [{ id: 'top', from: { artifact: 'ideas', rank: 1 } }];
    expect(valid(nonVotes)).toBe(false);

    const later = boarded();
    const laterBoard = later.boards?.[0];
    if (laterBoard === undefined) throw new Error('the boarded definition has a board');
    laterBoard.slots = [{ id: 'top', from: { artifact: 'dots', rank: 1 } }];
    const first = later.steps[0];
    if (first?.artifacts === undefined) throw new Error('the write step has artifacts');
    first.surface = { component: 'template-board', board: 'field' };
    expect(valid(later)).toBe(false);
  });

  it('resolves every data-text reference and returns undefined for unknown ones', () => {
    const parsed = structureDefinitionSchema.parse(boarded());
    const board = stepBoard(parsed, parsed.steps[1] as (typeof parsed.steps)[number]);
    if (board === undefined) throw new Error('the map step draws the field board');
    const notes = parsed.steps[1]?.artifacts.find((artifact) => artifact.kind.kind === 'notes');
    const zones = notes?.kind.kind === 'notes' ? (notes.kind.zones ?? []) : [];
    const ctx = {
      zones,
      board,
      slotText: (id: string) => (id === 'top' ? 'Top dotted card' : undefined),
    };
    expect(resolveBoardText('zone.open', ctx)).toBe('Open');
    expect(resolveBoardText('zone.open.prompt', ctx)).toBe('What is open?');
    expect(resolveBoardText('zone.closed.prompt', ctx)).toBeUndefined();
    expect(resolveBoardText('axis.impact.label', ctx)).toBe('Impact');
    expect(resolveBoardText('axis.impact.low', ctx)).toBe('Low');
    expect(resolveBoardText('axis.impact.high', ctx)).toBe('High');
    expect(resolveBoardText('slot.top', ctx)).toBe('Top dotted card');
    for (const ref of [
      'zone.ghost',
      'zone.ghost.prompt',
      'axis.ghost.label',
      'axis.impact.unknown',
      'slot.ghost',
      'note.open',
      '',
    ]) {
      expect(resolveBoardText(ref, ctx), ref).toBeUndefined();
    }
  });
});
