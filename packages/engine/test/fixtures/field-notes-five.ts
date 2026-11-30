/**
 * A fifth structure the library has never heard of (ROADMAP Phase 3 exit criterion: adding a
 * fifth structure needs only a definition file plus optional view components).
 *
 * This is a definition and nothing else: no engine change, no entry in `@libcon/structures`, no
 * id the engine knows. `test/fixture-structure.test.ts` runs it end to end through the engine —
 * a session started from it, every step, rounds, artifacts, carry-over and summary — which is
 * the proof that the interpreter is driven by the plan, not by a table of structures.
 *
 * The structure is deliberately unlike the shipped four, so a rule that accidentally depends
 * on one of them shows up: it opens with a group-of-two split (`groupsOf`), rotates pairs for
 * two rounds, harvests everybody, and hands each person's `field-log` forward into a
 * `next-move` commitment at the end.
 */
import {
  structureDefinitionSchema,
  summarizeStructure,
  type StructureDefinition,
  type StructureInput,
} from '@libcon/structures';

/** The id of the fixture structure: nothing in the engine knows it. */
export const FIXTURE_STRUCTURE_ID = 'field-notes-five';

/** The definition, validated by the same schema every shipped structure goes through. */
export const fieldNotesFive: StructureDefinition = structureDefinitionSchema.parse({
  id: FIXTURE_STRUCTURE_ID,
  title: 'Field Notes Five (test fixture)',
  summary:
    'A made-up structure that exists only to prove a fifth definition needs no engine change.',
  attribution: {
    authors: 'The test suite',
    url: 'https://example.test/field-notes-five',
    note: 'Not a Liberating Structure: a fixture written for the agnosticism test.',
  },
  invitation: 'What did we notice this week, and what is one thing to try next?',
  summaryScreen: {
    title: 'Field notes: between two structures',
    prompt: 'What of {structure} should {next} pick up?',
  },
  steps: [
    {
      id: 'notice',
      title: 'Notice alone',
      prompt: 'Write down one thing you noticed this week, in a single line.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 60_000,
      timer: { pausable: true, extendable: true, skippable: true },
      artifacts: [
        {
          id: 'field-log',
          kind: { kind: 'notes' },
          label: 'What I noticed',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'agents-excluded',
    },
    {
      id: 'compare',
      title: 'Compare in twos',
      prompt: 'Find a partner and read each other your line. Keep both lines.',
      grouping: { kind: 'groupsOf', min: 2, max: 2 },
      durationMs: 120_000,
      artifacts: [
        {
          // Declared again in every later step on purpose: a value carries into a later step
          // only when that step declares its id, so this is how a person's first note reaches
          // the commitment they write at the end.
          id: 'field-log',
          kind: { kind: 'notes' },
          label: 'What I noticed',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'pair-notes',
          kind: { kind: 'list' },
          label: 'Our two lines',
          scope: 'group',
          carry: 'group',
        },
      ],
      visibility: 'group',
    },
    {
      id: 'mix',
      title: 'Mix in pairs',
      prompt: 'Swap partners each round and bring one new observation back.',
      grouping: { kind: 'rotatePairs' },
      durationMs: 90_000,
      rounds: 2,
      artifacts: [
        {
          id: 'field-log',
          kind: { kind: 'notes' },
          label: 'What I noticed',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'mix-list',
          kind: { kind: 'list' },
          label: 'What the rounds added',
          scope: 'group',
          carry: 'none',
        },
      ],
      visibility: 'group',
    },
    {
      id: 'together',
      title: 'All together',
      prompt: 'Each pair adds one line to the room list, and the room dots the ones worth trying.',
      grouping: { kind: 'all' },
      durationMs: 150_000,
      artifacts: [
        {
          id: 'field-log',
          kind: { kind: 'notes' },
          label: 'What I noticed',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'room-list',
          kind: { kind: 'list' },
          label: 'What we will try',
          scope: 'group',
          carry: 'group',
        },
        {
          id: 'dots',
          kind: { kind: 'votes', allocation: 2 },
          label: 'Dots',
          scope: 'participant',
          carry: 'none',
        },
      ],
      visibility: 'all',
    },
    {
      id: 'next',
      title: 'My next move',
      prompt: 'Write the one thing you will try before we meet again.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 90_000,
      artifacts: [
        {
          // Declared again here on purpose: an artifact carries across a gap of steps only when
          // the later step declares the same id, which is how a person's first note reaches the
          // commitment they write four steps later.
          id: 'field-log',
          kind: { kind: 'notes' },
          label: 'What I noticed',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'next-move',
          kind: { kind: 'commitment', basedOn: 'field-log' },
          label: 'My next move',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'agents-excluded',
    },
  ],
} satisfies StructureInput);

/** The fixture as the plan an LS string carries (the same summariser the app uses). */
export const fieldNotesFivePlan = summarizeStructure(fieldNotesFive);
