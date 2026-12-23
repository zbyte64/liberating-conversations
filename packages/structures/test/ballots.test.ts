/**
 * ADR 0035 schema contracts: votes budgets (§12), choice and per-card consent (§7, §12), card
 * placement (§2), the sentence composer and per-slot votes (§8), held-by-default ballots with
 * step-end reveal (§3), and the plan fields the summariser writes for them.
 */
import { describe, expect, it } from 'vitest';

import {
  artifactKindSchema,
  CRITICAL_UNCERTAINTIES_ID,
  findStructure,
  ONE_TWO_FOUR_ALL_ID,
  parseLsString,
  readStringFile,
  resolvedHold,
  resolvedReveal,
  stepArtifactSchema,
  structureDefinitionSchema,
  summarizeStructure,
  toStringFile,
  WHAT_SO_WHAT_NOW_WHAT_ID,
  type StructureInput,
} from '../src/index.js';

const TINY_BASE = {
  id: 'democratic-fixture',
  title: 'Democratic fixture',
  summary: 'A structure exercising the democratic primitives.',
  attribution: { authors: 'Tests', url: 'https://example.test/democratic' },
  invitation: 'What should we decide?',
} satisfies Omit<StructureInput, 'steps'>;

type StepInput = StructureInput['steps'][number];

function stepWith(artifacts: StepInput['artifacts']): StepInput {
  return {
    id: 'board',
    title: 'Board',
    prompt: 'Use the board.',
    grouping: { kind: 'all' },
    durationMs: 60_000,
    artifacts,
    visibility: 'all',
  };
}

function structureWith(steps: readonly StepInput[]): StructureInput {
  return { ...TINY_BASE, steps: [...steps] };
}

const CONSENT_OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

const COMPOSER_NOTES = {
  kind: 'notes' as const,
  prefix: 'We will ',
  slots: [
    { id: 'what', label: 'What', prefix: 'do ' },
    { id: 'why', label: 'Why', prefix: 'because ' },
  ],
  sentence: '{what} because {why}',
};

describe('votes budgets (ADR 0035 §12)', () => {
  it('accepts allocation up to 100, defaults step to 1, and requires multiples of step', () => {
    expect(artifactKindSchema.parse({ kind: 'votes' })).toEqual({
      kind: 'votes',
      allocation: 3,
      step: 1,
    });
    expect(
      artifactKindSchema.parse({ kind: 'votes', allocation: 100, step: 10, maxPerEntry: 30 }),
    ).toEqual({ kind: 'votes', allocation: 100, step: 10, maxPerEntry: 30 });
    expect(artifactKindSchema.safeParse({ kind: 'votes', allocation: 101 }).success).toBe(false);
    expect(artifactKindSchema.safeParse({ kind: 'votes', allocation: 25, step: 10 }).success).toBe(
      false,
    );
    expect(
      artifactKindSchema.safeParse({ kind: 'votes', allocation: 30, step: 10, maxPerEntry: 25 })
        .success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({ kind: 'votes', allocation: 30, step: 10, maxPerEntry: 20 })
        .success,
    ).toBe(true);
  });

  it('refuses perSlot in a step with no slotted notes artifact, and accepts it with one', () => {
    const withoutSlots = structureWith([
      stepWith([
        { id: 'notes', kind: { kind: 'notes' }, label: 'Notes' },
        {
          id: 'dots',
          kind: { kind: 'votes', allocation: 4, perSlot: true },
          label: 'Dots',
        },
      ]),
    ]);
    expect(structureDefinitionSchema.safeParse(withoutSlots).success).toBe(false);
    const withSlots = structureWith([
      stepWith([
        { id: 'notes', kind: COMPOSER_NOTES, label: 'Notes' },
        {
          id: 'dots',
          kind: { kind: 'votes', allocation: 4, perSlot: true },
          label: 'Dots',
        },
      ]),
    ]);
    expect(structureDefinitionSchema.safeParse(withSlots).success).toBe(true);
  });
});

describe('choice and consent (ADR 0035 §7, §12; ADR 0044)', () => {
  it('accepts two to eight unique options and requires the consent trio when consent is true', () => {
    const valid = artifactKindSchema.parse({
      kind: 'choice',
      of: 'ideas',
      options: CONSENT_OPTIONS,
      consent: true,
    });
    expect(valid).toMatchObject({ kind: 'choice', of: 'ideas', consent: true });
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No' },
        ],
      }).success,
    ).toBe(true);
    // Duplicate ids.
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'yes', label: 'Again' },
        ],
      }).success,
    ).toBe(false);
    // Too few and too many options.
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: [{ id: 'only', label: 'Only' }],
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: Array.from({ length: 8 }, (_, index) => ({
          id: `option-${index}`,
          label: `Option ${index}`,
        })),
      }).success,
    ).toBe(true);
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: Array.from({ length: 9 }, (_, index) => ({
          id: `option-${index}`,
          label: `Option ${index}`,
        })),
      }).success,
    ).toBe(false);
    // Consent with any other option set.
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: [
          { id: 'agree', label: 'Agree' },
          { id: 'object', label: 'Object' },
        ],
        consent: true,
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'choice',
        of: 'ideas',
        options: [
          { id: 'agree', label: 'Agree' },
          { id: 'not-yet', label: 'Not yet' },
          { id: 'maybe', label: 'Maybe' },
        ],
        consent: true,
      }).success,
    ).toBe(false);
  });

  it('requires of to name a notes artifact of the same step and the scope to be participant', () => {
    const choice = {
      id: 'verdict',
      kind: { kind: 'choice' as const, of: 'ideas', options: CONSENT_OPTIONS },
      label: 'Verdict',
    };
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' }, choice]),
        ]),
      ).success,
    ).toBe(true);
    // The target is not a notes artifact.
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'list' }, label: 'Ideas' }, choice]),
        ]),
      ).success,
    ).toBe(false);
    // The target notes artifact is in another step.
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' }]),
          {
            ...stepWith([choice]),
            id: 'second',
          },
        ]),
      ).success,
    ).toBe(false);
    // Choice is participant-scoped only.
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([
            { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
            { ...choice, scope: 'group' },
          ]),
        ]),
      ).success,
    ).toBe(false);
  });
});

describe('placement (ADR 0035 §2)', () => {
  it('takes one or two unique axes and targets notes of the same step', () => {
    expect(
      artifactKindSchema.safeParse({ kind: 'placement', of: 'ideas', axes: ['x'] }).success,
    ).toBe(true);
    expect(
      artifactKindSchema.safeParse({ kind: 'placement', of: 'ideas', axes: ['x', 'y'] }).success,
    ).toBe(true);
    expect(artifactKindSchema.safeParse({ kind: 'placement', of: 'ideas', axes: [] }).success).toBe(
      false,
    );
    expect(
      artifactKindSchema.safeParse({ kind: 'placement', of: 'ideas', axes: ['x', 'x'] }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({ kind: 'placement', of: 'ideas', axes: ['x', 'y', 'z'] })
        .success,
    ).toBe(false);

    const placement = {
      id: 'places',
      kind: { kind: 'placement' as const, of: 'ideas', axes: ['x', 'y'] },
      label: 'Places',
    };
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' }, placement]),
        ]),
      ).success,
    ).toBe(true);
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([{ id: 'ideas', kind: { kind: 'list' }, label: 'Ideas' }, placement]),
        ]),
      ).success,
    ).toBe(false);
    // Both scopes are allowed; a group placement is not a ballot.
    expect(
      structureDefinitionSchema.safeParse(
        structureWith([
          stepWith([
            { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
            { ...placement, scope: 'group' },
          ]),
        ]),
      ).success,
    ).toBe(true);
  });
});

describe('sentence composer (ADR 0035 §8)', () => {
  it('validates prefix, slot count, unique slot ids and a sentence using every slot once', () => {
    expect(artifactKindSchema.parse(COMPOSER_NOTES)).toMatchObject(COMPOSER_NOTES);
    expect(artifactKindSchema.safeParse({ kind: 'notes', prefix: 'x'.repeat(60) }).success).toBe(
      true,
    );
    expect(artifactKindSchema.safeParse({ kind: 'notes', prefix: 'x'.repeat(61) }).success).toBe(
      false,
    );
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: [{ id: 'one', label: 'One' }],
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: Array.from({ length: 7 }, (_, index) => ({
          id: `slot-${index}`,
          label: `Slot ${index}`,
        })),
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: [
          { id: 'what', label: 'What' },
          { id: 'what', label: 'Again' },
        ],
      }).success,
    ).toBe(false);
    // A sentence needs slots.
    expect(artifactKindSchema.safeParse({ kind: 'notes', sentence: 'Hello' }).success).toBe(false);
    // Every slot exactly once; no unknown placeholder and no duplicate.
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: [
          { id: 'what', label: 'What' },
          { id: 'why', label: 'Why' },
        ],
        sentence: '{what} because {what}',
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: [
          { id: 'what', label: 'What' },
          { id: 'why', label: 'Why' },
        ],
        sentence: '{what}',
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: [
          { id: 'what', label: 'What' },
          { id: 'why', label: 'Why' },
        ],
        sentence: '{what} because {when}',
      }).success,
    ).toBe(false);
    expect(
      artifactKindSchema.safeParse({
        kind: 'notes',
        slots: [
          { id: 'what', label: 'What' },
          { id: 'why', label: 'Why' },
        ],
        sentence: '{what} because {why}',
      }).success,
    ).toBe(true);
  });
});

describe('held and reveal defaults (ADR 0035 §3)', () => {
  it('resolves ballot kinds to held and step-end, and other kinds to not held and release', () => {
    const note = stepArtifactSchema.parse({
      id: 'notes',
      kind: COMPOSER_NOTES,
      label: 'Notes',
    });
    expect(note.held).toBeUndefined();
    expect(resolvedHold(note)).toBe(false);
    expect(resolvedReveal(note)).toBe('release');

    const votes = stepArtifactSchema.parse({
      id: 'dots',
      kind: { kind: 'votes' },
      label: 'Dots',
    });
    expect(resolvedHold(votes)).toBe(true);
    expect(resolvedReveal(votes)).toBe('step-end');

    const choice = stepArtifactSchema.parse({
      id: 'verdict',
      kind: { kind: 'choice', of: 'ideas', options: CONSENT_OPTIONS, consent: true },
      label: 'Verdict',
    });
    expect(resolvedHold(choice)).toBe(true);
    expect(resolvedReveal(choice)).toBe('step-end');

    const participantPlacement = stepArtifactSchema.parse({
      id: 'places',
      kind: { kind: 'placement', of: 'ideas', axes: ['x'] },
      label: 'Places',
    });
    expect(resolvedHold(participantPlacement)).toBe(true);
    expect(resolvedReveal(participantPlacement)).toBe('step-end');

    const groupPlacement = stepArtifactSchema.parse({
      id: 'places',
      kind: { kind: 'placement', of: 'ideas', axes: ['x'] },
      scope: 'group',
      label: 'Places',
    });
    expect(resolvedHold(groupPlacement)).toBe(false);
    expect(resolvedReveal(groupPlacement)).toBe('release');

    const signUp = stepArtifactSchema.parse({
      id: 'claims',
      kind: { kind: 'votes', allocation: 20, maxPerEntry: 1 },
      held: false,
      label: 'Claims',
    });
    expect(signUp.held).toBe(false);
    expect(resolvedHold(signUp)).toBe(false);

    const postponed = stepArtifactSchema.parse({
      id: 'notes',
      kind: { kind: 'notes' },
      reveal: 'step-end',
      label: 'Notes',
    });
    expect(resolvedHold(postponed)).toBe(false);
    expect(resolvedReveal(postponed)).toBe('step-end');
  });

  it('still refuses a rating that is not held, against the resolved value', () => {
    const base = {
      id: 'scores',
      kind: { kind: 'rating' as const, of: 'ideas' },
      label: 'Scores',
    };
    expect(stepArtifactSchema.safeParse(base).success).toBe(false);
    expect(stepArtifactSchema.safeParse({ ...base, held: false }).success).toBe(false);
    expect(stepArtifactSchema.safeParse({ ...base, held: true }).success).toBe(true);
  });

  it('writes resolved held and reveal and the new kind options into the string-file plan', () => {
    const definition = structureDefinitionSchema.parse(
      structureWith([
        stepWith([
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          {
            id: 'notes',
            kind: COMPOSER_NOTES,
            label: 'Statement',
            scope: 'participant',
          },
          {
            id: 'slot-dots',
            kind: { kind: 'votes', allocation: 4, step: 2, maxPerEntry: 2, perSlot: true },
            label: 'Dots',
          },
          {
            id: 'verdict',
            kind: {
              kind: 'choice',
              of: 'ideas',
              options: CONSENT_OPTIONS,
              consent: true,
            },
            label: 'Verdict',
          },
          {
            id: 'places',
            kind: { kind: 'placement', of: 'ideas', axes: ['impact', 'effort'] },
            label: 'Places',
          },
          {
            id: 'group-places',
            kind: { kind: 'placement', of: 'ideas', axes: ['x'] },
            scope: 'group',
            label: 'Group places',
          },
        ]),
      ]),
    );
    const plan = summarizeStructure(definition);
    const artifacts = plan.steps[0]?.artifacts ?? [];
    const notes = artifacts.find((artifact) => artifact.id === 'notes');
    expect(notes).not.toHaveProperty('held');
    expect(notes).not.toHaveProperty('reveal');
    expect(notes).toMatchObject({
      prefix: 'We will ',
      slots: COMPOSER_NOTES.slots,
      sentence: '{what} because {why}',
    });
    expect(artifacts.find((artifact) => artifact.id === 'slot-dots')).toMatchObject({
      held: true,
      reveal: 'step-end',
      jar: 4,
      step: 2,
      maxPerEntry: 2,
      perSlot: true,
    });
    expect(artifacts.find((artifact) => artifact.id === 'verdict')).toMatchObject({
      held: true,
      reveal: 'step-end',
      of: 'ideas',
      options: CONSENT_OPTIONS,
      consent: true,
    });
    expect(artifacts.find((artifact) => artifact.id === 'places')).toMatchObject({
      held: true,
      reveal: 'step-end',
      of: 'ideas',
      axes: ['impact', 'effort'],
    });
    const groupPlaces = artifacts.find((artifact) => artifact.id === 'group-places');
    expect(groupPlaces).not.toHaveProperty('held');
    expect(groupPlaces).toMatchObject({ of: 'ideas', axes: ['x'] });

    // The new fields survive an export/read round trip byte for byte.
    const string = parseLsString({
      id: 'democratic-string',
      title: 'Democratic string',
      summary: 'One structure with the new primitives.',
      invitation: 'What should we decide?',
      steps: [{ structureId: definition.id }],
    });
    const file = toStringFile(string, (id) => (id === definition.id ? definition : undefined));
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file).toEqual(file);
    expect(read.file.structures[0]?.steps[0]?.artifacts).toEqual(artifacts);
  });
});

describe('shipped ballot definitions (ADR 0035 §3)', () => {
  it('leaves What, So What, Now What? claims unheld, and other dots held until step end', () => {
    const claims = findStructure(WHAT_SO_WHAT_NOW_WHAT_ID)
      ?.steps.at(-1)
      ?.artifacts.find((artifact) => artifact.id === 'claims');
    if (!claims) throw new Error('missing claims artifact');
    expect(claims.held).toBe(false);
    expect(resolvedHold(claims)).toBe(false);

    const pickDots = findStructure(ONE_TWO_FOUR_ALL_ID)
      ?.steps.find((step) => step.id === 'foursomes')
      ?.artifacts.find((artifact) => artifact.id === 'pick-dots');
    if (!pickDots) throw new Error('missing pick-dots artifact');
    expect(resolvedHold(pickDots)).toBe(true);
    expect(resolvedReveal(pickDots)).toBe('step-end');

    const axisDots = findStructure(CRITICAL_UNCERTAINTIES_ID)
      ?.steps.find((step) => step.id === 'axes')
      ?.artifacts.find((artifact) => artifact.id === 'axis-dots');
    if (!axisDots) throw new Error('missing axis-dots artifact');
    expect(resolvedHold(axisDots)).toBe(true);
    expect(resolvedReveal(axisDots)).toBe('step-end');
  });
});
